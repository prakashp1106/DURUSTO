/**
 * Secure server-side Mappls (MapmyIndia) integration & Express router.
 *
 * Security invariants:
 * - Confidential credentials (`MAPPLS_CLIENT_ID`, `MAPPLS_CLIENT_SECRET`, `MAPPLS_REST_KEY`)
 *   are strictly read from server environment variables and never exposed or logged.
 * - Supports both official Mappls auth modes:
 *   1. OAuth 2.0 Client Credentials (`POST /api/security/oauth/token` -> Bearer token)
 *   2. Static REST Key (`access_token` query param on newer search/route hosts)
 * - Every request is Zod-validated, rate-limited, cached briefly (bounded LRU),
 *   and protected by an AbortController timeout (default 8000ms).
 * - Never fabricates live driving ETAs, provider coordinates, or address results.
 */
import crypto from 'node:crypto';
import express, { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { decodePolyline, haversineAerialKm } from '../src/lib/geo';
import { verifyAppCheck, verifyFirebaseIdToken } from './auth';
import { requireActiveAccount } from './authority';
import { checkAndConsumeDailyQuota, getBudgetGuardConfig } from './budgetGuard';
import { isSafeExternalUrl } from './security';

function enforceMapplsDailyQuota(res: express.Response): boolean {
  const cfg = getBudgetGuardConfig();
  const quota = checkAndConsumeDailyQuota({
    scope: 'mappls_outbound',
    globalLimit: cfg.mapplsDailyGlobalLimit,
  });
  if (!quota.allowed) {
    res.setHeader('Retry-After', String(quota.retryAfterSec));
    res.status(429).json({
      code: 'MAPPLS_DAILY_QUOTA_REACHED',
      retryAfterSec: quota.retryAfterSec,
      error:
        'Daily free Mappls request budget reached. Manual address entry and straight-line Haversine distance remain available.',
    });
    return false;
  }
  return true;
}

const ALLOWED_MAPPLS_HOSTS = ['mappls.com', 'mapmyindia.com'];

interface MapplsServerConfig {
  authMode: 'OAUTH2' | 'STATIC_KEY' | 'NOT_CONFIGURED';
  clientId: string;
  clientSecret: string;
  restKey: string;
  oauthTokenUrl: string;
  atlasBaseUrl: string;
  searchBaseUrl: string;
  routeBaseUrl: string;
  apisBaseUrl: string;
  exploreBaseUrl: string;
  stylesUrl: string;
  timeoutMs: number;
}

function cleanEnv(name: string): string {
  const val = (process.env[name] || '').trim();
  if (!val || val.startsWith('MY_') || val.startsWith('YOUR_')) return '';
  return val;
}

export function getMapplsServerConfig(): MapplsServerConfig {
  const clientId = cleanEnv('MAPPLS_CLIENT_ID');
  const clientSecret = cleanEnv('MAPPLS_CLIENT_SECRET');
  const restKey = cleanEnv('MAPPLS_REST_KEY');
  const forcedMode = cleanEnv('MAPPLS_AUTH_MODE').toLowerCase();

  let authMode: MapplsServerConfig['authMode'] = 'NOT_CONFIGURED';
  if (forcedMode === 'static_key') {
    authMode = restKey ? 'STATIC_KEY' : 'NOT_CONFIGURED';
  } else if (forcedMode === 'oauth2') {
    authMode = clientId && clientSecret ? 'OAUTH2' : 'NOT_CONFIGURED';
  } else if (clientId && clientSecret) {
    authMode = 'OAUTH2';
  } else if (restKey) {
    authMode = 'STATIC_KEY';
  }

  return {
    authMode,
    clientId,
    clientSecret,
    restKey,
    oauthTokenUrl: cleanEnv('MAPPLS_OAUTH_TOKEN_URL') || 'https://outpost.mappls.com/api/security/oauth/token',
    atlasBaseUrl: (cleanEnv('MAPPLS_ATLAS_BASE_URL') || 'https://atlas.mappls.com').replace(/\/+$/, ''),
    searchBaseUrl: (cleanEnv('MAPPLS_SEARCH_BASE_URL') || 'https://search.mappls.com').replace(/\/+$/, ''),
    routeBaseUrl: (cleanEnv('MAPPLS_ROUTE_BASE_URL') || 'https://route.mappls.com').replace(/\/+$/, ''),
    apisBaseUrl: (cleanEnv('MAPPLS_APIS_BASE_URL') || 'https://apis.mappls.com').replace(/\/+$/, ''),
    exploreBaseUrl: (cleanEnv('MAPPLS_EXPLORE_BASE_URL') || 'https://explore.mappls.com').replace(/\/+$/, ''),
    stylesUrl: cleanEnv('MAPPLS_STYLES_URL') || 'https://apis.mappls.com/advancedmaps/v1/styles',
    timeoutMs: Math.min(15_000, Math.max(2_000, Number(process.env.MAPPLS_TIMEOUT_MS) || 8_000)),
  };
}

export function getMapplsPublicStatus() {
  const cfg = getMapplsServerConfig();
  const configured = cfg.authMode !== 'NOT_CONFIGURED';
  return {
    configured,
    authMode: cfg.authMode,
    services: {
      autosuggest: configured,
      geocode: configured,
      revGeocode: configured,
      textSearch: configured,
      nearby: configured,
      placeDetail: configured,
      distanceMatrix: configured,
      distanceMatrixEta: configured,
      routeAdv: configured,
      routeEta: configured,
      aerialDistance: true, // Mappls Aerial API when configured; explicit HAVERSINE_FALLBACK otherwise
      poiAlongRoute: configured,
      styles: configured,
    },
    note: configured
      ? `Mappls backend credentials detected (${cfg.authMode}).`
      : 'Mappls server credentials are not configured. Set MAPPLS_CLIENT_ID + MAPPLS_CLIENT_SECRET (OAuth2) or MAPPLS_REST_KEY on the server.',
  };
}

// ---- Bounded In-Memory TTL Cache ----
interface CacheEntry {
  expiresAt: number;
  value: unknown;
}
const MAX_CACHE_ENTRIES = 250;
const responseCache = new Map<string, CacheEntry>();

function cacheGet<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function cacheSet(key: string, value: unknown, ttlMs: number) {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

// ---- OAuth 2.0 Token Cache (never logged or returned) ----
let cachedToken: { token: string; expiresAt: number } | null = null;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getOAuthBearerToken(cfg: MapplsServerConfig): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }
  if (!isSafeExternalUrl(cfg.oauthTokenUrl, ALLOWED_MAPPLS_HOSTS)) {
    throw new Error('MAPPLS_UNSAFE_ENDPOINT');
  }
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  });
  const res = await fetchWithTimeout(
    cfg.oauthTokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      redirect: 'error',
    },
    cfg.timeoutMs
  );
  if (!res.ok) {
    throw new Error('MAPPLS_OAUTH_FAILED');
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('MAPPLS_OAUTH_INVALID_RESPONSE');
  }
  const ttlSec = Math.max(60, Number(data.expires_in || 3600) - 60);
  cachedToken = { token: data.access_token, expiresAt: Date.now() + ttlSec * 1000 };
  return data.access_token;
}

