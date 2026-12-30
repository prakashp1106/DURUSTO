/**
 * Shared pure-TypeScript geospatial helpers (framework-agnostic for web & future mobile apps).
 * Straight-line calculations are explicitly labeled as AERIAL distance — never driving ETA.
 */
import type { GeoCoordinates, ProfessionalProfile } from '../types';

export const DEFAULT_INDIA_CENTER: GeoCoordinates = {
  latitude: 12.9716,
  longitude: 77.6412,
};

/** Strict Mission 04 nearby discovery bounds: 5 km default, 7 km absolute maximum. */
export const DEFAULT_DISCOVERY_RADIUS_KM = 5;
export const MAX_DISCOVERY_RADIUS_KM = 7;
export const MIN_DISCOVERY_RADIUS_KM = 1;

/**
 * Coarse geohash precision for public/approx discovery indexes on `serviceRequests`.
 * Precision 5 (~4.9 km x 4.9 km cell) matches our 5 km discovery band without leaking
 * ~153 m precision-7 home locations to invited professionals.
 */
export const PUBLIC_APPROX_GEOHASH_PRECISION = 5;

/** Canonical Indian 6-digit PIN code pattern (first digit 1-9; rejects 0xxxxx). */
export const INDIAN_PIN_REGEX = /^[1-9][0-9]{5}$/;

export function isValidIndianPin(pin: unknown): boolean {
  return typeof pin === 'string' && INDIAN_PIN_REGEX.test(pin.trim());
}

/**
 * Canonical location source values (mirrors `LocationSourceType` and `firestore.rules`).
 * Explicitly maps legacy aliases without silently misrepresenting provider origin.
 */
export const CANONICAL_LOCATION_SOURCES = [
  'MAPPLS',
  'PHOTON_OSM',
  'NOMINATIM_OSM',
  'INDIA_POST_PIN_API',
  'MAP_PIN',
  'MANUAL',
] as const;

export type CanonicalLocationSource = (typeof CANONICAL_LOCATION_SOURCES)[number];

const LEGACY_LOCATION_SOURCE_MAP: Record<string, CanonicalLocationSource> = {
  MAPPLS: 'MAPPLS',
  PHOTON: 'PHOTON_OSM',
  PHOTON_OSM: 'PHOTON_OSM',
  NOMINATIM: 'NOMINATIM_OSM',
  NOMINATIM_OSM: 'NOMINATIM_OSM',
  INDIA_POST_PIN_API: 'INDIA_POST_PIN_API',
  GPS: 'MAP_PIN',
  MAP_PIN: 'MAP_PIN',
  MANUAL: 'MANUAL',
};

export function normalizeLocationSource(raw: unknown): CanonicalLocationSource | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toUpperCase();
  return LEGACY_LOCATION_SOURCE_MAP[key] ?? null;
}

/** Conservative bounding box covering India mainland + islands. */
export const INDIA_LAT_MIN = 6.0;
export const INDIA_LAT_MAX = 37.6;
export const INDIA_LNG_MIN = 68.0;
export const INDIA_LNG_MAX = 97.6;

export type SafeDistanceBand = 'Within 5 km' | '5–7 km';

export function isValidLatitude(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

export function isValidLongitude(lng: unknown): lng is number {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return isValidLatitude(lat) && isValidLongitude(lng);
}

export function isWithinIndiaBounds(lat: unknown, lng: unknown): boolean {
  return (
    isValidLatitude(lat) &&
    isValidLongitude(lng) &&
    lat >= INDIA_LAT_MIN &&
    lat <= INDIA_LAT_MAX &&
    lng >= INDIA_LNG_MIN &&
    lng <= INDIA_LNG_MAX
  );
}

export function clampDiscoveryRadiusKm(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_DISCOVERY_RADIUS_KM;
  return Math.min(MAX_DISCOVERY_RADIUS_KM, Math.max(MIN_DISCOVERY_RADIUS_KM, Math.round(raw * 10) / 10));
}

export function validateDiscoveryRadiusKm(
  raw: unknown
): { ok: true; radiusKm: number } | { ok: false; code: 'INVALID_RADIUS' | 'RADIUS_EXCEEDS_MAX'; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, radiusKm: DEFAULT_DISCOVERY_RADIUS_KM };
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < MIN_DISCOVERY_RADIUS_KM) {
    return {
      ok: false,
      code: 'INVALID_RADIUS',
      message: `Search distance must be between ${MIN_DISCOVERY_RADIUS_KM} km and ${MAX_DISCOVERY_RADIUS_KM} km.`,
    };
  }
  if (num > MAX_DISCOVERY_RADIUS_KM) {
    return {
      ok: false,
      code: 'RADIUS_EXCEEDS_MAX',
      message: `Nearby discovery is limited to a maximum of ${MAX_DISCOVERY_RADIUS_KM} km.`,
    };
  }
  return { ok: true, radiusKm: Math.round(num * 10) / 10 };
}

