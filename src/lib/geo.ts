/**
 * Shared pure-TypeScript geospatial helpers (framework-agnostic for web & future mobile apps).
 * Straight-line calculations are explicitly labeled as AERIAL distance — never driving ETA.
 */
import type { GeoCoordinates, ProfessionalProfile } from '../types';

export const DEFAULT_INDIA_CENTER: GeoCoordinates = {
  latitude: 12.9716,
  longitude: 77.6412,
};

export function isValidLatitude(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

export function isValidLongitude(lng: unknown): lng is number {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return isValidLatitude(lat) && isValidLongitude(lng);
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
  serviceRadiusKm = 15
): boolean {
  if (!isValidLatLng(customerCoords.latitude, customerCoords.longitude)) return false;
  if (!isValidLatLng(proCoords.latitude, proCoords.longitude)) return false;
  return haversineAerialKm(customerCoords, proCoords) <= Math.max(1, serviceRadiusKm);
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
}

/**
 * Fair, non-paid-placement matching score.
 * Strictly requires pro.isEligible === true (paid ranking NEVER overrides eligibility or trust).
 */
export function computeFairLocationMatchScore(
  pro: ProfessionalProfile,
  ctx: LocationMatchContext
): { score: number; aerialKm: number | null; withinRadius: boolean; localityMatch: boolean } {
  if (!pro.isEligible) {
    return { score: -1, aerialKm: null, withinRadius: false, localityMatch: false };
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

  // Geospatial distance & coverage radius
  let aerialKm: number | null = null;
  let withinRadius = true;
  if (ctx.customerCoords && isValidLatLng(ctx.customerCoords.latitude, ctx.customerCoords.longitude) && isValidLatLng(pro.lat, pro.lng)) {
    aerialKm = haversineAerialKm(ctx.customerCoords, { latitude: pro.lat, longitude: pro.lng });
    const radius = pro.serviceRadiusKm && pro.serviceRadiusKm > 0 ? pro.serviceRadiusKm : 15;
    withinRadius = aerialKm <= radius;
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

  return { score, aerialKm, withinRadius, localityMatch };
}