async function callMapplsJson(
  url: string,
  cfg: MapplsServerConfig,
  opts: { usePathToken?: boolean; method?: 'GET' | 'POST'; body?: string } = {}
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let finalUrl = url;

  if (cfg.authMode === 'OAUTH2') {
    const token = await getOAuthBearerToken(cfg);
    if (opts.usePathToken) {
      finalUrl = url.replace('__MAPPLS_TOKEN__', encodeURIComponent(token));
    } else {
      headers.Authorization = `Bearer ${token}`;
    }
  } else if (cfg.authMode === 'STATIC_KEY') {
    if (opts.usePathToken) {
      finalUrl = url.replace('__MAPPLS_TOKEN__', encodeURIComponent(cfg.restKey));
    } else {
      const sep = finalUrl.includes('?') ? '&' : '?';
      finalUrl = `${finalUrl}${sep}access_token=${encodeURIComponent(cfg.restKey)}`;
    }
  } else {
    throw new Error('MAPPLS_NOT_CONFIGURED');
  }

  if (opts.body) headers['Content-Type'] = 'application/json';

  if (!isSafeExternalUrl(finalUrl, ALLOWED_MAPPLS_HOSTS)) {
    throw new Error('MAPPLS_UNSAFE_ENDPOINT');
  }

  const res = await fetchWithTimeout(
    finalUrl,
    {
      method: opts.method || 'GET',
      headers,
      body: opts.body,
      redirect: 'error',
    },
    cfg.timeoutMs
  );

  if (!res.ok) {
    throw new Error(`MAPPLS_HTTP_${res.status}`);
  }
  return res.json();
}