/**
 * Maps an exact server-computed aerial distance to a privacy-preserving distance band.
 * Returns null if distance exceeds the strict 7 km nearby discovery ceiling or is invalid.
 */
export function getSafeDistanceBand(aerialKm: number | null | undefined): SafeDistanceBand | null {
  if (typeof aerialKm !== 'number' || !Number.isFinite(aerialKm) || aerialKm < 0) return null;
  if (aerialKm <= DEFAULT_DISCOVERY_RADIUS_KM) return 'Within 5 km';
  if (aerialKm <= MAX_DISCOVERY_RADIUS_KM) return '5–7 km';
  return null;
}

/**
 * Computes great-circle straight-line (aerial) distance in kilometers using the Haversine formula.
 * Do NOT present this as actual road distance or driving ETA.
 */
export function haversineAerialKm(from: GeoCoordinates, to: GeoCoordinates): number {
  if (!isValidLatLng(from.latitude, from.longitude) || !isValidLatLng(to.latitude, to.longitude)) {
    throw new Error('Invalid coordinates supplied to haversineAerialKm.');
  }
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLng = toRad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function isWithinServiceRadius(
  customerCoords: GeoCoordinates,
  proCoords: GeoCoordinates,
  serviceRadiusKm = DEFAULT_DISCOVERY_RADIUS_KM
): boolean {
  if (!isValidLatLng(customerCoords.latitude, customerCoords.longitude)) return false;
  if (!isValidLatLng(proCoords.latitude, proCoords.longitude)) return false;
  const capped = clampDiscoveryRadiusKm(serviceRadiusKm);
  return haversineAerialKm(customerCoords, proCoords) <= capped;
}

// ---- Pure-TypeScript Geohash Index (Zero Dependencies, Firestore-Compatible Range Bounds) ----
const GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Encodes a valid lat/lng coordinate into a base32 geohash string.
 * Default precision 7 (~153 m cell) is suitable for indexed radius filtering without storing
 * exact precision-10+ addresses in public indexes. For public discovery prefixes, slice to 5–6 chars.
 */
export function encodeGeohash(lat: number, lng: number, precision = 7): string {
  if (!isValidLatLng(lat, lng)) {
    throw new Error('Invalid coordinates supplied to encodeGeohash.');
  }
  const targetLen = Math.min(10, Math.max(1, Math.floor(precision)));
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let hash = '';

  while (hash.length < targetLen) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        idx = idx * 2 + 1;
        lngMin = mid;
      } else {
        idx = idx * 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx = idx * 2;
        latMax = mid;
      }
    }
    evenBit = !evenBit;
    if (++bit === 5) {
      hash += GEOHASH_BASE32.charAt(idx);
      bit = 0;
      idx = 0;
    }
  }
  return hash;
}

/**
 * Returns lexicographical `[start, end]` geohash query bounds covering a circle of
 * `radiusKm` (strictly capped at 7 km) around `center`. Always follow up with exact
 * server-side `haversineAerialKm` filtering to remove corner false positives.
 */
