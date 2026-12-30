import express, { type Router } from 'express';
import { validateLocationConsistency } from '../src/lib/geo';
import {
  getMapplsPublicStatus,
  serverReverseGeocodeMappls,
  serverSearchMapplsPlaces,
} from './mappls';
import { logSecurityEvent } from './security';

export interface IndiaPostOfficeResult {
  name: string;
  locality: string;
  district: string;
  city: string;
  state: string;
  postalCode: string;
  region?: string;
  division?: string;
  country: 'India';
  source: 'INDIA_POST_PIN_API';
}

export interface IndiaLocalitySearchResult {
  id: string;
  name: string;
  formattedAddress: string;
  locality: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  eLoc?: string;
  placeType?: string;
  country: 'India';
  source: 'MAPPLS' | 'PHOTON_OSM' | 'NOMINATIM_OSM';
  attributionRequired?: boolean;
  attributionText?: string;
}

export interface IndiaReverseGeocodeResult {
  formattedAddress: string;
  locality: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  eLoc?: string;
  country: 'India';
  source: 'MAPPLS' | 'PHOTON_OSM' | 'NOMINATIM_OSM';
  attributionRequired?: boolean;
  attributionText?: string;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

interface ProviderAttemptDiagnostic {
  provider: 'MAPPLS' | 'PHOTON_OSM' | 'NOMINATIM_OSM' | 'INDIA_POST_PIN_API';
  outcome: 'OK' | 'EMPTY' | 'SKIPPED' | 'ERROR';
  reasonCode?: string;
  httpStatus?: number;
  elapsedMs: number;
}

const PIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1050;
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

function getConfiguredContactEmail(): string | null {
  const contact = (process.env.LOCATION_CONTACT_EMAIL || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? contact : null;
}

function getNominatimUserAgent(): string | null {
  const contact = getConfiguredContactEmail();
  if (!contact) return null;
  return `DURUSTO-App/1.0 (contact: ${contact})`;
}

function getPhotonUserAgent(): string {
  const contact = getConfiguredContactEmail();
  return contact ? `DURUSTO-App/1.0 (contact: ${contact})` : 'DURUSTO-App/1.0';
}

function classifyFetchError(err: unknown): string {
  if (err && typeof err === 'object') {
    const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
    if (name === 'AbortError' || name === 'TimeoutError') return 'UPSTREAM_TIMEOUT';
    const cause = 'cause' in err ? (err as { cause?: { code?: unknown } }).cause : undefined;
    if (cause && typeof cause.code === 'string') return `NET_${cause.code}`;
    if (err instanceof SyntaxError) return 'INVALID_JSON';
  }
  return 'UPSTREAM_NETWORK_ERROR';
}

function logRedactedLocationDiagnostic(
  operation: 'SEARCH' | 'REVERSE' | 'PIN',
  attempts: ProviderAttemptDiagnostic[],
  statusCode: number
): void {
  const hasErrors = attempts.some((a) => a.outcome === 'ERROR');
  if (!hasErrors) return;
  // NEVER log raw query strings, addresses, coordinates, or provider credentials.
  logSecurityEvent({
    level: statusCode >= 500 ? 'WARN' : 'INFO',
    code: `LOCATION_${operation}_DIAGNOSTIC`,
    statusCode,
    meta: {
      attempts: attempts.map((a) => ({
        p: a.provider,
        o: a.outcome,
        ...(a.reasonCode ? { r: a.reasonCode } : {}),
        ...(a.httpStatus ? { s: a.httpStatus } : {}),
        ms: a.elapsedMs,
      })),
    },
  });
}

// Bounding box covering India (approx. lonMin,latMin,lonMax,latMax)
const INDIA_BBOX = '68.1,6.5,97.4,35.6';

const pinCache = new Map<string, CacheEntry<IndiaPostOfficeResult[]>>();
const searchCache = new Map<string, CacheEntry<IndiaLocalitySearchResult[]>>();
const reverseCache = new Map<string, CacheEntry<IndiaReverseGeocodeResult>>();

let lastNominatimCallAt = 0;
let nominatimQueue: Promise<void> = Promise.resolve();

export function isValidIndianPinCode(pin: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pin.trim());
}

export function isValidIndiaCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 6 &&
    lat <= 38 &&
    lng >= 67 &&
    lng <= 98
  );
}

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  map.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function getValidCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function formatAddressParts(parts: Array<string | undefined | null>): string {
  const out: string[] = [];
  for (const raw of parts) {
    const clean = (raw || '').trim();
    if (!clean) continue;
    if (!out.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      out.push(clean);
    }
  }
  return out.join(', ');
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    street?: string;
    district?: string;
    locality?: string;
    suburb?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    postcode?: string;
    country?: string;
    countrycode?: string;
    type?: string;
    osm_value?: string;
  };
}