function safeErrorResponse(res: express.Response, err: unknown, fallbackMessage: string) {
  const msg = err instanceof Error ? err.message : 'UNKNOWN';
  if (msg === 'MAPPLS_NOT_CONFIGURED') {
    return res.status(503).json({
      code: 'MAPPLS_NOT_CONFIGURED',
      error: 'Mappls backend credentials are not configured on the server. Manual location entry remains available.',
    });
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return res.status(504).json({
      code: 'MAPPLS_TIMEOUT',
      error: 'Mappls location request timed out. Please try again or enter the address manually.',
    });
  }
  // Never log upstream URLs, tokens, or Authorization headers
  console.error('Mappls proxy error:', msg.startsWith('MAPPLS_') ? msg : 'UPSTREAM_ERROR');
  return res.status(502).json({
    code: 'MAPPLS_UPSTREAM_ERROR',
    error: fallbackMessage,
  });
}

export interface MapplsServerPlaceCandidate {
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
}

export interface MapplsServerLookupResult<T> {
  ok: boolean;
  configured: boolean;
  reasonCode?: string;
  httpStatus?: number;
  data?: T;
}

/**
 * Reusable server-side Mappls search adapter for `server/location.ts`.
 * Checks credentials & daily free-tier budget, caches briefly, and returns strictly
 * redacted reason codes without logging raw addresses, coordinates, or secrets.
 */
export async function serverSearchMapplsPlaces(
  query: string,
  bias?: { lat: number; lng: number }
): Promise<MapplsServerLookupResult<MapplsServerPlaceCandidate[]>> {
  const cfg = getMapplsServerConfig();
  if (cfg.authMode === 'NOT_CONFIGURED') {
    return { ok: false, configured: false, reasonCode: 'MAPPLS_NOT_CONFIGURED' };
  }
  const quotaCfg = getBudgetGuardConfig();
  const quota = checkAndConsumeDailyQuota({
    scope: 'mappls_outbound',
    globalLimit: quotaCfg.mapplsDailyGlobalLimit,
  });
  if (!quota.allowed) {
    return { ok: false, configured: true, reasonCode: 'MAPPLS_DAILY_QUOTA_REACHED', httpStatus: 429 };
  }

  const cleanQ = query.trim().slice(0, 120);
  const cacheKey = `srv_as:${cleanQ.toLowerCase()}:${bias ? `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}` : ''}`;
  const cached = cacheGet<MapplsServerPlaceCandidate[]>(cacheKey);
  if (cached) {
    return { ok: true, configured: true, data: cached };
  }

  const params = new URLSearchParams({ query: cleanQ, region: 'IND' });
  if (bias && Number.isFinite(bias.lat) && Number.isFinite(bias.lng)) {
    params.set('location', `${bias.lat},${bias.lng}`);
  }
  const url = `${cfg.searchBaseUrl}/api/places/search/json?${params.toString()}`;
  try {
    const raw = (await callMapplsJson(url, cfg)) as {
      suggestedLocations?: Array<Record<string, unknown>>;
    };
    const items = Array.isArray(raw?.suggestedLocations) ? raw.suggestedLocations : [];
    const results: MapplsServerPlaceCandidate[] = [];
    for (const item of items.slice(0, 8)) {
      const lat = Number(item.latitude);
      const lng = Number(item.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < 6.0 || lat > 37.6 || lng < 68.0 || lng > 97.6) continue;
      const addrTokens = (item.addressTokens || {}) as Record<string, unknown>;
      const placeName = String(item.placeName || '').trim();
      const placeAddress = String(item.placeAddress || '').trim();
      const locality = String(addrTokens.locality || addrTokens.subLocality || placeName || '').trim();
      const city = String(addrTokens.city || addrTokens.district || '').trim();
      const district = String(addrTokens.district || city || '').trim();
      const state = String(addrTokens.state || '').trim();
      const postalCode = String(addrTokens.pincode || '').replace(/\D/g, '').slice(0, 6);
      const eLoc = item.eLoc ? String(item.eLoc).trim() : undefined;
      results.push({
        id: eLoc || `mappls_${lat.toFixed(4)}_${lng.toFixed(4)}`,
        name: placeName || locality || city || 'India',
        formattedAddress: placeAddress || [locality, city, state, postalCode].filter(Boolean).join(', '),
        locality: locality || placeName,
        city,
        district,
        state,
        postalCode,
        latitude: lat,
        longitude: lng,
        eLoc,
        placeType: item.type ? String(item.type) : undefined,
      });
    }
    cacheSet(cacheKey, results, 10 * 60 * 1000);
    return { ok: true, configured: true, data: results };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UPSTREAM_ERROR';
    const statusMatch = msg.match(/^MAPPLS_HTTP_(\d{3})$/);
    const httpStatus = statusMatch ? Number(statusMatch[1]) : undefined;
    const reasonCode =
      err instanceof Error && err.name === 'AbortError'
        ? 'MAPPLS_TIMEOUT'
        : msg.startsWith('MAPPLS_')
          ? msg
          : 'MAPPLS_UPSTREAM_ERROR';
    return { ok: false, configured: true, reasonCode, httpStatus };
  }
}