export function geohashQueryBounds(
  center: GeoCoordinates,
  radiusKm = DEFAULT_DISCOVERY_RADIUS_KM
): Array<[string, string]> {
  if (!isValidLatLng(center.latitude, center.longitude)) return [];
  const cappedKm = clampDiscoveryRadiusKm(radiusKm);
  // Precision 5 (~4.9 km cell height) covers 5–7 km circles with at most 9 cells
  const precision = cappedKm <= 2 ? 6 : 5;
  const latDegPerKm = 1 / 110.574;
  const cosLat = Math.max(0.15, Math.cos((center.latitude * Math.PI) / 180));
  const lngDegPerKm = 1 / (111.32 * cosLat);
  const dLat = cappedKm * latDegPerKm;
  const dLng = cappedKm * lngDegPerKm;

  const sampleOffsets: Array<[number, number]> = [
    [0, 0],
    [dLat, 0],
    [-dLat, 0],
    [0, dLng],
    [0, -dLng],
    [dLat, dLng],
    [dLat, -dLng],
    [-dLat, dLng],
    [-dLat, -dLng],
  ];

  const uniquePrefixes = new Set<string>();
  for (const [oLat, oLng] of sampleOffsets) {
    const sLat = Math.max(-89.9999, Math.min(89.9999, center.latitude + oLat));
    let sLng = center.longitude + oLng;
    if (sLng > 180) sLng -= 360;
    if (sLng < -180) sLng += 360;
    uniquePrefixes.add(encodeGeohash(sLat, sLng, precision));
  }

  return Array.from(uniquePrefixes)
    .sort()
    .map((prefix) => [prefix, `${prefix}~`] as [string, string]);
}

/** Checks whether a stored geohash overlaps any query range returned by `geohashQueryBounds`. */
export function geohashMatchesBounds(
  geohash: string | undefined | null,
  bounds: Array<[string, string]>
): boolean {
  if (!geohash || typeof geohash !== 'string') return false;
  return bounds.some(([start, end]) => geohash >= start && geohash <= end);
}

/**
 * Coarse coordinate rounding (~1.1 km) suitable strictly for non-sensitive public locality indexes.
 * Never expose full-precision home coordinates in public profiles or request previews.
 */
export function coerceApproxCoord(val: number): number {
  return Math.round(val * 100) / 100;
}

export interface LocationConsistencyResult {
  consistent: boolean;
  warnings: string[];
  pinValid: boolean;
  coordsInIndia: boolean;
}

/**
 * Lightweight deterministic consistency check for PIN code, city/state, and optional coordinates.
 * Never fabricates coordinates; flags obvious mismatches for user review before saving.
 */
export function validateLocationConsistency(input: {
  locality?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  latitude?: number;
  longitude?: number;
  localityVerified?: boolean;
}): LocationConsistencyResult {
  const warnings: string[] = [];
  const pin = (input.postalCode || '').trim();
  const pinValid = pin.length === 0 ? true : INDIAN_PIN_REGEX.test(pin);
  if (!pinValid) {
    warnings.push('Enter a valid 6-digit Indian PIN code.');
  }

  const hasLat = input.latitude !== undefined;
  const hasLng = input.longitude !== undefined;
  let coordsInIndia = true;
  if (hasLat || hasLng) {
    if (!isValidLatLng(input.latitude, input.longitude)) {
      coordsInIndia = false;
      warnings.push('Map location is invalid. Please pick a location on the map again.');
    } else if (!isWithinIndiaBounds(input.latitude, input.longitude)) {
      coordsInIndia = false;
      warnings.push('Selected map location is outside India.');
    }
  }

  // First digit of Indian PIN roughly maps to postal regions (1-8 mainland, 9 APS)
  const PIN_REGION_STATES: Record<string, string[]> = {
    '1': ['delhi', 'haryana', 'punjab', 'himachal pradesh', 'jammu', 'kashmir', 'ladakh', 'chandigarh'],
    '2': ['uttar pradesh', 'uttarakhand'],
    '3': ['rajasthan', 'gujarat', 'daman', 'diu', 'dadra'],
    '4': ['maharashtra', 'goa', 'madhya pradesh', 'chhattisgarh'],
    '5': ['telangana', 'andhra pradesh', 'karnataka'],
    '6': ['tamil nadu', 'kerala', 'puducherry', 'lakshadweep'],
    '7': ['west bengal', 'odisha', 'assam', 'sikkim', 'arunachal', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'tripura', 'andaman'],
    '8': ['bihar', 'jharkhand'],
  };
  if (pinValid && pin.length === 6 && input.state && input.state.trim()) {
    const allowedStates = PIN_REGION_STATES[pin[0]];
    const stateLower = input.state.trim().toLowerCase();
    if (allowedStates && !allowedStates.some((st) => stateLower.includes(st))) {
      warnings.push('PIN code does not appear to match the entered state. Please review both.');
    }
  }

  if (input.localityVerified && !coordsInIndia) {
    warnings.push('Unverified map location cannot be marked as verified.');
  }

  return {
    consistent: warnings.length === 0,
    warnings,
    pinValid,
    coordsInIndia,
  };
}

