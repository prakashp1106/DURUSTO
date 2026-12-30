/**
 * Client wrapper for DURUSTO Mission 04 privacy-first address sharing & 5–7 km discovery APIs.
 * Uses `authorizedFetch` so every request carries the verified Firebase ID token and App Check token.
 */
import { authorizedFetch } from './apiClient';
import type {
  AddressShareConsentState,
  LocationSourceType,
  PrivateCustomerAddress,
  SafeNearbyRequestCard,
} from '../types';

export interface PrivateAddressPayload {
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  buildingNumber: string;
  streetRoad: string;
  landmark: string;
  completeAddress: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  eLoc?: string;
  localityVerified?: boolean;
  locationSource?: LocationSourceType;
}

export interface DisclosedAddressData {
  requestId: string;
  repairId: string;
  consentId: string;
  slotVersion: number;
  agreementVersion: number;
  snapshotVersion: number;
  buildingNumber: string;
  streetRoad: string;
  landmark: string;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  completeAddress: string;
  latitude?: number;
  longitude?: number;
  disclosedAt: string;
  expiresAt: string;
}

interface ApiEnvelope<T> {
  ok: boolean;
  code: string;
  message?: string;
  error?: string;
  data?: T;
}

async function callJson<T>(
  path: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; code: string; message: string; data?: T }> {
  try {
    const res = await authorizedFetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    const body = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
    return {
      ok: res.ok && body.ok !== false,
      status: res.status,
      code: body.code || (res.ok ? 'OK' : `HTTP_${res.status}`),
      message: body.message || body.error || (res.ok ? 'Done.' : 'Request could not be completed.'),
      data: body.data,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the server. Please check your connection and try again.',
    };
  }
}

export const addressPrivacyApi = {
  getPrivateAddress: () =>
    callJson<PrivateCustomerAddress | null>('/api/address/private', { method: 'GET' }),

  savePrivateAddress: (payload: PrivateAddressPayload) =>
    callJson<{ saved: true; updatedAt: string; consistencyWarnings: string[]; geohashPresent: boolean }>(
      '/api/address/private',
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  saveBookingAddressSnapshot: (requestId: string, payload: PrivateAddressPayload) =>
    callJson<{ snapshotVersion: number; consentInvalidated: boolean; capturedAt: string }>(
      `/api/address/requests/${encodeURIComponent(requestId)}/snapshot`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  setBookingAddressConsent: (
    requestId: string,
    payload: {
      action: 'GRANT' | 'REVOKE';
      expectedSlotVersion?: number;
      expectedAgreementVersion?: number;
      expectedSnapshotVersion?: number;
      reason?: string;
    }
  ) =>
    callJson<AddressShareConsentState>(
      `/api/address/requests/${encodeURIComponent(requestId)}/consent`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  discloseBookingAddress: (requestId: string) =>
    callJson<DisclosedAddressData>(
      `/api/address/requests/${encodeURIComponent(requestId)}/disclose`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  discoverNearbyRequests: (payload: {
    latitude: number;
    longitude: number;
    radiusKm?: number;
    categoryId?: string;
  }) =>
    callJson<{ radiusKm: number; maxRadiusKm: number; requests: SafeNearbyRequestCard[] }>(
      '/api/discovery/requests',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
};