/**
 * Reusable server-side Mappls reverse-geocoding adapter for `server/location.ts`.
 */
export async function serverReverseGeocodeMappls(
  lat: number,
  lng: number
): Promise<MapplsServerLookupResult<MapplsServerPlaceCandidate>> {
  const cfg = getMapplsServerConfig();
  if (cfg.authMode === 'NOT_CONFIGURED') {
    return { ok: false, configured: false, reasonCode: 'MAPPLS_NOT_CONFIGURED' };
  }
  const quotaCfg = getBudgetGuardConfig();
  const quota = checkAndConsumeDailyQuota({
    scope: 'mappls_outbound',
    globalLimit: quotaCfg.mapplsDailyGlobalLimit,
  });
  if (!quota.allowed) {
    return { ok: false, configured: true, reasonCode: 'MAPPLS_DAILY_QUOTA_REACHED', httpStatus: 429 };
  }
  const cacheKey = `srv_rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = cacheGet<MapplsServerPlaceCandidate>(cacheKey);
  if (cached) {
    return { ok: true, configured: true, data: cached };
  }
  const url = `${cfg.searchBaseUrl}/api/places/rev_geocode?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`;
  try {
    const raw = (await callMapplsJson(url, cfg)) as { results?: Array<Record<string, unknown>> };
    const first = Array.isArray(raw?.results) ? raw.results[0] : null;
    if (!first) return { ok: false, configured: true, reasonCode: 'MAPPLS_EMPTY_RESULT' };
    const candidate: MapplsServerPlaceCandidate = {
      id: first.eLoc ? String(first.eLoc) : `mappls_${lat.toFixed(4)}_${lng.toFixed(4)}`,
      name: String(first.locality || first.subLocality || first.city || 'India'),
      formattedAddress: String(first.formatted_address || '').trim(),
      locality: String(first.locality || first.subLocality || first.poi || '').trim(),
      city: String(first.city || first.district || '').trim(),
      district: String(first.district || first.city || '').trim(),
      state: String(first.state || '').trim(),
      postalCode: String(first.pincode || '').replace(/\D/g, '').slice(0, 6),
      latitude: lat,
      longitude: lng,
      eLoc: first.eLoc ? String(first.eLoc).trim() : undefined,
    };
    cacheSet(cacheKey, candidate, 12 * 60 * 60 * 1000);
    return { ok: true, configured: true, data: candidate };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UPSTREAM_ERROR';
    const statusMatch = msg.match(/^MAPPLS_HTTP_(\d{3})$/);
    const httpStatus = statusMatch ? Number(statusMatch[1]) : undefined;
    const reasonCode =
      err instanceof Error && err.name === 'AbortError'
        ? 'MAPPLS_TIMEOUT'
        : msg.startsWith('MAPPLS_')
          ? msg
          : 'MAPPLS_UPSTREAM_ERROR';
    return { ok: false, configured: true, reasonCode, httpStatus };
  }
}

// ---- Zod Validation Schemas ----
const LatSchema = z.coerce.number().finite().min(-90).max(90);
const LngSchema = z.coerce.number().finite().min(-180).max(180);
const CoordSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

const AutosuggestSchema = z.object({
  query: z.string().trim().min(2).max(160),
  lat: LatSchema.optional(),
  lng: LngSchema.optional(),
});

const GeocodeSchema = z.object({
  address: z.string().trim().min(3).max(300),
});

const RevGeocodeSchema = z.object({
  lat: LatSchema,
  lng: LngSchema,
});

const NearbySchema = z.object({
  keywords: z.string().trim().min(2).max(100),
  lat: LatSchema,
  lng: LngSchema,
  radius: z.coerce.number().int().min(100).max(50_000).optional().default(5000),
});

const PlaceDetailSchema = z.object({
  eLoc: z.string().trim().regex(/^[A-Za-z0-9]{4,12}$/, 'Invalid Mappls eLoc / place code.'),
});

const DistanceMatrixSchema = z.object({
  origin: CoordSchema,
  destinations: z.array(CoordSchema).min(1).max(20),
  trafficEta: z.boolean().optional().default(true),
});

const RouteSchema = z.object({
  origin: CoordSchema,
  destination: CoordSchema,
  trafficEta: z.boolean().optional().default(true),
});

const AerialSchema = z.object({
  origin: CoordSchema,
  destination: CoordSchema,
});

const PoiAlongRouteSchema = z.object({
  path: z.string().trim().min(4).max(10_000),
  category: z.string().trim().min(2).max(60),
  buffer: z.number().int().min(50).max(5000).optional().default(500),
});

// ---- Response Normalizers ----
function normalizePlaces(raw: unknown): Array<Record<string, unknown>> {
  const obj = (raw || {}) as Record<string, unknown>;
  const list = Array.isArray(obj.suggestedLocations)
    ? obj.suggestedLocations
    : Array.isArray(obj.copResults)
    ? obj.copResults
    : obj.copResults && typeof obj.copResults === 'object'
    ? [obj.copResults]
    : Array.isArray(obj.results)
    ? obj.results
    : [];

  return list.slice(0, 15).map((item) => {
    const p = (item || {}) as Record<string, unknown>;
    const tokens = (p.addressTokens || {}) as Record<string, unknown>;
    const lat = Number(p.latitude ?? p.lat ?? p.entryLatitude);
    const lng = Number(p.longitude ?? p.lng ?? p.entryLongitude);
    return {
      placeName: String(p.placeName || p.name || p.formattedAddress || p.locality || '').trim(),
      placeAddress: String(p.placeAddress || p.formattedAddress || p.formatted_address || '').trim(),
      locality: String(tokens.locality || tokens.subLocality || p.locality || '').trim() || undefined,
      city: String(tokens.city || tokens.district || p.city || '').trim() || undefined,
      state: String(tokens.state || p.state || '').trim() || undefined,
      postalCode: String(tokens.pincode || p.pincode || p.postalCode || '').trim() || undefined,
      eLoc: String(p.eLoc || p.eloc || p.mapplsPin || '').trim() || undefined,
      placeId: String(p.placeId || p.eLoc || p.mapplsPin || '').trim() || undefined,
      latitude: Number.isFinite(lat) ? lat : undefined,
      longitude: Number.isFinite(lng) ? lng : undefined,
      type: typeof p.type === 'string' ? p.type : undefined,
      distanceMeters: Number.isFinite(Number(p.distance)) ? Number(p.distance) : undefined,
    };
  });
}

export function createMapplsRouter(opts?: {
  limiter?: RequestHandler;
  preAuthGuard?: RequestHandler;
}) {
  const router = express.Router();

  const mapplsLimiter =
    opts?.limiter ||
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many location requests. Please wait briefly and try again.' },
    });

  // 1. Minimal public status check (never exposes auth mode internals)
  router.get('/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const pub = getMapplsPublicStatus();
    res.json({
      configured: pub.configured,
      services: pub.services,
    });
  });

  // All Mappls data proxy routes require verified Firebase identity, App Check (when enforced), and active account status
  if (opts?.preAuthGuard) {
    router.use(opts.preAuthGuard);
  }
  router.use(verifyFirebaseIdToken, verifyAppCheck, mapplsLimiter, requireActiveAccount());

  // 2. Autosuggest API
  router.get('/autosuggest', async (req, res) => {
    const parsed = AutosuggestSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PARAMS', error: 'Enter 2 to 160 characters and valid optional coordinates.' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { query, lat, lng } = parsed.data;
    const cacheKey = `auto:${query.toLowerCase()}:${lat?.toFixed(3) ?? ''}:${lng?.toFixed(3) ?? ''}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({ query });
      if (lat !== undefined && lng !== undefined) qs.set('location', `${lat},${lng}`);
      const url =
        cfg.authMode === 'STATIC_KEY'
          ? `${cfg.searchBaseUrl}/search/places/autosuggest/json?${qs.toString()}`
          : `${cfg.atlasBaseUrl}/api/places/search/json?${qs.toString()}`;
      const raw = await callMapplsJson(url, cfg);
      const payload = { source: 'MAPPLS_AUTOSUGGEST', results: normalizePlaces(raw) };
      cacheSet(cacheKey, payload, 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Address suggestions are temporarily unavailable.');
    }
  });

  // 3. Geocode API
  router.get('/geocode', async (req, res) => {
    const parsed = GeocodeSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PARAMS', error: 'Enter a valid address (3 to 300 characters).' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const cacheKey = `geo:${parsed.data.address.toLowerCase()}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({ address: parsed.data.address });
      const url =
        cfg.authMode === 'STATIC_KEY'
          ? `${cfg.searchBaseUrl}/search/address/geocode?${qs.toString()}`
          : `${cfg.atlasBaseUrl}/api/places/geocode?${qs.toString()}`;
      const raw = await callMapplsJson(url, cfg);
      const payload = { source: 'MAPPLS_GEOCODE', results: normalizePlaces(raw) };
      cacheSet(cacheKey, payload, 5 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Geocoding failed for this address.');
    }
  });

  // 4. Reverse Geocode API
  router.get('/rev-geocode', async (req, res) => {
    const parsed = RevGeocodeSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_COORDS', error: 'Supply valid latitude (-90..90) and longitude (-180..180).' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { lat, lng } = parsed.data;
    const cacheKey = `rgeo:${lat.toFixed(4)}:${lng.toFixed(4)}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
      const url =
        cfg.authMode === 'STATIC_KEY'
          ? `${cfg.searchBaseUrl}/search/address/rev-geocode?${qs.toString()}`
          : `${cfg.apisBaseUrl}/advancedmaps/v1/__MAPPLS_TOKEN__/rev_geocode?${qs.toString()}`;
      const raw = (await callMapplsJson(url, cfg, { usePathToken: cfg.authMode === 'OAUTH2' })) as {
        results?: Array<Record<string, unknown>>;
      };
      const first = raw?.results?.[0] || {};
      const payload = {
        source: 'MAPPLS',
        formattedAddress: String(first.formatted_address || first.formattedAddress || '').trim(),
        locality: String(first.subLocality || first.locality || first.subDistrict || first.city || '').trim(),
        city: String(first.city || first.district || '').trim() || undefined,
        state: String(first.state || '').trim() || undefined,
        postalCode: String(first.pincode || '').trim() || undefined,
        eLoc: String(first.mapplsPin || first.eLoc || '').trim() || undefined,
        latitude: lat,
        longitude: lng,
      };
      cacheSet(cacheKey, payload, 5 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Reverse geocoding failed for these coordinates.');
    }
  });

  // 5. Text Search API
  router.get('/textsearch', async (req, res) => {
    const parsed = AutosuggestSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PARAMS', error: 'Enter a search query (2 to 160 characters).' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { query, lat, lng } = parsed.data;
    const cacheKey = `text:${query.toLowerCase()}:${lat?.toFixed(3) ?? ''}:${lng?.toFixed(3) ?? ''}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({ query });
      if (lat !== undefined && lng !== undefined) qs.set('location', `${lat},${lng}`);
      const url = `${cfg.atlasBaseUrl}/api/places/textsearch/json?${qs.toString()}`;
      const raw = await callMapplsJson(url, cfg);
      const payload = { source: 'MAPPLS_TEXT_SEARCH', results: normalizePlaces(raw) };
      cacheSet(cacheKey, payload, 2 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Text search is temporarily unavailable.');
    }
  });

  // 6. Nearby API
  router.get('/nearby', async (req, res) => {
    const parsed = NearbySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PARAMS', error: 'Supply keywords, valid latitude/longitude, and radius (100..50000m).' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { keywords, lat, lng, radius } = parsed.data;
    const cacheKey = `nearby:${keywords.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({
        keywords,
        refLocation: `${lat},${lng}`,
        radius: String(radius),
      });
      const url = `${cfg.atlasBaseUrl}/api/places/nearby/json?${qs.toString()}`;
      const raw = await callMapplsJson(url, cfg);
      const payload = { source: 'MAPPLS_NEARBY', results: normalizePlaces(raw) };
      cacheSet(cacheKey, payload, 2 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Nearby search is temporarily unavailable.');
    }
  });

  // 7. Place Detail / eLoc API
  router.get('/place-detail', async (req, res) => {
    const parsed = PlaceDetailSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_ELOC', error: 'Supply a valid Mappls eLoc code.' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const cacheKey = `eloc:${parsed.data.eLoc.toUpperCase()}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const url = `${cfg.exploreBaseUrl}/apis/O2O/entity/${encodeURIComponent(parsed.data.eLoc)}`;
      const raw = (await callMapplsJson(url, cfg)) as Record<string, unknown>;
      const normalized = normalizePlaces({ results: [raw] })[0] || { placeName: '', placeAddress: '', eLoc: parsed.data.eLoc };
      const payload = { source: 'MAPPLS_PLACE_DETAIL', place: normalized };
      cacheSet(cacheKey, payload, 10 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Place detail lookup failed for this eLoc.');
    }
  });

  // 8. Distance Matrix (Non-Traffic & Traffic ETA)
  router.post('/distance-matrix', async (req, res) => {
    const parsed = DistanceMatrixSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_COORDS', error: 'Supply valid origin and 1 to 20 destination coordinates.' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { origin, destinations, trafficEta } = parsed.data;
    const coordList = [origin, ...destinations]
      .map((c) => `${c.longitude.toFixed(6)},${c.latitude.toFixed(6)}`)
      .join(';');
    const endpointType = trafficEta ? 'distance_matrix_eta' : 'distance_matrix';
    const destIndexes = destinations.map((_, i) => i + 1).join(';');
    const cacheCoords = [origin, ...destinations]
      .map((c) => `${c.longitude.toFixed(4)},${c.latitude.toFixed(4)}`)
      .join(';');
    const cacheKey = `dm:${endpointType}:${crypto.createHash('sha256').update(cacheCoords).digest('hex').slice(0, 24)}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const url = `${cfg.apisBaseUrl}/advancedmaps/v1/__MAPPLS_TOKEN__/${endpointType}/driving/${coordList}?sources=0&destinations=${destIndexes}`;
      const raw = (await callMapplsJson(url, cfg, { usePathToken: true })) as {
        results?: { distances?: number[][]; durations?: number[][] };
      };
      const distances = raw?.results?.distances?.[0] || [];
      const durations = raw?.results?.durations?.[0] || [];
      const mode = trafficEta ? 'DRIVING_TRAFFIC_ETA' : 'DRIVING_NON_TRAFFIC';
      const entries = destinations.map((_, idx) => ({
        distanceMeters: Number.isFinite(Number(distances[idx])) ? Number(distances[idx]) : null,
        durationSeconds: Number.isFinite(Number(durations[idx])) ? Number(durations[idx]) : null,
        mode,
      }));
      const payload = { source: trafficEta ? 'MAPPLS_DISTANCE_MATRIX_ETA' : 'MAPPLS_DISTANCE_MATRIX', entries };
      cacheSet(cacheKey, payload, 5 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Distance matrix calculation is temporarily unavailable.');
    }
  });

  // 9. Route ADV (Non-Traffic) & Route ETA (Traffic)
  router.post('/route', async (req, res) => {
    const parsed = RouteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_COORDS', error: 'Supply valid origin and destination coordinates.' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const { origin, destination, trafficEta } = parsed.data;
    const coordPair = `${origin.longitude.toFixed(6)},${origin.latitude.toFixed(6)};${destination.longitude.toFixed(6)},${destination.latitude.toFixed(6)}`;
    const endpointType = trafficEta ? 'route_eta' : 'route_adv';
    const cacheKey = `route:${endpointType}:${origin.longitude.toFixed(4)},${origin.latitude.toFixed(4)};${destination.longitude.toFixed(4)},${destination.latitude.toFixed(4)}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const url =
        cfg.authMode === 'STATIC_KEY'
          ? `${cfg.routeBaseUrl}/route/direction/${endpointType}/driving/${coordPair}?geometries=polyline&overview=full`
          : `${cfg.apisBaseUrl}/advancedmaps/v1/__MAPPLS_TOKEN__/${endpointType}/driving/${coordPair}?geometries=polyline&overview=full`;
      const raw = (await callMapplsJson(url, cfg, { usePathToken: cfg.authMode === 'OAUTH2' })) as {
        routes?: Array<{ distance?: number; duration?: number; geometry?: string }>;
      };
      const route = raw?.routes?.[0];
      if (!route || !Number.isFinite(Number(route.distance))) {
        return res.status(502).json({ code: 'MAPPLS_NO_ROUTE', error: 'No drivable route was returned for these coordinates.' });
      }
      const encoded = typeof route.geometry === 'string' ? route.geometry : '';
      const payload = {
        source: 'MAPPLS',
        mode: trafficEta ? 'ROUTE_ETA_TRAFFIC' : 'ROUTE_ADV_NON_TRAFFIC',
        distanceMeters: Number(route.distance),
        durationSeconds: Number(route.duration || 0),
        geometryEncoded: encoded || undefined,
        geometryPrecision: 5,
        coordinates: encoded ? decodePolyline(encoded, 5) : [],
      };
      cacheSet(cacheKey, payload, 5 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Route calculation is temporarily unavailable.');
    }
  });

  // 10. Aerial Distance (Explicit straight-line fallback when Mappls isn't configured)
  router.post('/aerial-distance', (req, res) => {
    const parsed = AerialSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_COORDS', error: 'Supply valid origin and destination coordinates.' });
    }
    const distanceKm = haversineAerialKm(parsed.data.origin, parsed.data.destination);
    return res.json({
      distanceKm,
      distanceMeters: Math.round(distanceKm * 1000),
      source: 'HAVERSINE_FALLBACK',
      note: 'Straight-line aerial distance only — NOT actual driving distance or ETA.',
    });
  });

  // 11. POI Along Route
  router.post('/poi-along-route', async (req, res) => {
    const parsed = PoiAlongRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PARAMS', error: 'Supply an encoded polyline path and POI category.' });
    }
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const cacheKey = `poi:${crypto
      .createHash('sha256')
      .update(`${parsed.data.path}|${parsed.data.category.toLowerCase()}|${parsed.data.buffer}`)
      .digest('hex')
      .slice(0, 24)}`;
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const qs = new URLSearchParams({
        path: parsed.data.path,
        category: parsed.data.category,
        buffer: String(parsed.data.buffer),
      });
      const url = `${cfg.searchBaseUrl}/search/places/along-route?${qs.toString()}`;
      const raw = await callMapplsJson(url, cfg);
      const payload = { source: 'MAPPLS_POI_ALONG_ROUTE', results: normalizePlaces(raw) };
      cacheSet(cacheKey, payload, 5 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'POI along route lookup is temporarily unavailable.');
    }
  });

  // 12. List Map Styles API
  router.get('/styles', async (_req, res) => {
    const cfg = getMapplsServerConfig();
    if (cfg.authMode === 'NOT_CONFIGURED') return safeErrorResponse(res, new Error('MAPPLS_NOT_CONFIGURED'), '');

    const cacheKey = 'styles:list';
    const hit = cacheGet<unknown>(cacheKey);
    if (hit) return res.json(hit);
    if (!enforceMapplsDailyQuota(res)) return;

    try {
      const raw = (await callMapplsJson(cfg.stylesUrl, cfg)) as { data?: Array<Record<string, unknown>>; styles?: Array<Record<string, unknown>> };
      const list = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.styles) ? raw.styles : [];
      const payload = {
        source: 'MAPPLS_STYLES',
        styles: list.slice(0, 20).map((s) => ({
          id: String(s.name || s.id || ''),
          name: String(s.displayName || s.name || s.id || ''),
          description: typeof s.description === 'string' ? s.description : undefined,
          previewUrl:
            typeof s.imageUrl === 'string' && isSafeExternalUrl(s.imageUrl, ALLOWED_MAPPLS_HOSTS)
              ? s.imageUrl
              : undefined,
        })),
      };
      cacheSet(cacheKey, payload, 30 * 60_000);
      return res.json(payload);
    } catch (err) {
      return safeErrorResponse(res, err, 'Map styles list is temporarily unavailable.');
    }
  });

  return router;
}
