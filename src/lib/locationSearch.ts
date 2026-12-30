import { isValidLatLng } from './geo';
import type { StructuredLocation } from '../types';

export interface IndianPinPlaceResult {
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

export interface IndianLocalityPlaceResult {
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

export interface IndianReverseGeocodeResult {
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

export function isValidIndianPin(raw: string): boolean {
  return /^[1-9][0-9]{5}$/.test(raw.trim());
}

/**
 * Extracts a 6-digit Indian PIN code from a free-text search query if present.
 */
export function extractIndianPin(query: string): string | null {
  const match = query.match(/\b([1-9][0-9]{5})\b/);
  return match ? match[1] : null;
}

export function formatVerifiedLocationLabel(loc: Partial<StructuredLocation>): string {
  const parts = [loc.locality, loc.city, loc.state].filter(
    (p): p is string => Boolean(p && p.trim())
  );
  const deduped: string[] = [];
  for (const part of parts) {
    const clean = part.trim();
    if (!deduped.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      deduped.push(clean);
    }
  }
  const base = deduped.join(', ');
  if (loc.postalCode && isValidIndianPin(loc.postalCode)) {
    return base ? `${base} - ${loc.postalCode}` : loc.postalCode;
  }
  return base;
}

export function isStructuredLocationValid(loc: Partial<StructuredLocation>): boolean {
  const hasLocality = Boolean(loc.locality && loc.locality.trim().length >= 2);
  const hasCityOrState = Boolean(
    (loc.city && loc.city.trim().length >= 2) || (loc.state && loc.state.trim().length >= 2)
  );
  const hasCoords = isValidLatLng(loc.latitude, loc.longitude);
  return hasLocality && (hasCityOrState || hasCoords);
}

/**
 * Real India locality & city search via DURUSTO's backend OpenStreetMap Photon/Nominatim proxy.
 * Works for both guest/registering visitors and signed-in users without exposing API keys.
 */
export async function searchIndianLocalities(
  query: string,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  results: IndianLocalityPlaceResult[];
}> {
  const clean = query.trim();
  if (clean.length < 2) {
    return { ok: false, code: 'QUERY_TOO_SHORT', results: [] };
  }
  try {
    const res = await fetch(`/api/location/search?q=${encodeURIComponent(clean)}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      code?: string;
      error?: string;
      results?: IndianLocalityPlaceResult[];
    };
    if (!res.ok) {
      return {
        ok: false,
        code: payload.code || `HTTP_${res.status}`,
        error:
          res.status === 429
            ? 'Too many location searches right now. Please wait a moment and try again.'
            : payload.error || 'Could not search Indian localities right now.',
        results: [],
      };
    }
    return {
      ok: true,
      results: Array.isArray(payload.results) ? payload.results : [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, code: 'ABORTED', results: [] };
    }
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Could not reach the locality search service right now.',
      results: [],
    };
  }
}

/**
 * Real India reverse geocoding via DURUSTO's backend OpenStreetMap Photon/Nominatim proxy.
 */
export async function reverseGeocodeIndianCoords(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  result?: IndianReverseGeocodeResult;
}> {
  if (!isValidLatLng(lat, lng)) {
    return { ok: false, code: 'INVALID_COORDS', error: 'Invalid coordinates.' };
  }
  try {
    const res = await fetch(
      `/api/location/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`,
      { signal, headers: { Accept: 'application/json' } }
    );
    const payload = (await res.json()) as {
      code?: string;
      error?: string;
      result?: IndianReverseGeocodeResult;
    };
    if (!res.ok || !payload.result) {
      return {
        ok: false,
        code: payload.code || `HTTP_${res.status}`,
        error: payload.error || 'Could not resolve street address for this pin.',
      };
    }
    return { ok: true, result: payload.result };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, code: 'ABORTED' };
    }
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Could not reach the location lookup service right now.',
    };
  }
}

/**
 * Calls DURUSTO's backend India Post PIN code proxy.
 * Works for both guest/registering visitors and signed-in users without exposing external keys.
 */
export async function lookupIndianPinCode(
  pin: string,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  results: IndianPinPlaceResult[];
}> {
  const clean = pin.trim();
  if (!isValidIndianPin(clean)) {
    return {
      ok: false,
      code: 'INVALID_PIN',
      error: 'Enter a valid 6-digit Indian PIN code.',
      results: [],
    };
  }
  try {
    const res = await fetch(`/api/location/pincode/${encodeURIComponent(clean)}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      code?: string;
      error?: string;
      results?: IndianPinPlaceResult[];
    };
    if (!res.ok) {
      return {
        ok: false,
        code: payload.code || `HTTP_${res.status}`,
        error:
          res.status === 429
            ? 'Too many PIN lookups right now. Please wait a moment and try again.'
            : payload.error || 'Could not look up PIN code.',
        results: [],
      };
    }
    return {
      ok: true,
      results: Array.isArray(payload.results) ? payload.results : [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, code: 'ABORTED', results: [] };
    }
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Could not reach the PIN code lookup service.',
      results: [],
    };
  }
}