export function formatDistanceKm(km: number | null | undefined): string {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return '—';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}

export function formatDurationMinutes(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
}

/**
 * Decodes Google/OSRM/Mappls encoded polyline string into [lat, lng] pairs.
 * Supports both precision=5 (standard polyline) and precision=6 (polyline6).
 */
export function decodePolyline(encoded: string, precision = 5): Array<[number, number]> {
  if (!encoded || typeof encoded !== 'string') return [];
  const factor = Math.pow(10, precision);
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      if (index >= encoded.length) return coords;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      if (index >= encoded.length) return coords;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lat / factor, lng / factor]);
  }
  return coords;
}

export interface LocationMatchContext {
  categoryId: string;
  subcategory?: string;
  customerCoords?: GeoCoordinates | null;
  customerLocality?: string;
  drivingDistancesKm?: Record<string, number | undefined>;
  radiusKm?: number;
}

/**
 * Fair, non-paid-placement matching score.
 * Strictly requires pro.isEligible === true and enforces the 5–7 km maximum nearby discovery radius.
 */
export function computeFairLocationMatchScore(
  pro: ProfessionalProfile,
  ctx: LocationMatchContext
): { score: number; aerialKm: number | null; withinRadius: boolean; localityMatch: boolean; distanceBand: SafeDistanceBand | null } {
  if (!pro.isEligible) {
    return { score: -1, aerialKm: null, withinRadius: false, localityMatch: false, distanceBand: null };
  }

  let score = 0;
  // Category & subcategory relevance
  if (pro.primaryCategory === ctx.categoryId) score += 40;
  else if (pro.secondaryCategories.includes(ctx.categoryId)) score += 25;

  if (ctx.subcategory) {
    const subLower = ctx.subcategory.toLowerCase();
    if (pro.subcategories.some((s) => s.toLowerCase().includes(subLower) || subLower.includes(s.toLowerCase()))) {
      score += 15;
    }
    if (pro.skills.some((s) => s.toLowerCase().includes(subLower)) || pro.specializations.some((s) => s.toLowerCase().includes(subLower))) {
      score += 8;
    }
  }

  // Availability
  if (pro.availability === 'AVAILABLE') score += 20;
  else if (pro.availability === 'BUSY') score += 5;

  // Locality string match fallback
  const locLower = (ctx.customerLocality || '').trim().toLowerCase();
  const localityMatch = Boolean(
    locLower &&
      (pro.locality.toLowerCase().includes(locLower) ||
        (pro.city && pro.city.toLowerCase().includes(locLower)) ||
        pro.serviceAreas.some((area) => area.toLowerCase().includes(locLower) || locLower.includes(area.toLowerCase())))
  );
  if (localityMatch) score += 12;

  // Geospatial distance & strict 5–7 km coverage radius
  let aerialKm: number | null = null;
  let withinRadius = true;
  let distanceBand: SafeDistanceBand | null = null;
  if (ctx.customerCoords && isValidLatLng(ctx.customerCoords.latitude, ctx.customerCoords.longitude) && isValidLatLng(pro.lat, pro.lng)) {
    aerialKm = haversineAerialKm(ctx.customerCoords, { latitude: pro.lat, longitude: pro.lng });
    const proRadius = clampDiscoveryRadiusKm(pro.serviceRadiusKm ?? DEFAULT_DISCOVERY_RADIUS_KM);
    const requestedRadius = clampDiscoveryRadiusKm(ctx.radiusKm ?? proRadius);
    const effectiveMax = Math.min(MAX_DISCOVERY_RADIUS_KM, Math.min(proRadius, requestedRadius));
    withinRadius = aerialKm <= effectiveMax;
    distanceBand = getSafeDistanceBand(aerialKm);
    const effectiveDist = ctx.drivingDistancesKm?.[pro.uid] ?? aerialKm;
    score += withinRadius ? 18 : -15;
    score += Math.max(0, 20 - effectiveDist * 1.5);
  }

  // Experience & trust quality signals
  score += Math.min(10, (pro.yearsExperience || 0) * 1.2);
  score += (pro.rating || 0) * 3;
  score += ((pro.responseRate || 0) / 100) * 8;
  score -= (pro.disputeCount || 0) * 4;
  score -= (pro.cancellationRate || 0) * 0.5;

  return { score, aerialKm, withinRadius, localityMatch, distanceBand };
}