function mapPhotonFeature(f: PhotonFeature): IndiaLocalitySearchResult | null {
  const props = f.properties;
  const coords = f.geometry?.coordinates;
  if (!props || !Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!isValidIndiaCoord(lat, lng)) return null;
  if (props.countrycode && props.countrycode.toUpperCase() !== 'IN') return null;

  const name = String(props.name || props.locality || props.city || props.county || '').trim();
  const state = String(props.state || '').trim();
  const district = String(props.district || props.county || '').trim();
  const city = String(
    props.city || props.town || props.village || props.district || props.county || ''
  ).trim();
  const locality = String(
    props.locality || props.suburb || props.district || props.name || city
  ).trim();
  const postalCode = String(props.postcode || '').trim();
  if (!name && !locality && !city) return null;

  const formattedAddress = formatAddressParts([
    name,
    props.street,
    props.district && props.district !== name ? props.district : undefined,
    city && city !== name ? city : undefined,
    state,
    postalCode,
    'India',
  ]);

  return {
    id: `photon-${props.osm_type || 'x'}-${props.osm_id || `${lat.toFixed(4)}_${lng.toFixed(4)}`}`,
    name: name || locality,
    formattedAddress,
    locality: locality || name,
    city: city || district || locality,
    district,
    state,
    postalCode: isValidIndianPinCode(postalCode) ? postalCode : '',
    latitude: lat,
    longitude: lng,
    placeType: String(props.type || props.osm_value || '').trim() || undefined,
    country: 'India',
    source: 'PHOTON_OSM',
  };
}

interface NominatimItem {
  place_id?: number;
  osm_id?: number;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  addresstype?: string;
  type?: string;
  address?: {
    suburb?: string;
    neighbourhood?: string;
    city_district?: string;
    locality?: string;
    quarter?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state_district?: string;
    state?: string;
    postcode?: string;
    country_code?: string;
  };
}

function mapNominatimItem(item: NominatimItem): IndiaLocalitySearchResult | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!isValidIndiaCoord(lat, lng)) return null;
  const addr = item.address || {};
  if (addr.country_code && addr.country_code.toLowerCase() !== 'in') return null;

  const locality = String(
    addr.suburb ||
      addr.neighbourhood ||
      addr.locality ||
      addr.quarter ||
      addr.city_district ||
      item.name ||
      addr.city ||
      addr.town ||
      addr.village ||
      ''
  ).trim();
  const city = String(
    addr.city || addr.town || addr.village || addr.state_district || addr.county || locality
  ).trim();
  const district = String(addr.state_district || addr.county || '').trim();
  const state = String(addr.state || '').trim();
  const postalCode = String(addr.postcode || '').trim();
  const name = String(item.name || locality || city).trim();
  if (!name) return null;

  const formattedAddress =
    String(item.display_name || '').trim() ||
    formatAddressParts([locality, city, state, postalCode, 'India']);

  return {
    id: `nom-${item.place_id || item.osm_id || `${lat.toFixed(4)}_${lng.toFixed(4)}`}`,
    name,
    formattedAddress,
    locality: locality || name,
    city,
    district,
    state,
    postalCode: isValidIndianPinCode(postalCode) ? postalCode : '',
    latitude: lat,
    longitude: lng,
    placeType: String(item.addresstype || item.type || '').trim() || undefined,
    country: 'India',
    source: 'NOMINATIM_OSM',
  };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  headers: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, headers });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Concurrency-safe serialized throttle enforcing Nominatim's strict 1 req/sec policy.
 * Prevents parallel bursts from passing the timestamp check simultaneously.
 */
