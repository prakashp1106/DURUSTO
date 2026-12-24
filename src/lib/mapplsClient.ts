/**
 * Framework-agnostic client for DURUSTO's backend Mappls proxy endpoints (`/api/mappls/*`).
 * Reusable in React Web, React Native, or future mobile clients by configuring `apiBaseUrl`.
 */
import type { GeoCoordinates } from '../types';
import { authorizedFetch } from './apiClient';

export interface MapplsBackendStatus {
  configured: boolean;
  authMode: 'OAUTH2' | 'STATIC_KEY' | 'NOT_CONFIGURED';
  services: {
    autosuggest: boolean;
    geocode: boolean;
    revGeocode: boolean;
    textSearch: boolean;
    nearby: boolean;
    placeDetail: boolean;
    distanceMatrix: boolean;
    distanceMatrixEta: boolean;
    routeAdv: boolean;
    routeEta: boolean;
    aerialDistance: boolean;
    poiAlongRoute: boolean;
    styles: boolean;
  };
  note: string;
}

export interface MapplsPlaceSuggestion {
  placeName: string;
  placeAddress: string;
  locality?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  eLoc?: string;
  placeId?: string;
  latitude?: number;
  longitude?: number;
  type?: string;
  distanceMeters?: number;
}

export interface MapplsReverseGeocodeResult {
  formattedAddress: string;
  locality: string;
  city?: string;
  state?: string;
  postalCode?: string;
  eLoc?: string;
  latitude: number;
  longitude: number;
  source: 'MAPPLS' | 'COORDINATES_ONLY';
}

export interface MapplsDistanceEntry {
  distanceMeters: number | null;
  durationSeconds: number | null;
  mode: 'DRIVING_NON_TRAFFIC' | 'DRIVING_TRAFFIC_ETA';
}

export interface MapplsRouteResult {
  distanceMeters: number;
  durationSeconds: number;
  mode: 'ROUTE_ADV_NON_TRAFFIC' | 'ROUTE_ETA_TRAFFIC';
  geometryEncoded?: string;
  geometryPrecision: number;
  coordinates: Array<[number, number]>; // [lat, lng]
  source: 'MAPPLS';
}

export interface MapplsAerialResult {
  distanceKm: number;
  distanceMeters: number;
  source: 'MAPPLS_AERIAL_API' | 'HAVERSINE_FALLBACK';
  note: string;
}

export interface MapplsStyleItem {
  id: string;
  name: string;
  description?: string;
  previewUrl?: string;
}

export interface MapplsApiResponse<T> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
  status: number;
}

export class DurustoMapplsClient {
  private baseUrl: string;

  constructor(apiBaseUrl = '') {
    this.baseUrl = apiBaseUrl.replace(/\/+$/, '');
  }

  private async requestJson<T>(path: string, init?: RequestInit, publicEndpoint = false): Promise<MapplsApiResponse<T>> {
    try {
      const doFetch = publicEndpoint ? fetch : authorizedFetch;
      const res = await doFetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers || {}),
        },
      });
      let body: Record<string, unknown> = {};
      try {
        body = (await res.json()) as Record<string, unknown>;
      } catch {
        // non-JSON response
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          code: typeof body.code === 'string' ? body.code : 'REQUEST_FAILED',
          error: typeof body.error === 'string' ? body.error : 'Mappls location service is unavailable right now.',
        };
      }
      return { ok: true, status: res.status, data: body as unknown as T };
    } catch {
      return {
        ok: false,
        status: 0,
        code: 'NETWORK_ERROR',
        error: 'Unable to reach location service. Check your connection or enter address manually.',
      };
    }
  }

  getStatus() {
    return this.requestJson<MapplsBackendStatus>('/api/mappls/status', undefined, true);
  }

  autosuggest(query: string, location?: GeoCoordinates | null) {
    const params = new URLSearchParams({ query });
    if (location) {
      params.set('lat', String(location.latitude));
      params.set('lng', String(location.longitude));
    }
    return this.requestJson<{ source: string; results: MapplsPlaceSuggestion[] }>(
      `/api/mappls/autosuggest?${params.toString()}`
    );
  }

  geocode(address: string) {
    const params = new URLSearchParams({ address });
    return this.requestJson<{ source: string; results: MapplsPlaceSuggestion[] }>(
      `/api/mappls/geocode?${params.toString()}`
    );
  }

  reverseGeocode(latitude: number, longitude: number) {
    const params = new URLSearchParams({ lat: String(latitude), lng: String(longitude) });
    return this.requestJson<MapplsReverseGeocodeResult>(`/api/mappls/rev-geocode?${params.toString()}`);
  }

  textSearch(query: string, location?: GeoCoordinates | null) {
    const params = new URLSearchParams({ query });
    if (location) {
      params.set('lat', String(location.latitude));
      params.set('lng', String(location.longitude));
    }
    return this.requestJson<{ source: string; results: MapplsPlaceSuggestion[] }>(
      `/api/mappls/textsearch?${params.toString()}`
    );
  }

  nearby(keywords: string, location: GeoCoordinates, radiusMeters = 5000) {
    const params = new URLSearchParams({
      keywords,
      lat: String(location.latitude),
      lng: String(location.longitude),
      radius: String(radiusMeters),
    });
    return this.requestJson<{ source: string; results: MapplsPlaceSuggestion[] }>(
      `/api/mappls/nearby?${params.toString()}`
    );
  }

  getPlaceDetail(eLoc: string) {
    const params = new URLSearchParams({ eLoc });
    return this.requestJson<{ source: string; place: MapplsPlaceSuggestion }>(
      `/api/mappls/place-detail?${params.toString()}`
    );
  }

  getDistanceMatrix(
    origin: GeoCoordinates,
    destinations: GeoCoordinates[],
    trafficEta = true
  ) {
    return this.requestJson<{ source: string; entries: MapplsDistanceEntry[] }>('/api/mappls/distance-matrix', {
      method: 'POST',
      body: JSON.stringify({ origin, destinations, trafficEta }),
    });
  }

  getRoute(origin: GeoCoordinates, destination: GeoCoordinates, trafficEta = true) {
    return this.requestJson<MapplsRouteResult>('/api/mappls/route', {
      method: 'POST',
      body: JSON.stringify({ origin, destination, trafficEta }),
    });
  }

  getAerialDistance(origin: GeoCoordinates, destination: GeoCoordinates) {
    return this.requestJson<MapplsAerialResult>('/api/mappls/aerial-distance', {
      method: 'POST',
      body: JSON.stringify({ origin, destination }),
    });
  }

  poiAlongRoute(encodedPath: string, category: string, bufferMeters = 500) {
    return this.requestJson<{ source: string; results: MapplsPlaceSuggestion[] }>('/api/mappls/poi-along-route', {
      method: 'POST',
      body: JSON.stringify({ path: encodedPath, category, buffer: bufferMeters }),
    });
  }

  getStyles() {
    return this.requestJson<{ source: string; styles: MapplsStyleItem[] }>('/api/mappls/styles');
  }
}

export const mapplsApi = new DurustoMapplsClient('');
