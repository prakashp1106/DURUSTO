import express, { type Router } from 'express';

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
  placeType?: string;
  country: 'India';
  source: 'PHOTON_OSM' | 'NOMINATIM_OSM';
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
  country: 'India';
  source: 'PHOTON_OSM' | 'NOMINATIM_OSM';
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const PIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1050;
const NOMINATIM_USER_AGENT = 'DURUSTO-App/1.0 (contact: durusto00@gmail.com)';

// Bounding box covering India (approx. lonMin,latMin,lonMax,latMax)
const INDIA_BBOX = '68.1,6.5,97.4,35.6';

const pinCache = new Map<string, CacheEntry<IndiaPostOfficeResult[]>>();
const searchCache = new Map<string, CacheEntry<IndiaLocalitySearchResult[]>>();
const reverseCache = new Map<string, CacheEntry<IndiaReverseGeocodeResult>>();

let lastNominatimCallAt = 0;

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

async function throttleNominatim(): Promise<void> {
  const now = Date.now();
  const wait = NOMINATIM_MIN_INTERVAL_MS - (now - lastNominatimCallAt);
  if (wait > 0 && wait <= 1500) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  lastNominatimCallAt = Date.now();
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

  // 1. Free real-time India locality & address search (works for registering guests & signed-in users)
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
      });
    }

    let results: IndiaLocalitySearchResult[] = [];
    let photonFailed = false;
    let nominatimFailed = false;

    // Primary: Photon (OpenStreetMap typeahead geocoder, India-bounded)
    try {
      const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(rawQ)}&limit=10&lang=en&lat=20.5937&lon=78.9629&bbox=${INDIA_BBOX}`;
      const upstream = await fetchJsonWithTimeout(photonUrl, 5500, {
        Accept: 'application/json',
        'User-Agent': NOMINATIM_USER_AGENT,
      });
      if (upstream.status === 429) {
        photonFailed = true;
      } else if (upstream.ok) {
        const data = (await upstream.json()) as { features?: PhotonFeature[] };
        if (Array.isArray(data.features)) {
          results = dedupeResults(
            data.features
              .map(mapPhotonFeature)
              .filter((item): item is IndiaLocalitySearchResult => item !== null)
          );
        }
      } else {
        photonFailed = true;
      }
    } catch {
      photonFailed = true;
    }

    // Fallback: Nominatim (OpenStreetMap geocoder, India-restricted, throttled 1 req/s)
    if (results.length === 0) {
      try {
        await throttleNominatim();
        const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(rawQ)}&countrycodes=in&format=jsonv2&addressdetails=1&limit=6`;
        const upstream = await fetchJsonWithTimeout(nomUrl, 6000, {
          Accept: 'application/json',
          'Accept-Language': 'en-IN,en',
          'User-Agent': NOMINATIM_USER_AGENT,
        });
        if (upstream.ok) {
          const data = (await upstream.json()) as NominatimItem[];
          if (Array.isArray(data)) {
            results = dedupeResults(
              data
                .map(mapNominatimItem)
                .filter((item): item is IndiaLocalitySearchResult => item !== null)
            );
          }
        } else {
          nominatimFailed = true;
        }
      } catch {
        nominatimFailed = true;
      }
    }

    if (results.length === 0 && photonFailed && nominatimFailed) {
      return res.status(503).json({
        code: 'GEOCODING_UNAVAILABLE',
        error: 'Locality search service is temporarily unavailable. Try a 6-digit PIN code or click on the map.',
        results: [],
      });
    }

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
    });
  });

  // 2. Real India reverse geocoding (for map click/drag & explicit GPS)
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

    let mapped: IndiaReverseGeocodeResult | null = null;

    // Primary: Photon reverse
    try {
      const photonUrl = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&lang=en`;
      const upstream = await fetchJsonWithTimeout(photonUrl, 5000, {
        Accept: 'application/json',
        'User-Agent': NOMINATIM_USER_AGENT,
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
          };
        }
      }
    } catch {
      // Fall through to Nominatim reverse
    }

    // Fallback: Nominatim reverse
    if (!mapped) {
      try {
        await throttleNominatim();
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&format=jsonv2&addressdetails=1`;
        const upstream = await fetchJsonWithTimeout(nomUrl, 5500, {
          Accept: 'application/json',
          'Accept-Language': 'en-IN,en',
          'User-Agent': NOMINATIM_USER_AGENT,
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
            };
          }
        }
      } catch {
        // Handled honestly below
      }
    }

    if (!mapped) {
      return res.status(503).json({
        code: 'REVERSE_GEOCODE_UNAVAILABLE',
        error: 'Could not look up the street address for this pin right now.',
      });
    }

    setBoundedCache(reverseCache, cacheKey, mapped, GEO_CACHE_TTL_MS);
    return res.json({ source: mapped.source, cached: false, result: mapped });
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