async function throttleNominatim(): Promise<void> {
  let release!: () => void;
  const previous = nominatimQueue;
  nominatimQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const now = Date.now();
    const wait = NOMINATIM_MIN_INTERVAL_MS - (now - lastNominatimCallAt);
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 2000)));
    }
    lastNominatimCallAt = Date.now();
  } finally {
    release();
  }
}

function dedupeResults(results: IndiaLocalitySearchResult[]): IndiaLocalitySearchResult[] {
  const seen = new Set<string>();
  const out: IndiaLocalitySearchResult[] = [];
  for (const r of results) {
    const key = `${r.name.toLowerCase()}|${r.city.toLowerCase()}|${r.state.toLowerCase()}|${r.latitude.toFixed(2)}_${r.longitude.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Lightweight, strictly scoped server proxy for real Indian location services:
 * - Fixed HTTPS allowlisted hosts only (`api.postalpincode.in`, `photon.komoot.io`, `nominatim.openstreetmap.org`) — zero SSRF risk.
 * - Strict input validation (6-digit PIN regex, query length 2..120, India coordinate bounds).
 * - Server-side caching (24h PIN / 12h geocode), timeouts, and polite Nominatim 1 req/s throttling.
 * - Zero fabricated localities or coordinates.
 */
export function createLocationRouter(opts?: { limiter?: express.RequestHandler }): Router {
  const router = express.Router();
  if (opts?.limiter) {
    router.use(opts.limiter);
  }

  // Non-sensitive location provider health summary (never exposes keys or endpoints)
  router.get('/status', (_req, res) => {
    const mappls = getMapplsPublicStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      primaryProvider: mappls.configured ? 'MAPPLS' : 'OSM_FALLBACK',
      mapplsConfigured: mappls.configured,
      fallbackProviders: ['PHOTON_OSM', 'NOMINATIM_OSM'],
      pinLookupProvider: 'INDIA_POST_PIN_API',
      manualEntrySupported: true,
      mapPinFallbackSupported: true,
    });
  });

  // Deterministic PIN/state/coordinate consistency check (does not fabricate coords)
  router.post('/validate-consistency', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const lat = body.latitude === undefined || body.latitude === null ? undefined : Number(body.latitude);
    const lng = body.longitude === undefined || body.longitude === null ? undefined : Number(body.longitude);
    const result = validateLocationConsistency({
      locality: typeof body.locality === 'string' ? body.locality.slice(0, 160) : undefined,
      city: typeof body.city === 'string' ? body.city.slice(0, 120) : undefined,
      state: typeof body.state === 'string' ? body.state.slice(0, 120) : undefined,
      postalCode: typeof body.postalCode === 'string' ? body.postalCode.slice(0, 12) : undefined,
      latitude: lat,
      longitude: lng,
      localityVerified: body.localityVerified === true,
    });
    res.json(result);
  });

  // 1. Real-time India locality search: Mappls primary (when configured) -> Photon OSM -> Nominatim OSM
  router.get('/search', async (req, res) => {
    const rawQ = String(req.query.q || '').trim().replace(/\s+/g, ' ');
    if (rawQ.length < 2 || rawQ.length > 120) {
      return res.status(400).json({
        code: 'INVALID_QUERY',
        error: 'Enter between 2 and 120 characters to search Indian localities.',
        results: [],
      });
    }

    const cacheKey = rawQ.toLowerCase();
    const cached = getValidCache(searchCache, cacheKey);
    if (cached) {
      return res.json({
        source: cached[0]?.source || 'PHOTON_OSM',
        cached: true,
        query: rawQ,
        results: cached,
        attributionText: cached[0]?.attributionText,
      });
    }

    const attempts: ProviderAttemptDiagnostic[] = [];
    let results: IndiaLocalitySearchResult[] = [];
    let mapplsFailed = false;
    let photonFailed = false;
    let nominatimFailed = false;

    // Provider 1 (Primary when configured & entitled): Mappls server-side search
    const tMappls = Date.now();
    const mapplsRes = await serverSearchMapplsPlaces(rawQ);
    if (!mapplsRes.configured) {
      attempts.push({ provider: 'MAPPLS', outcome: 'SKIPPED', reasonCode: 'MAPPLS_NOT_CONFIGURED', elapsedMs: Date.now() - tMappls });
    } else if (mapplsRes.ok && Array.isArray(mapplsRes.data) && mapplsRes.data.length > 0) {
      results = dedupeResults(
        mapplsRes.data.map((m) => ({
          ...m,
          country: 'India' as const,
          source: 'MAPPLS' as const,
          attributionRequired: true,
          attributionText: 'Powered by Mappls',
        }))
      );
      attempts.push({ provider: 'MAPPLS', outcome: 'OK', elapsedMs: Date.now() - tMappls });
    } else if (mapplsRes.ok) {
      attempts.push({ provider: 'MAPPLS', outcome: 'EMPTY', elapsedMs: Date.now() - tMappls });
    } else {
      mapplsFailed = true;
      attempts.push({
        provider: 'MAPPLS',
        outcome: 'ERROR',
        reasonCode: mapplsRes.reasonCode,
        httpStatus: mapplsRes.httpStatus,
        elapsedMs: Date.now() - tMappls,
      });
    }

    // Provider 2 (Compliant fallback): Photon (OpenStreetMap typeahead geocoder, India-bounded)
    if (results.length === 0) {
      const tPhoton = Date.now();
      try {
        const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(rawQ)}&limit=10&lang=en&lat=20.5937&lon=78.9629&bbox=${INDIA_BBOX}`;
        const upstream = await fetchJsonWithTimeout(photonUrl, 5500, {
          Accept: 'application/json',
          'User-Agent': getPhotonUserAgent(),
        });
        if (upstream.status === 429) {
          photonFailed = true;
          attempts.push({ provider: 'PHOTON_OSM', outcome: 'ERROR', reasonCode: 'RATE_LIMITED', httpStatus: 429, elapsedMs: Date.now() - tPhoton });
        } else if (upstream.ok) {
          const data = (await upstream.json()) as { features?: PhotonFeature[] };
          if (Array.isArray(data.features)) {
            results = dedupeResults(
              data.features
                .map(mapPhotonFeature)
                .filter((item): item is IndiaLocalitySearchResult => item !== null)
                .map((item) => ({ ...item, attributionRequired: true, attributionText: OSM_ATTRIBUTION }))
            );
          }
          attempts.push({ provider: 'PHOTON_OSM', outcome: results.length > 0 ? 'OK' : 'EMPTY', elapsedMs: Date.now() - tPhoton });
        } else {
          photonFailed = true;
          attempts.push({ provider: 'PHOTON_OSM', outcome: 'ERROR', reasonCode: `HTTP_${upstream.status}`, httpStatus: upstream.status, elapsedMs: Date.now() - tPhoton });
        }
      } catch (err) {
        photonFailed = true;
        attempts.push({ provider: 'PHOTON_OSM', outcome: 'ERROR', reasonCode: classifyFetchError(err), elapsedMs: Date.now() - tPhoton });
      }
    }

    // Provider 3 (Policy-compliant secondary fallback): Nominatim requires a real contact email & 1 req/s max
    if (results.length === 0) {
      const tNom = Date.now();
      const nomUserAgent = getNominatimUserAgent();
      if (!nomUserAgent) {
        attempts.push({
          provider: 'NOMINATIM_OSM',
          outcome: 'SKIPPED',
          reasonCode: 'CONTACT_EMAIL_MISSING',
          elapsedMs: Date.now() - tNom,
        });
      } else {
        try {
          await throttleNominatim();
          const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(rawQ)}&countrycodes=in&format=jsonv2&addressdetails=1&limit=6`;
          const upstream = await fetchJsonWithTimeout(nomUrl, 6000, {
            Accept: 'application/json',
            'Accept-Language': 'en-IN,en',
            'User-Agent': nomUserAgent,
          });
          if (upstream.ok) {
            const data = (await upstream.json()) as NominatimItem[];
            if (Array.isArray(data)) {
              results = dedupeResults(
                data
                  .map(mapNominatimItem)
                  .filter((item): item is IndiaLocalitySearchResult => item !== null)
                  .map((item) => ({ ...item, attributionRequired: true, attributionText: OSM_ATTRIBUTION }))
              );
            }
            attempts.push({ provider: 'NOMINATIM_OSM', outcome: results.length > 0 ? 'OK' : 'EMPTY', elapsedMs: Date.now() - tNom });
          } else {
            nominatimFailed = true;
            attempts.push({ provider: 'NOMINATIM_OSM', outcome: 'ERROR', reasonCode: `HTTP_${upstream.status}`, httpStatus: upstream.status, elapsedMs: Date.now() - tNom });
          }
        } catch (err) {
          nominatimFailed = true;
          attempts.push({ provider: 'NOMINATIM_OSM', outcome: 'ERROR', reasonCode: classifyFetchError(err), elapsedMs: Date.now() - tNom });
        }
      }
    }

    if (results.length === 0 && photonFailed && nominatimFailed) {
      logRedactedLocationDiagnostic('SEARCH', attempts, 503);
      return res.status(503).json({
        code: 'GEOCODING_UNAVAILABLE',
        error: 'Locality search service is temporarily unavailable. Try a 6-digit PIN code, click on the map, or enter your address manually.',
        results: [],
        degraded: true,
        providersChecked: {
          mappls: mapplsRes.configured ? (mapplsFailed ? 'ERROR' : 'EMPTY') : 'NOT_CONFIGURED',
          photon: 'ERROR',
          nominatim: 'ERROR',
        },
      });
    }

    logRedactedLocationDiagnostic('SEARCH', attempts, 200);

    // Cache positive results (and brief miss cache to protect upstream rate limits)
    setBoundedCache(
      searchCache,
      cacheKey,
      results,
      results.length > 0 ? GEO_CACHE_TTL_MS : 5 * 60 * 1000
    );

    return res.json({
      source: results[0]?.source || 'PHOTON_OSM',
      cached: false,
      query: rawQ,
      results,
      attributionText: results[0]?.attributionText,
      fallbackUsed: results.length > 0 && results[0]?.source !== 'MAPPLS',
    });
  });

  // 2. Real India reverse geocoding: Mappls primary -> Photon OSM -> Nominatim OSM
  router.get('/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidIndiaCoord(lat, lng)) {
      return res.status(400).json({
        code: 'INVALID_COORDS',
        error: 'Coordinates must be valid finite latitude/longitude values within India.',
      });
    }

    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = getValidCache(reverseCache, cacheKey);
    if (cached) {
      return res.json({ source: cached.source, cached: true, result: cached });
    }

    const attempts: ProviderAttemptDiagnostic[] = [];
    let mapped: IndiaReverseGeocodeResult | null = null;

    // Provider 1 (Primary when configured): Mappls reverse geocode
    const tMappls = Date.now();
    const mapplsRev = await serverReverseGeocodeMappls(lat, lng);
    if (!mapplsRev.configured) {
      attempts.push({ provider: 'MAPPLS', outcome: 'SKIPPED', reasonCode: 'MAPPLS_NOT_CONFIGURED', elapsedMs: Date.now() - tMappls });
    } else if (mapplsRev.ok && mapplsRev.data) {
      mapped = {
        formattedAddress: mapplsRev.data.formattedAddress,
        locality: mapplsRev.data.locality,
        city: mapplsRev.data.city,
        district: mapplsRev.data.district,
        state: mapplsRev.data.state,
        postalCode: mapplsRev.data.postalCode,
        latitude: lat,
        longitude: lng,
        eLoc: mapplsRev.data.eLoc,
        country: 'India',
        source: 'MAPPLS',
        attributionRequired: true,
        attributionText: 'Powered by Mappls',
      };
      attempts.push({ provider: 'MAPPLS', outcome: 'OK', elapsedMs: Date.now() - tMappls });
    } else {
      attempts.push({
        provider: 'MAPPLS',
        outcome: mapplsRev.ok ? 'EMPTY' : 'ERROR',
        reasonCode: mapplsRev.reasonCode,
        httpStatus: mapplsRev.httpStatus,
        elapsedMs: Date.now() - tMappls,
      });
    }

    // Provider 2 (Fallback): Photon reverse
    if (!mapped) {
      const tPhoton = Date.now();
      try {
        const photonUrl = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&lang=en`;
        const upstream = await fetchJsonWithTimeout(photonUrl, 5000, {
          Accept: 'application/json',
          'User-Agent': getPhotonUserAgent(),
        });
        if (upstream.ok) {
          const data = (await upstream.json()) as { features?: PhotonFeature[] };
          const first = Array.isArray(data.features) ? mapPhotonFeature(data.features[0] || {}) : null;
          if (first) {
            mapped = {
              formattedAddress: first.formattedAddress,
              locality: first.locality,
              city: first.city,
              district: first.district,
              state: first.state,
              postalCode: first.postalCode,
              latitude: lat,
              longitude: lng,
              country: 'India',
              source: 'PHOTON_OSM',
              attributionRequired: true,
              attributionText: OSM_ATTRIBUTION,
            };
          }
          attempts.push({ provider: 'PHOTON_OSM', outcome: mapped ? 'OK' : 'EMPTY', elapsedMs: Date.now() - tPhoton });
        } else {
          attempts.push({ provider: 'PHOTON_OSM', outcome: 'ERROR', reasonCode: `HTTP_${upstream.status}`, httpStatus: upstream.status, elapsedMs: Date.now() - tPhoton });
        }
      } catch (err) {
        attempts.push({ provider: 'PHOTON_OSM', outcome: 'ERROR', reasonCode: classifyFetchError(err), elapsedMs: Date.now() - tPhoton });
      }
    }

    // Provider 3 (Policy-compliant fallback): Nominatim reverse (requires real contact email & 1 req/s)
    if (!mapped) {
      const tNom = Date.now();
      const nomUserAgent = getNominatimUserAgent();
      if (!nomUserAgent) {
        attempts.push({
          provider: 'NOMINATIM_OSM',
          outcome: 'SKIPPED',
          reasonCode: 'CONTACT_EMAIL_MISSING',
          elapsedMs: Date.now() - tNom,
        });
      } else {
        try {
          await throttleNominatim();
          const nomUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&format=jsonv2&addressdetails=1`;
          const upstream = await fetchJsonWithTimeout(nomUrl, 5500, {
            Accept: 'application/json',
            'Accept-Language': 'en-IN,en',
            'User-Agent': nomUserAgent,
          });
          if (upstream.ok) {
            const item = (await upstream.json()) as NominatimItem;
            const parsed = mapNominatimItem(item);
            if (parsed) {
              mapped = {
                formattedAddress: parsed.formattedAddress,
                locality: parsed.locality,
                city: parsed.city,
                district: parsed.district,
                state: parsed.state,
                postalCode: parsed.postalCode,
                latitude: lat,
                longitude: lng,
                country: 'India',
                source: 'NOMINATIM_OSM',
                attributionRequired: true,
                attributionText: OSM_ATTRIBUTION,
              };
            }
            attempts.push({ provider: 'NOMINATIM_OSM', outcome: mapped ? 'OK' : 'EMPTY', elapsedMs: Date.now() - tNom });
          } else {
            attempts.push({ provider: 'NOMINATIM_OSM', outcome: 'ERROR', reasonCode: `HTTP_${upstream.status}`, httpStatus: upstream.status, elapsedMs: Date.now() - tNom });
          }
        } catch (err) {
          attempts.push({ provider: 'NOMINATIM_OSM', outcome: 'ERROR', reasonCode: classifyFetchError(err), elapsedMs: Date.now() - tNom });
        }
      }
    }

    if (!mapped) {
      logRedactedLocationDiagnostic('REVERSE', attempts, 503);
      return res.status(503).json({
        code: 'REVERSE_GEOCODE_UNAVAILABLE',
        error: 'Could not look up the street address for this pin right now. You can enter your locality and address manually.',
      });
    }

    logRedactedLocationDiagnostic('REVERSE', attempts, 200);
    setBoundedCache(reverseCache, cacheKey, mapped, GEO_CACHE_TTL_MS);
    return res.json({ source: mapped.source, cached: false, result: mapped, attributionText: mapped.attributionText });
  });

  // 3. Official India Post 6-digit PIN code lookup
  router.get('/pincode/:pin', async (req, res) => {
    const pin = String(req.params.pin || '').trim();
    if (!isValidIndianPinCode(pin)) {
      return res.status(400).json({
        code: 'INVALID_PIN',
        error: 'Enter a valid 6-digit Indian PIN code (starting with 1-9).',
      });
    }

    const cached = getValidCache(pinCache, pin);
    if (cached) {
      return res.json({
        source: 'INDIA_POST_PIN_API',
        cached: true,
        postalCode: pin,
        results: cached,
      });
    }

    try {
      const upstream = await fetchJsonWithTimeout(
        `https://api.postalpincode.in/pincode/${encodeURIComponent(pin)}`,
        5500,
        { Accept: 'application/json' }
      );
      if (!upstream.ok) {
        return res.status(502).json({
          code: 'PIN_LOOKUP_FAILED',
          error: 'India Post PIN lookup returned an unexpected status.',
        });
      }
      const data = (await upstream.json()) as Array<{
        Status?: string;
        Message?: string;
        PostOffice?: Array<{
          Name?: string;
          District?: string;
          State?: string;
          Region?: string;
          Division?: string;
          Block?: string;
          Pincode?: string;
        }> | null;
      }>;
      const first = Array.isArray(data) ? data[0] : null;
      if (!first || first.Status !== 'Success' || !Array.isArray(first.PostOffice)) {
        return res.status(404).json({
          code: 'PIN_NOT_FOUND',
          error: 'No India Post records found for that PIN code.',
          results: [],
        });
      }

      const results: IndiaPostOfficeResult[] = first.PostOffice.slice(0, 12).map((po) => {
        const name = String(po.Name || '').trim();
        const district = String(po.District || '').trim();
        const state = String(po.State || '').trim();
        const block = String(po.Block || '').trim();
        return {
          name,
          locality: name,
          district,
          city: block && block.toLowerCase() !== 'na' ? block : district,
          state,
          postalCode: String(po.Pincode || pin).trim(),
          region: String(po.Region || '').trim() || undefined,
          division: String(po.Division || '').trim() || undefined,
          country: 'India',
          source: 'INDIA_POST_PIN_API',
        };
      });

      setBoundedCache(pinCache, pin, results, PIN_CACHE_TTL_MS);

      return res.json({
        source: 'INDIA_POST_PIN_API',
        cached: false,
        postalCode: pin,
        results,
      });
    } catch {
      return res.status(503).json({
        code: 'PIN_SERVICE_UNAVAILABLE',
        error: 'India Post PIN lookup service is temporarily unavailable.',
      });
    }
  });

  return router;
}
