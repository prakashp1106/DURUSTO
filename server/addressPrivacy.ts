/**
 * DURUSTO Mission 04.1 — Transactionally Safe, Private Address Snapshots,
 * Consent-Gated Disclosure & Canonical 5–7 km Geospatial Discovery Engine.
 *
 * Security invariants:
 * - Customer profile addresses live exclusively in `privateCustomerAddresses/{uid}` (owner-only).
 * - Each booking's consented address is stored as an immutable, versioned snapshot at
 *   `serviceRequests/{id}/private/addressSnapshot` (Admin SDK / owner read only; zero direct pro read).
 *   Editing the customer's profile address NEVER alters historical booking snapshots.
 * - Updating a booking snapshot increments `snapshotVersion` and atomically invalidates prior consent.
 * - Consent grant, revoke, revision, invalidation, and disclosure all execute inside atomic
 *   transactions with strict read-before-write ordering so concurrent cancellation, slot change,
 *   revocation, or snapshot revision cannot create a stale authorization window.
 * - Scheduling mutations invalidate `addressShareAuthorizations/{id}` inside the SAME transaction
 *   via `invalidateAddressShareConsentRecord`.
 * - Nearby discovery queries the canonical Firestore fields (`professionals.lat`/`lng` and
 *   coarse `approxGeohash` precision 5 on `serviceRequests`, verified server-side against private coords).
 * - Public request cards never expose street, building, landmark, complete address, or exact coordinates.
 * - Audit logs never contain raw addresses, house/flat numbers, streets, landmarks, or exact coordinates.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { getAdminFirestore } from './authority';
import { logSecurityEvent } from './security';
import {
  DEFAULT_DISCOVERY_RADIUS_KM,
  encodeGeohash,
  geohashMatchesBounds,
  geohashQueryBounds,
  getSafeDistanceBand,
  haversineAerialKm,
  INDIAN_PIN_REGEX,
  isWithinIndiaBounds,
  MAX_DISCOVERY_RADIUS_KM,
  MIN_DISCOVERY_RADIUS_KM,
  normalizeLocationSource,
  PUBLIC_APPROX_GEOHASH_PRECISION,
  validateDiscoveryRadiusKm,
  validateLocationConsistency,
  type SafeDistanceBand,
} from '../src/lib/geo';
import type {
  AddressShareConsentState,
  BookingAddressSnapshot,
  BookingStatus,
  LocationSourceType,
  PrivateCustomerAddress,
  ProfessionalVerificationStatus,
  SafeNearbyRequestCard,
} from '../src/types';

export const ADDRESS_SHARE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours max per consent grant
const MAX_DISCOVERY_RESULTS = 25;

/**
 * Canonical allowlist of open booking statuses eligible for nearby professional discovery.
 * Excludes drafts, assigned/confirmed bookings, cancellations, disputes, and closed jobs.
 */
export const DISCOVERY_ALLOWED_REQUEST_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'SUBMITTED',
  'MATCHING',
  'SENT_TO_PROVIDERS',
]);

/**
 * Canonical allowlist of post-confirmation booking statuses where an assigned professional
 * WITH valid, unexpired, version-matched customer consent may retrieve the booking address snapshot.
 * Every pre-confirmation, cancelled, disputed, resolved, or closed status fails closed.
 */
export const DISCLOSURE_ALLOWED_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'CONFIRMED',
  'PROVIDER_ARRIVED',
  'START_OTP_VERIFIED',
  'BEFORE_EVIDENCE_PENDING',
  'INSPECTION',
  'ESTIMATE_PENDING',
  'ESTIMATE_APPROVED',
  'IN_PROGRESS',
  'AFTER_EVIDENCE_PENDING',
  'COMPLETION_PENDING',
  'COMPLETED_PROVIDER_REPORTED',
  'REOPENED',
]);

/**
 * Canonical blocklist of professional verification statuses (defense-in-depth alongside
 * the strict allowlist check `isEligible === true && verificationStatus === 'Fully Eligible'`).
 */
export const RESTRICTED_PRO_VERIFICATION_STATUSES: ReadonlySet<ProfessionalVerificationStatus> =
  new Set<ProfessionalVerificationStatus>([
    'Registration Incomplete',
    'Documents Submitted',
    'Verification Pending',
    'Reverification Required',
    'Verification Rejected',
    'Temporarily Suspended',
    'Deactivated',
  ]);

export function isEligibleProfessionalForDiscovery(pro: {
  isEligible?: unknown;
  verificationStatus?: unknown;
}): boolean {
  if (pro.isEligible !== true) return false;
  if (typeof pro.verificationStatus !== 'string') return false;
  if (RESTRICTED_PRO_VERIFICATION_STATUSES.has(pro.verificationStatus as ProfessionalVerificationStatus)) {
    return false;
  }
  return pro.verificationStatus === 'Fully Eligible';
}

export interface AddressPrivacyAuditEvent {
  id: string;
  actorId: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  action:
    | 'PRIVATE_ADDRESS_SAVED'
    | 'ADDRESS_SNAPSHOT_SAVED'
    | 'ADDRESS_SHARE_GRANTED'
    | 'ADDRESS_SHARE_REVOKED'
    | 'ADDRESS_SHARE_INVALIDATED'
    | 'ADDRESS_DISCLOSED'
    | 'ADDRESS_DISCLOSURE_DENIED';
  requestId?: string;
  repairId?: string;
  consentId?: string;
  slotVersion?: number;
  agreementVersion?: number;
  snapshotVersion?: number;
  reason?: string;
  createdAt: string;
}

export interface AddressShareAuthorizationRecord {
  consentId: string;
  requestId: string;
  repairId: string;
  customerUid: string;
  assignedProId: string;
  slotVersion: number;
  agreementVersion: number;
  snapshotVersion: number;
  status: 'GRANTED' | 'REVOKED' | 'INVALIDATED';
  grantedAt: string;
  expiresAt: string;
  revokedAt?: string;
  invalidatedAt?: string;
  invalidatedReason?: string;
  updatedAt: string;
}

export interface AddressPrivacyBookingView {
  id: string;
  repairId: string;
  userId: string;
  assignedProId: string | null;
  categoryId: string;
  subcategory?: string;
  subtypeId?: string;
  issueTitle?: string;
  problemText?: string;
  status: string;
  urgency?: string;
  approxLocality?: string;
  approxCity?: string;
  approxState?: string;
  approxGeohash?: string;
  approxLat?: number;
  approxLng?: number;
  /** Legacy fallback shape only; canonical records store private coords in subcollection snapshots. */
  serviceLocation?: {
    latitude?: number;
    longitude?: number;
    locality?: string;
    city?: string;
    state?: string;
    geohash?: string;
  };
  agreementVersion: number;
  userAgreedVersion: number;
  proAgreedVersion: number;
  addressSnapshotVersion?: number;
  scheduledSlot?: {
    version: number;
    status: string;
    userConfirmedVersion: number;
    proConfirmedVersion: number;
    date?: string;
    startTime?: string;
    endTime?: string;
  };
  createdAt?: string;
  addressShareConsent?: AddressShareConsentState;
}

export interface DiscoveryProCandidate {
  uid: string;
  displayName: string;
  primaryCategory: string;
  categories?: string[];
  isEligible: boolean;
  verificationStatus: string;
  availability: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  serviceRadiusKm: number;
  rating?: number;
  totalReviews?: number;
  visitCharge?: number;
  locality?: string;
  city?: string;
  state?: string;
  /** Canonical persisted fields on `professionals/{uid}` */
  lat?: number;
  lng?: number;
  geohash?: string;
  /** Explicit backward-compatible legacy nested field support */
  location?: {
    latitude?: number;
    longitude?: number;
    locality?: string;
    city?: string;
    state?: string;
    geohash?: string;
  };
}

export interface AddressPrivacyTxContext {
  getPrivateAddress(uid: string): Promise<PrivateCustomerAddress | null>;
  savePrivateAddress(record: PrivateCustomerAddress): Promise<void>;
  getBookingSnapshot(requestId: string): Promise<BookingAddressSnapshot | null>;
  saveBookingSnapshot(snapshot: BookingAddressSnapshot): Promise<void>;
  getLegacyBookingPrivateAddress(requestId: string): Promise<Partial<PrivateCustomerAddress> | null>;
  getBooking(requestId: string): Promise<AddressPrivacyBookingView | null>;
  updateBookingAddressMeta(
    requestId: string,
    patch: {
      addressShareConsent?: AddressShareConsentState;
      addressSnapshotVersion?: number;
      approxLocality?: string;
      approxCity?: string;
      approxState?: string;
      approxGeohash?: string;
    }
  ): Promise<void>;
  getAuthorization(requestId: string): Promise<AddressShareAuthorizationRecord | null>;
  saveAuthorization(record: AddressShareAuthorizationRecord): Promise<void>;
  appendAuditEvent(event: AddressPrivacyAuditEvent): Promise<void>;
}

export interface AddressPrivacyStore {
  runAtomic<T>(fn: (tx: AddressPrivacyTxContext) => Promise<T>): Promise<T>;
  queryProfessionalsByGeohash(
    categoryId: string | undefined,
    bounds: Array<[string, string]>,
    limitPerBound: number
  ): Promise<DiscoveryProCandidate[]>;
  queryOpenRequestsByGeohash(
    categoryId: string | undefined,
    bounds: Array<[string, string]>,
    limitPerBound: number
  ): Promise<AddressPrivacyBookingView[]>;
  getRequestPrivateCoords(requestId: string): Promise<{ latitude: number; longitude: number } | null>;
}

export interface AddressPrivacyResult<T = unknown> {
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  data?: T;
}

export class AddressPrivacyStoreUnavailableError extends Error {
  constructor(message = 'ADDRESS_PRIVACY_STORE_UNAVAILABLE') {
    super(message);
    this.name = 'AddressPrivacyStoreUnavailableError';
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export const LocationSourceSchema = z
  .string()
  .trim()
  .refine((val) => normalizeLocationSource(val) !== null, {
    message: 'Unsupported location source.',
  });

export const PrivateCustomerAddressSchema = z
  .object({
    locality: z.string().trim().min(2, 'Enter your locality or area name.').max(160),
    city: z.string().trim().min(2, 'Enter your city.').max(100),
    state: z.string().trim().min(2, 'Enter your state or UT.').max(100),
    postalCode: z.string().trim().regex(INDIAN_PIN_REGEX, 'Enter a valid 6-digit Indian PIN code (starting with 1-9).'),
    buildingNumber: z.string().trim().min(1, 'Enter your house, flat, or building number.').max(100),
    streetRoad: z.string().trim().min(2, 'Enter your street, lane, or road name.').max(160),
    landmark: z.string().trim().min(2, 'Enter a nearby landmark.').max(160),
    completeAddress: z.string().trim().min(8, 'Enter your complete service address.').max(500),
    latitude: z.number().finite().optional(),
    longitude: z.number().finite().optional(),
    placeId: z.string().trim().max(160).optional(),
    eLoc: z.string().trim().max(64).optional(),
    localityVerified: z.boolean().optional(),
    locationSource: LocationSourceSchema.optional(),
  })
  .strict();

export const SetAddressShareConsentSchema = z
  .object({
    action: z.enum(['GRANT', 'REVOKE']),
    expectedSlotVersion: z.number().int().min(1).max(1000).optional(),
    expectedAgreementVersion: z.number().int().min(1).max(1000).optional(),
    expectedSnapshotVersion: z.number().int().min(1).max(1000).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strict();

export const DiscoveryQuerySchema = z
  .object({
    latitude: z.number().finite(),
    longitude: z.number().finite(),
    radiusKm: z.number().finite().optional(),
    categoryId: z.string().trim().max(80).optional(),
  })
  .strict();

let testStore: AddressPrivacyStore | null = null;

/**
 * Strictly for automated tests — forbidden when NODE_ENV === 'production'.
 */
export function setTestAddressPrivacyStore(store: AddressPrivacyStore | null): void {
  if (process.env.NODE_ENV === 'production' && store !== null) {
    throw new Error('TEST_ADDRESS_PRIVACY_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  testStore = store;
}

function createFirestoreAddressPrivacyStore(): AddressPrivacyStore {
  const db = getAdminFirestore();
  if (!db) {
    throw new AddressPrivacyStoreUnavailableError();
  }

  return {
    async runAtomic<T>(fn: (tx: AddressPrivacyTxContext) => Promise<T>): Promise<T> {
      return db.runTransaction(async (fTx) => {
        const tx: AddressPrivacyTxContext = {
          async getPrivateAddress(uid) {
            const snap = await fTx.get(db.collection('privateCustomerAddresses').doc(uid));
            if (!snap.exists) return null;
            return snap.data() as PrivateCustomerAddress;
          },
          async savePrivateAddress(record) {
            fTx.set(db.collection('privateCustomerAddresses').doc(record.uid), record, { merge: false });
          },
          async getBookingSnapshot(requestId) {
            const snap = await fTx.get(
              db.collection('serviceRequests').doc(requestId).collection('private').doc('addressSnapshot')
            );
            if (!snap.exists) return null;
            return snap.data() as BookingAddressSnapshot;
          },
          async saveBookingSnapshot(snapshot) {
            fTx.set(
              db
                .collection('serviceRequests')
                .doc(snapshot.requestId)
                .collection('private')
                .doc('addressSnapshot'),
              snapshot,
              { merge: false }
            );
          },
          async getLegacyBookingPrivateAddress(requestId) {
            const snap = await fTx.get(
              db.collection('serviceRequests').doc(requestId).collection('private').doc('address')
            );
            if (!snap.exists) return null;
            return snap.data() as Partial<PrivateCustomerAddress>;
          },
          async getBooking(requestId) {
            const snap = await fTx.get(db.collection('serviceRequests').doc(requestId));
            if (!snap.exists) return null;
            return { id: snap.id, ...(snap.data() as Record<string, unknown>) } as AddressPrivacyBookingView;
          },
          async updateBookingAddressMeta(requestId, patch) {
            fTx.set(db.collection('serviceRequests').doc(requestId), patch, { merge: true });
          },
          async getAuthorization(requestId) {
            const snap = await fTx.get(db.collection('addressShareAuthorizations').doc(requestId));
            if (!snap.exists) return null;
            return snap.data() as AddressShareAuthorizationRecord;
          },
          async saveAuthorization(record) {
            fTx.set(db.collection('addressShareAuthorizations').doc(record.requestId), record, { merge: false });
          },
          async appendAuditEvent(event) {
            fTx.set(db.collection('auditLogs').doc(event.id), event);
          },
        };
        return fn(tx);
      });
    },
    async queryProfessionalsByGeohash(categoryId, bounds, limitPerBound) {
      const seen = new Map<string, DiscoveryProCandidate>();
      for (const [startHash, endHash] of bounds) {
        const base = categoryId
          ? db
              .collection('professionals')
              .where('isEligible', '==', true)
              .where('primaryCategory', '==', categoryId)
          : db.collection('professionals').where('isEligible', '==', true);
        const q = base.orderBy('geohash').startAt(startHash).endAt(endHash).limit(limitPerBound);
        const snap = await q.get();
        for (const doc of snap.docs) {
          if (!seen.has(doc.id)) {
            seen.set(doc.id, { uid: doc.id, ...(doc.data() as Record<string, unknown>) } as DiscoveryProCandidate);
          }
        }
      }
      return Array.from(seen.values());
    },
    async queryOpenRequestsByGeohash(categoryId, bounds, limitPerBound) {
      const seen = new Map<string, AddressPrivacyBookingView>();
      const statuses = Array.from(DISCOVERY_ALLOWED_REQUEST_STATUSES);
      for (const status of statuses) {
        for (const [startHash, endHash] of bounds) {
          const base = categoryId
            ? db
                .collection('serviceRequests')
                .where('status', '==', status)
                .where('categoryId', '==', categoryId)
            : db.collection('serviceRequests').where('status', '==', status);
          const q = base.orderBy('approxGeohash').startAt(startHash).endAt(endHash).limit(limitPerBound);
          const snap = await q.get();
          for (const doc of snap.docs) {
            if (!seen.has(doc.id)) {
              seen.set(doc.id, {
                id: doc.id,
                ...(doc.data() as Record<string, unknown>),
              } as AddressPrivacyBookingView);
            }
          }
        }
      }
      return Array.from(seen.values());
    },
    async getRequestPrivateCoords(requestId) {
      const snapDoc = await db
        .collection('serviceRequests')
        .doc(requestId)
        .collection('private')
        .doc('addressSnapshot')
        .get();
      if (snapDoc.exists) {
        const d = snapDoc.data() as Record<string, unknown>;
        if (typeof d.latitude === 'number' && typeof d.longitude === 'number' && isWithinIndiaBounds(d.latitude, d.longitude)) {
          return { latitude: d.latitude, longitude: d.longitude };
        }
      }
      const legacyDoc = await db
        .collection('serviceRequests')
        .doc(requestId)
        .collection('private')
        .doc('address')
        .get();
      if (legacyDoc.exists) {
        const d = legacyDoc.data() as Record<string, unknown>;
        if (typeof d.latitude === 'number' && typeof d.longitude === 'number' && isWithinIndiaBounds(d.latitude, d.longitude)) {
          return { latitude: d.latitude, longitude: d.longitude };
        }
      }
      return null;
    },
  };
}

function getActiveStore(): AddressPrivacyStore {
  if (testStore) return testStore;
  return createFirestoreAddressPrivacyStore();
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function isBookingMutuallyConfirmed(booking: AddressPrivacyBookingView): boolean {
  const slot = booking.scheduledSlot;
  if (!slot || slot.status !== 'CONFIRMED' || slot.version < 1) return false;
  if (slot.userConfirmedVersion !== slot.version || slot.proConfirmedVersion !== slot.version) {
    return false;
  }
  if (booking.agreementVersion < 1) return false;
  if (
    booking.userAgreedVersion !== booking.agreementVersion ||
    booking.proAgreedVersion !== booking.agreementVersion
  ) {
    return false;
  }
  return true;
}

function resolveProCoords(pro: DiscoveryProCandidate): { latitude: number; longitude: number } | null {
  // Canonical persisted shape: top-level `lat` and `lng` on `professionals/{uid}`
  if (typeof pro.lat === 'number' && typeof pro.lng === 'number' && isWithinIndiaBounds(pro.lat, pro.lng)) {
    return { latitude: pro.lat, longitude: pro.lng };
  }
  // Explicit legacy fallback
  if (
    typeof pro.location?.latitude === 'number' &&
    typeof pro.location?.longitude === 'number' &&
    isWithinIndiaBounds(pro.location.latitude, pro.location.longitude)
  ) {
    return { latitude: pro.location.latitude, longitude: pro.location.longitude };
  }
  return null;
}

function validateAndBuildAddressFields(
  payload: unknown
): { ok: true; data: z.infer<typeof PrivateCustomerAddressSchema>; locationSource: LocationSourceType; geohash?: string; hasCoords: boolean } | { ok: false; statusCode: number; code: string; message: string } {
  const parsed = PrivateCustomerAddressSchema.safeParse(payload);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || 'Please complete all required address fields.';
    return { ok: false, statusCode: 400, code: 'INVALID_ADDRESS', message: firstIssue };
  }
  const data = parsed.data;
  const hasLat = typeof data.latitude === 'number';
  const hasLng = typeof data.longitude === 'number';
  if (hasLat !== hasLng) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_LOCATION',
      message: 'Both approximate area latitude and longitude must be provided together.',
    };
  }
  if (hasLat && hasLng && !isWithinIndiaBounds(data.latitude!, data.longitude!)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'OUT_OF_SERVICE_REGION',
      message: 'Selected area must be within supported service regions in India.',
    };
  }
  const consistency = validateLocationConsistency({
    postalCode: data.postalCode,
    state: data.state,
    latitude: data.latitude,
    longitude: data.longitude,
  });
  if (!consistency.consistent) {
    return {
      ok: false,
      statusCode: 400,
      code: 'LOCATION_CONSISTENCY_ERROR',
      message: consistency.warnings[0] || 'Address details do not match. Please review before saving.',
    };
  }
  const normalizedSource = data.locationSource ? normalizeLocationSource(data.locationSource) : null;
  if (data.locationSource && !normalizedSource) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_LOCATION_SOURCE',
      message: 'Unsupported location source.',
    };
  }
  const locationSource: LocationSourceType =
    normalizedSource || (hasLat && hasLng ? 'MAP_PIN' : 'MANUAL');
  const geohash =
    hasLat && hasLng
      ? encodeGeohash(data.latitude!, data.longitude!, PUBLIC_APPROX_GEOHASH_PRECISION)
      : undefined;

  return { ok: true, data, locationSource, geohash, hasCoords: hasLat && hasLng };
}

/**
 * Saves the authenticated customer's private profile address to owner-isolated storage.
 * Never mutates any historical booking address snapshot.
 */
export async function savePrivateCustomerAddress(input: {
  actorUid: string;
  payload: unknown;
  now?: Date;
}): Promise<AddressPrivacyResult<{ saved: true; updatedAt: string; consistencyWarnings: string[]; geohashPresent: boolean }>> {
  if (!input.actorUid || !VALID_ID_RE.test(input.actorUid)) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  const built = validateAndBuildAddressFields(input.payload);
  if (!built.ok) return built;

  const { data, locationSource, geohash, hasCoords } = built;
  const nowIso = (input.now ?? new Date()).toISOString();
  const record: PrivateCustomerAddress = {
    uid: input.actorUid,
    locality: data.locality,
    city: data.city,
    state: data.state,
    postalCode: data.postalCode,
    buildingNumber: data.buildingNumber,
    streetRoad: data.streetRoad,
    landmark: data.landmark,
    completeAddress: data.completeAddress,
    ...(hasCoords ? { latitude: data.latitude, longitude: data.longitude, geohash } : {}),
    ...(data.placeId ? { placeId: data.placeId } : {}),
    ...(data.eLoc ? { eLoc: data.eLoc } : {}),
    localityVerified: Boolean(data.localityVerified && hasCoords),
    locationSource,
    updatedAt: nowIso,
  };

  try {
    const store = getActiveStore();
    await store.runAtomic(async (tx) => {
      await tx.savePrivateAddress(record);
      await tx.appendAuditEvent({
        id: newId('aud_addr'),
        actorId: input.actorUid,
        actorRole: 'USER',
        action: 'PRIVATE_ADDRESS_SAVED',
        createdAt: nowIso,
      });
    });
    return {
      ok: true,
      statusCode: 200,
      code: 'PRIVATE_ADDRESS_SAVED',
      message: 'Your private address has been saved securely.',
      data: {
        saved: true,
        updatedAt: nowIso,
        consistencyWarnings: [],
        geohashPresent: Boolean(geohash),
      },
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADDRESS_STORE_UNAVAILABLE',
      message: 'Private address storage is temporarily unavailable. Please try again shortly.',
    };
  }
}

/**
 * Retrieves the authenticated customer's own private profile address record (owner-only).
 */
export async function getPrivateCustomerAddress(input: {
  actorUid: string;
}): Promise<AddressPrivacyResult<PrivateCustomerAddress | null>> {
  if (!input.actorUid || !VALID_ID_RE.test(input.actorUid)) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  try {
    const store = getActiveStore();
    const record = await store.runAtomic(async (tx) => tx.getPrivateAddress(input.actorUid));
    return {
      ok: true,
      statusCode: 200,
      code: record ? 'OK' : 'NOT_FOUND',
      message: record ? 'Private address loaded.' : 'No private address saved yet.',
      data: record,
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADDRESS_STORE_UNAVAILABLE',
      message: 'Private address storage is temporarily unavailable.',
    };
  }
}

/**
 * Atomically creates or revises an immutable booking-specific private address snapshot.
 * - Strictly owner-only.
 * - Increments `snapshotVersion`.
 * - Immediately invalidates any prior address-share authorization in the SAME transaction,
 *   requiring renewed customer consent for the corrected snapshot.
 * - Updates only coarse public locality fields + precision-5 `approxGeohash` on `serviceRequests`.
 */
export async function saveBookingAddressSnapshot(input: {
  actorUid: string;
  requestId: string;
  payload: unknown;
  now?: Date;
}): Promise<AddressPrivacyResult<{ snapshotVersion: number; consentInvalidated: boolean; capturedAt: string }>> {
  if (!input.actorUid || !VALID_ID_RE.test(input.actorUid)) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  if (!VALID_ID_RE.test(input.requestId)) {
    return { ok: false, statusCode: 400, code: 'INVALID_REQUEST_ID', message: 'Invalid booking identifier.' };
  }
  const built = validateAndBuildAddressFields(input.payload);
  if (!built.ok) return built;

  const { data, locationSource, geohash, hasCoords } = built;
  const nowIso = (input.now ?? new Date()).toISOString();

  try {
    const store = getActiveStore();
    return await store.runAtomic(async (tx) => {
      // ALL reads before ANY writes
      const booking = await tx.getBooking(input.requestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      }
      if (booking.userId !== input.actorUid) {
        return {
          ok: false,
          statusCode: 403,
          code: 'CUSTOMER_OWNER_REQUIRED',
          message: 'Only the customer who created this booking can update its service address.',
        };
      }
      if (booking.status === 'CANCELLED' || booking.status === 'CLOSED') {
        return {
          ok: false,
          statusCode: 409,
          code: 'BOOKING_CLOSED',
          message: 'Service address cannot be changed for a cancelled or closed booking.',
        };
      }

      const [existingSnapshot, existingAuth] = await Promise.all([
        tx.getBookingSnapshot(booking.id),
        tx.getAuthorization(booking.id),
      ]);

      const nextVersion = Math.max(existingSnapshot?.snapshotVersion || 0, booking.addressSnapshotVersion || 0) + 1;
      const snapshot: BookingAddressSnapshot = {
        requestId: booking.id,
        customerUid: booking.userId,
        snapshotVersion: nextVersion,
        locality: data.locality,
        city: data.city,
        state: data.state,
        postalCode: data.postalCode,
        buildingNumber: data.buildingNumber,
        streetRoad: data.streetRoad,
        landmark: data.landmark,
        completeAddress: data.completeAddress,
        ...(hasCoords ? { latitude: data.latitude, longitude: data.longitude } : {}),
        ...(data.placeId ? { placeId: data.placeId } : {}),
        ...(data.eLoc ? { eLoc: data.eLoc } : {}),
        localityVerified: Boolean(data.localityVerified && hasCoords),
        locationSource,
        capturedAt: nowIso,
      };

      // ALL writes after ALL reads
      await tx.saveBookingSnapshot(snapshot);

      let consentInvalidated = false;
      let nextConsentMirror: AddressShareConsentState | undefined;
      if (existingAuth && existingAuth.status === 'GRANTED') {
        consentInvalidated = true;
        const invalidated: AddressShareAuthorizationRecord = {
          ...existingAuth,
          status: 'INVALIDATED',
          invalidatedAt: nowIso,
          invalidatedReason: 'ADDRESS_SNAPSHOT_UPDATED',
          updatedAt: nowIso,
        };
        nextConsentMirror = {
          status: 'INVALIDATED',
          consentId: existingAuth.consentId,
          slotVersion: existingAuth.slotVersion,
          agreementVersion: existingAuth.agreementVersion,
          snapshotVersion: existingAuth.snapshotVersion,
          assignedProId: existingAuth.assignedProId,
          grantedAt: existingAuth.grantedAt,
          expiresAt: existingAuth.expiresAt,
          invalidatedAt: nowIso,
          invalidatedReason: 'ADDRESS_SNAPSHOT_UPDATED',
        };
        await tx.saveAuthorization(invalidated);
      }

      await tx.updateBookingAddressMeta(booking.id, {
        addressSnapshotVersion: nextVersion,
        approxLocality: data.locality,
        approxCity: data.city,
        approxState: data.state,
        ...(geohash ? { approxGeohash: geohash } : {}),
        ...(nextConsentMirror ? { addressShareConsent: nextConsentMirror } : {}),
      });

      await tx.appendAuditEvent({
        id: newId('aud_snap'),
        actorId: input.actorUid,
        actorRole: 'USER',
        action: 'ADDRESS_SNAPSHOT_SAVED',
        requestId: booking.id,
        repairId: booking.repairId,
        snapshotVersion: nextVersion,
        ...(consentInvalidated ? { reason: 'PRIOR_CONSENT_INVALIDATED' } : {}),
        createdAt: nowIso,
      });

      return {
        ok: true,
        statusCode: 200,
        code: 'ADDRESS_SNAPSHOT_SAVED',
        message: consentInvalidated
          ? 'Booking address updated. Previous sharing consent was revoked—please re-confirm to share the new address.'
          : 'Booking address snapshot saved privately.',
        data: { snapshotVersion: nextVersion, consentInvalidated, capturedAt: nowIso },
      };
    });
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADDRESS_STORE_UNAVAILABLE',
      message: 'Booking address storage is temporarily unavailable.',
    };
  }
}

/**
 * Pure transaction-compatible helper used by `server/scheduling.ts` to atomically build
 * an invalidated authorization record INSIDE the booking mutation transaction.
 */
export function buildInvalidatedConsentPatch(params: {
  existingAuth: AddressShareAuthorizationRecord | null;
  reason: 'SLOT_CHANGED' | 'BOOKING_CANCELLED' | 'DISPUTE_OPENED' | 'PRO_REASSIGNED';
  nowIso: string;
}): { auth: AddressShareAuthorizationRecord; mirror: AddressShareConsentState } | null {
  const { existingAuth, reason, nowIso } = params;
  if (!existingAuth || existingAuth.status !== 'GRANTED') return null;
  return {
    auth: {
      ...existingAuth,
      status: 'INVALIDATED',
      invalidatedAt: nowIso,
      invalidatedReason: reason,
      updatedAt: nowIso,
    },
    mirror: {
      status: 'INVALIDATED',
      consentId: existingAuth.consentId,
      slotVersion: existingAuth.slotVersion,
      agreementVersion: existingAuth.agreementVersion,
      snapshotVersion: existingAuth.snapshotVersion,
      assignedProId: existingAuth.assignedProId,
      grantedAt: existingAuth.grantedAt,
      expiresAt: existingAuth.expiresAt,
      invalidatedAt: nowIso,
      invalidatedReason: reason,
    },
  };
}

/**
 * Transactionally safe explicit customer consent grant or revocation.
 * On GRANT:
 * - Reads booking, auth record, existing snapshot, profile address, and legacy address BEFORE writing.
 * - Captures an immutable booking snapshot automatically ONLY if none exists yet.
 * - Binds consent strictly to requestId + customerUid + assignedProId + slotVersion + agreementVersion + snapshotVersion.
 */
export async function setBookingAddressShareConsent(input: {
  actorUid: string;
  isAdmin: boolean;
  requestId: string;
  payload: unknown;
  now?: Date;
}): Promise<AddressPrivacyResult<AddressShareConsentState>> {
  if (!input.actorUid || !VALID_ID_RE.test(input.actorUid)) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  if (!VALID_ID_RE.test(input.requestId)) {
    return { ok: false, statusCode: 400, code: 'INVALID_REQUEST_ID', message: 'Invalid booking identifier.' };
  }
  if (input.isAdmin) {
    return {
      ok: false,
      statusCode: 403,
      code: 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN',
      message: 'Administrators cannot grant or revoke address-sharing consent on behalf of a customer.',
    };
  }
  const parsed = SetAddressShareConsentSchema.safeParse(input.payload);
  if (!parsed.success) {
    return { ok: false, statusCode: 400, code: 'INVALID_CONSENT_REQUEST', message: 'Invalid consent request.' };
  }

  const now = input.now ?? new Date();
  const nowIso = now.toISOString();

  try {
    const store = getActiveStore();
    return await store.runAtomic(async (tx) => {
      // ALL reads before ANY writes
      const booking = await tx.getBooking(input.requestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      }
      if (booking.userId !== input.actorUid) {
        return {
          ok: false,
          statusCode: 403,
          code: 'CUSTOMER_OWNER_REQUIRED',
          message: 'Only the customer who created this booking can manage address-sharing consent.',
        };
      }

      const existingAuth = await tx.getAuthorization(booking.id);

      if (parsed.data.action === 'REVOKE') {
        const consentId = existingAuth?.consentId || newId('asc');
        const authRecord: AddressShareAuthorizationRecord = {
          consentId,
          requestId: booking.id,
          repairId: booking.repairId,
          customerUid: booking.userId,
          assignedProId: booking.assignedProId || existingAuth?.assignedProId || '',
          slotVersion: existingAuth?.slotVersion || booking.scheduledSlot?.version || 0,
          agreementVersion: existingAuth?.agreementVersion || booking.agreementVersion || 0,
          snapshotVersion: existingAuth?.snapshotVersion || booking.addressSnapshotVersion || 0,
          status: 'REVOKED',
          grantedAt: existingAuth?.grantedAt || nowIso,
          expiresAt: existingAuth?.expiresAt || nowIso,
          revokedAt: nowIso,
          updatedAt: nowIso,
        };
        const mirror: AddressShareConsentState = {
          status: 'REVOKED',
          consentId,
          slotVersion: authRecord.slotVersion,
          agreementVersion: authRecord.agreementVersion,
          snapshotVersion: authRecord.snapshotVersion,
          assignedProId: authRecord.assignedProId,
          grantedAt: authRecord.grantedAt,
          expiresAt: authRecord.expiresAt,
          revokedAt: nowIso,
        };
        await tx.saveAuthorization(authRecord);
        await tx.updateBookingAddressMeta(booking.id, { addressShareConsent: mirror });
        await tx.appendAuditEvent({
          id: newId('aud_asc'),
          actorId: input.actorUid,
          actorRole: 'USER',
          action: 'ADDRESS_SHARE_REVOKED',
          requestId: booking.id,
          repairId: booking.repairId,
          consentId,
          slotVersion: authRecord.slotVersion,
          agreementVersion: authRecord.agreementVersion,
          snapshotVersion: authRecord.snapshotVersion,
          reason: parsed.data.reason || 'CUSTOMER_REVOKED',
          createdAt: nowIso,
        });
        return {
          ok: true,
          statusCode: 200,
          code: 'ADDRESS_SHARE_REVOKED',
          message: 'Address sharing has been turned off for this booking.',
          data: mirror,
        };
      }

      // GRANT path — strict verification of confirmed mutual booking state
      if (!booking.assignedProId) {
        return {
          ok: false,
          statusCode: 409,
          code: 'NO_ASSIGNED_PRO',
          message: 'An assigned professional is required before sharing your complete address.',
        };
      }
      if (!DISCLOSURE_ALLOWED_STATUSES.has(booking.status as BookingStatus)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'BOOKING_NOT_CONFIRMED',
          message: 'Complete address can only be shared after the booking is mutually confirmed.',
        };
      }
      if (!isBookingMutuallyConfirmed(booking)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'MUTUAL_AGREEMENT_REQUIRED',
          message: 'Both parties must confirm the appointment slot and service agreement before address sharing.',
        };
      }

      const currentSlotVersion = booking.scheduledSlot!.version;
      const currentAgreementVersion = booking.agreementVersion;
      if (
        parsed.data.expectedSlotVersion !== undefined &&
        parsed.data.expectedSlotVersion !== currentSlotVersion
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'SLOT_VERSION_MISMATCH',
          message: 'The appointment slot has changed. Please refresh and confirm consent for the latest slot.',
        };
      }
      if (
        parsed.data.expectedAgreementVersion !== undefined &&
        parsed.data.expectedAgreementVersion !== currentAgreementVersion
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'AGREEMENT_VERSION_MISMATCH',
          message: 'The service agreement has been updated. Please review before sharing your address.',
        };
      }

      const [existingSnapshot, profileAddr, legacyAddr] = await Promise.all([
        tx.getBookingSnapshot(booking.id),
        tx.getPrivateAddress(booking.userId),
        tx.getLegacyBookingPrivateAddress(booking.id),
      ]);

      let snapshotToSave: BookingAddressSnapshot | null = null;
      let activeSnapshotVersion = existingSnapshot?.snapshotVersion || 0;

      if (!existingSnapshot) {
        const source = profileAddr || legacyAddr;
        const completeText = source?.completeAddress || '';
        if (!source || !completeText) {
          return {
            ok: false,
            statusCode: 409,
            code: 'PRIVATE_ADDRESS_MISSING',
            message: 'Please save your complete service address before granting sharing consent.',
          };
        }
        activeSnapshotVersion = 1;
        snapshotToSave = {
          requestId: booking.id,
          customerUid: booking.userId,
          snapshotVersion: 1,
          locality: source.locality || booking.approxLocality || '',
          city: source.city || booking.approxCity || '',
          state: source.state || booking.approxState || '',
          postalCode: source.postalCode || '',
          buildingNumber: source.buildingNumber || '',
          streetRoad: source.streetRoad || '',
          landmark: source.landmark || '',
          completeAddress: completeText,
          ...(typeof source.latitude === 'number' && typeof source.longitude === 'number'
            ? { latitude: source.latitude, longitude: source.longitude }
            : {}),
          ...(source.eLoc ? { eLoc: source.eLoc } : {}),
          ...(source.placeId ? { placeId: source.placeId } : {}),
          localityVerified: Boolean(source.localityVerified),
          locationSource: normalizeLocationSource(source.locationSource) || 'MANUAL',
          capturedAt: nowIso,
        };
      }

      if (
        parsed.data.expectedSnapshotVersion !== undefined &&
        parsed.data.expectedSnapshotVersion !== activeSnapshotVersion
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'SNAPSHOT_VERSION_MISMATCH',
          message: 'The booking address has changed. Please review the updated address before sharing.',
        };
      }

      const consentId = newId('asc');
      const expiresAt = new Date(now.getTime() + ADDRESS_SHARE_TTL_MS).toISOString();
      const authRecord: AddressShareAuthorizationRecord = {
        consentId,
        requestId: booking.id,
        repairId: booking.repairId,
        customerUid: booking.userId,
        assignedProId: booking.assignedProId,
        slotVersion: currentSlotVersion,
        agreementVersion: currentAgreementVersion,
        snapshotVersion: activeSnapshotVersion,
        status: 'GRANTED',
        grantedAt: nowIso,
        expiresAt,
        updatedAt: nowIso,
      };
      const mirror: AddressShareConsentState = {
        status: 'GRANTED',
        consentId,
        slotVersion: currentSlotVersion,
        agreementVersion: currentAgreementVersion,
        snapshotVersion: activeSnapshotVersion,
        assignedProId: booking.assignedProId,
        grantedAt: nowIso,
        expiresAt,
      };

      // ALL writes after ALL reads
      if (snapshotToSave) {
        await tx.saveBookingSnapshot(snapshotToSave);
      }
      await tx.saveAuthorization(authRecord);
      await tx.updateBookingAddressMeta(booking.id, {
        addressShareConsent: mirror,
        addressSnapshotVersion: activeSnapshotVersion,
      });
      await tx.appendAuditEvent({
        id: newId('aud_asc'),
        actorId: input.actorUid,
        actorRole: 'USER',
        action: 'ADDRESS_SHARE_GRANTED',
        requestId: booking.id,
        repairId: booking.repairId,
        consentId,
        slotVersion: currentSlotVersion,
        agreementVersion: currentAgreementVersion,
        snapshotVersion: activeSnapshotVersion,
        createdAt: nowIso,
      });

      return {
        ok: true,
        statusCode: 200,
        code: 'ADDRESS_SHARE_GRANTED',
        message: 'Complete address sharing enabled for your assigned professional on this booking.',
        data: mirror,
      };
    });
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADDRESS_STORE_UNAVAILABLE',
      message: 'Address consent service is temporarily unavailable.',
    };
  }
}

/**
 * Transactionally invalidates any active address-share authorization.
 * Fails loudly (throws or returns `ok: false`) if the store fails — never silently swallows errors.
 */
export async function invalidateAddressShareConsentForBooking(input: {
  requestId: string;
  reason: 'SLOT_CHANGED' | 'BOOKING_CANCELLED' | 'DISPUTE_OPENED' | 'PRO_REASSIGNED';
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  now?: Date;
}): Promise<boolean> {
  if (!input.requestId || !VALID_ID_RE.test(input.requestId)) return false;
  const nowIso = (input.now ?? new Date()).toISOString();
  const store = getActiveStore();
  return store.runAtomic(async (tx) => {
    const existing = await tx.getAuthorization(input.requestId);
    const patch = buildInvalidatedConsentPatch({ existingAuth: existing, reason: input.reason, nowIso });
    if (!patch) return false;
    await tx.saveAuthorization(patch.auth);
    await tx.updateBookingAddressMeta(input.requestId, { addressShareConsent: patch.mirror });
    await tx.appendAuditEvent({
      id: newId('aud_asc_inv'),
      actorId: input.actorUid,
      actorRole: input.actorRole,
      action: 'ADDRESS_SHARE_INVALIDATED',
      requestId: patch.auth.requestId,
      repairId: patch.auth.repairId,
      consentId: patch.auth.consentId,
      slotVersion: patch.auth.slotVersion,
      agreementVersion: patch.auth.agreementVersion,
      snapshotVersion: patch.auth.snapshotVersion,
      reason: input.reason,
      createdAt: nowIso,
    });
    return true;
  });
}

export interface DisclosedBookingAddress {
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

/**
 * Sole server-authoritative disclosure endpoint for an assigned professional.
 * Runs inside an atomic transaction (read-before-write) so concurrent revocation,
 * cancellation, slot change, or snapshot revision immediately blocks disclosure.
 * Strictly reads the immutable booking address snapshot (never the mutable profile address).
 */
export async function discloseBookingAddress(input: {
  actorUid: string;
  requestId: string;
  now?: Date;
}): Promise<AddressPrivacyResult<DisclosedBookingAddress>> {
  if (!input.actorUid || !VALID_ID_RE.test(input.actorUid)) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  if (!VALID_ID_RE.test(input.requestId)) {
    return { ok: false, statusCode: 400, code: 'INVALID_REQUEST_ID', message: 'Invalid booking identifier.' };
  }
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();

  try {
    const store = getActiveStore();
    return await store.runAtomic(async (tx) => {
      const deny = async (
        statusCode: number,
        code: string,
        message: string,
        booking?: AddressPrivacyBookingView | null
      ): Promise<AddressPrivacyResult<DisclosedBookingAddress>> => {
        await tx.appendAuditEvent({
          id: newId('aud_disc_deny'),
          actorId: input.actorUid,
          actorRole: 'SERVICE_PROFESSIONAL',
          action: 'ADDRESS_DISCLOSURE_DENIED',
          ...(booking ? { requestId: booking.id, repairId: booking.repairId } : { requestId: input.requestId }),
          reason: code,
          createdAt: nowIso,
        });
        return { ok: false, statusCode, code, message };
      };

      // ALL reads before ANY writes
      const booking = await tx.getBooking(input.requestId);
      if (!booking) {
        return deny(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
      }
      if (!booking.assignedProId || booking.assignedProId !== input.actorUid) {
        return deny(
          403,
          'ASSIGNED_PRO_REQUIRED',
          'Only the assigned professional on this booking can request the service address.',
          booking
        );
      }
      if (!DISCLOSURE_ALLOWED_STATUSES.has(booking.status as BookingStatus)) {
        return deny(
          403,
          'BOOKING_STATUS_INELIGIBLE',
          'Complete service address is not available for the current booking status.',
          booking
        );
      }
      if (!isBookingMutuallyConfirmed(booking)) {
        return deny(
          403,
          'MUTUAL_AGREEMENT_REQUIRED',
          'Both parties must confirm the exact same appointment slot and agreement before viewing the address.',
          booking
        );
      }

      const [authRecord, snapshot] = await Promise.all([
        tx.getAuthorization(booking.id),
        tx.getBookingSnapshot(booking.id),
      ]);

      if (!authRecord || authRecord.status !== 'GRANTED') {
        const code =
          authRecord?.status === 'REVOKED'
            ? 'CONSENT_REVOKED'
            : authRecord?.status === 'INVALIDATED'
              ? 'CONSENT_INVALIDATED'
              : 'CUSTOMER_CONSENT_REQUIRED';
        return deny(
          403,
          code,
          'The customer has not authorized sharing their complete address for this booking yet.',
          booking
        );
      }
      if (
        authRecord.customerUid !== booking.userId ||
        authRecord.assignedProId !== input.actorUid ||
        authRecord.requestId !== booking.id
      ) {
        return deny(
          403,
          'AUTHORIZATION_BINDING_MISMATCH',
          'Address-sharing authorization does not match this booking.',
          booking
        );
      }
      if (
        authRecord.slotVersion !== booking.scheduledSlot!.version ||
        authRecord.agreementVersion !== booking.agreementVersion
      ) {
        return deny(
          403,
          'AUTHORIZATION_VERSION_STALE',
          'The booking slot or agreement changed after consent was given. Ask the customer to re-confirm address sharing.',
          booking
        );
      }
      if (authRecord.revokedAt || authRecord.invalidatedAt) {
        return deny(403, 'CONSENT_NO_LONGER_ACTIVE', 'Customer address-sharing permission is no longer active.', booking);
      }
      const expiresMs = Date.parse(authRecord.expiresAt || '');
      if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
        return deny(
          403,
          'CONSENT_EXPIRED',
          'Customer address-sharing permission has expired. Ask the customer to renew it for this visit.',
          booking
        );
      }

      // Strictly require an immutable booking snapshot matching the consented snapshotVersion
      if (!snapshot || !snapshot.completeAddress) {
        return deny(
          409,
          'ADDRESS_SNAPSHOT_MISSING',
          'No consented address snapshot exists for this booking. Ask the customer to review and share their address.',
          booking
        );
      }
      if (
        snapshot.customerUid !== booking.userId ||
        snapshot.requestId !== booking.id ||
        authRecord.snapshotVersion !== snapshot.snapshotVersion
      ) {
        return deny(
          403,
          'SNAPSHOT_VERSION_MISMATCH',
          'The booking address snapshot changed after consent was given. Ask the customer to re-confirm sharing.',
          booking
        );
      }

      // ALL writes after ALL reads
      await tx.appendAuditEvent({
        id: newId('aud_disc_ok'),
        actorId: input.actorUid,
        actorRole: 'SERVICE_PROFESSIONAL',
        action: 'ADDRESS_DISCLOSED',
        requestId: booking.id,
        repairId: booking.repairId,
        consentId: authRecord.consentId,
        slotVersion: authRecord.slotVersion,
        agreementVersion: authRecord.agreementVersion,
        snapshotVersion: snapshot.snapshotVersion,
        createdAt: nowIso,
      });

      logSecurityEvent({
        level: 'INFO',
        code: 'BOOKING_ADDRESS_DISCLOSED',
        meta: {
          requestId: booking.id,
          consentId: authRecord.consentId,
          slotVersion: authRecord.slotVersion,
          snapshotVersion: snapshot.snapshotVersion,
        },
      });

      return {
        ok: true,
        statusCode: 200,
        code: 'ADDRESS_DISCLOSED',
        message: 'Authorized service address retrieved for this confirmed booking.',
        data: {
          requestId: booking.id,
          repairId: booking.repairId,
          consentId: authRecord.consentId,
          slotVersion: authRecord.slotVersion,
          agreementVersion: authRecord.agreementVersion,
          snapshotVersion: snapshot.snapshotVersion,
          buildingNumber: snapshot.buildingNumber,
          streetRoad: snapshot.streetRoad,
          landmark: snapshot.landmark,
          locality: snapshot.locality,
          city: snapshot.city,
          state: snapshot.state,
          postalCode: snapshot.postalCode,
          completeAddress: snapshot.completeAddress,
          ...(typeof snapshot.latitude === 'number' && typeof snapshot.longitude === 'number'
            ? { latitude: snapshot.latitude, longitude: snapshot.longitude }
            : {}),
          disclosedAt: nowIso,
          expiresAt: authRecord.expiresAt,
        },
      };
    });
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADDRESS_STORE_UNAVAILABLE',
      message: 'Address disclosure service is temporarily unavailable.',
    };
  }
}

export interface SafeNearbyProfessionalCard {
  uid: string;
  displayName: string;
  primaryCategory: string;
  availability: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  serviceRadiusKm: number;
  rating: number;
  totalReviews: number;
  visitCharge: number;
  locality: string;
  city: string;
  state: string;
  distanceBand: SafeDistanceBand;
  approxDistanceLabel: string;
}

/**
 * Strict 5–7 km server-authoritative nearby professional discovery.
 * Uses canonical `professionals.lat` & `professionals.lng` (with legacy fallback).
 * Rejects tampered radius > 7 km with HTTP 400.
 */
export async function discoverNearbyProfessionals(input: {
  actorUid: string;
  payload: unknown;
}): Promise<AddressPrivacyResult<{ radiusKm: number; maxRadiusKm: number; professionals: SafeNearbyProfessionalCard[] }>> {
  if (!input.actorUid) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  const parsed = DiscoveryQuerySchema.safeParse(input.payload);
  if (!parsed.success) {
    return { ok: false, statusCode: 400, code: 'INVALID_DISCOVERY_QUERY', message: 'Valid location details are required.' };
  }
  const { latitude, longitude, radiusKm, categoryId } = parsed.data;
  if (!isWithinIndiaBounds(latitude, longitude)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'OUT_OF_SERVICE_REGION',
      message: 'Search location must be within supported service areas in India.',
    };
  }

  const requestedRadius = radiusKm === undefined ? DEFAULT_DISCOVERY_RADIUS_KM : radiusKm;
  const radiusCheck = validateDiscoveryRadiusKm(requestedRadius);
  if (!radiusCheck.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_RADIUS',
      message: `Discovery radius must be between ${MIN_DISCOVERY_RADIUS_KM} km and ${MAX_DISCOVERY_RADIUS_KM} km.`,
    };
  }

  try {
    const store = getActiveStore();
    const bounds = geohashQueryBounds({ latitude, longitude }, radiusCheck.radiusKm);
    const candidates = await store.queryProfessionalsByGeohash(categoryId || undefined, bounds, 40);

    const results: Array<{ card: SafeNearbyProfessionalCard; km: number }> = [];
    for (const pro of candidates) {
      if (!isEligibleProfessionalForDiscovery(pro)) continue;
      const coords = resolveProCoords(pro);
      if (!coords) continue;

      const pGeohash = pro.geohash || pro.location?.geohash;
      if (pGeohash && !geohashMatchesBounds(pGeohash, bounds)) continue;

      const distanceKm = haversineAerialKm({ latitude, longitude }, coords);
      const effectiveProCap = Math.min(
        Math.max(Number(pro.serviceRadiusKm) || DEFAULT_DISCOVERY_RADIUS_KM, MIN_DISCOVERY_RADIUS_KM),
        MAX_DISCOVERY_RADIUS_KM
      );
      if (distanceKm > radiusCheck.radiusKm || distanceKm > effectiveProCap) continue;
      const band = getSafeDistanceBand(distanceKm);
      if (!band) continue;
      results.push({
        km: distanceKm,
        card: {
          uid: pro.uid,
          displayName: pro.displayName,
          primaryCategory: pro.primaryCategory,
          availability: pro.availability,
          serviceRadiusKm: effectiveProCap,
          rating: Number(pro.rating || 0),
          totalReviews: Number(pro.totalReviews || 0),
          visitCharge: Number(pro.visitCharge || 0),
          locality: pro.locality || pro.location?.locality || '',
          city: pro.city || pro.location?.city || '',
          state: pro.state || pro.location?.state || '',
          distanceBand: band,
          approxDistanceLabel: band,
        },
      });
    }

    results.sort((a, b) => a.km - b.km);
    return {
      ok: true,
      statusCode: 200,
      code: 'OK',
      message: 'Nearby professionals loaded.',
      data: {
        radiusKm: radiusCheck.radiusKm,
        maxRadiusKm: MAX_DISCOVERY_RADIUS_KM,
        professionals: results.slice(0, MAX_DISCOVERY_RESULTS).map((r) => r.card),
      },
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'DISCOVERY_STORE_UNAVAILABLE',
      message: 'Nearby discovery is temporarily unavailable.',
    };
  }
}

/**
 * Strict 5–7 km server-authoritative nearby request discovery for professionals.
 * Queries ALL open statuses (`SUBMITTED`, `MATCHING`, `SENT_TO_PROVIDERS`), verifies exact
 * distance server-side from private snapshots (never storing precise coords publicly),
 * and returns privacy-safe cards only.
 */
export async function discoverNearbyRequests(input: {
  actorUid: string;
  payload: unknown;
}): Promise<AddressPrivacyResult<{ radiusKm: number; maxRadiusKm: number; requests: SafeNearbyRequestCard[] }>> {
  if (!input.actorUid) {
    return { ok: false, statusCode: 401, code: 'AUTH_REQUIRED', message: 'Authentication is required.' };
  }
  const parsed = DiscoveryQuerySchema.safeParse(input.payload);
  if (!parsed.success) {
    return { ok: false, statusCode: 400, code: 'INVALID_DISCOVERY_QUERY', message: 'Valid location details are required.' };
  }
  const { latitude, longitude, radiusKm, categoryId } = parsed.data;
  if (!isWithinIndiaBounds(latitude, longitude)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'OUT_OF_SERVICE_REGION',
      message: 'Search location must be within supported service areas in India.',
    };
  }
  const requestedRadius = radiusKm === undefined ? DEFAULT_DISCOVERY_RADIUS_KM : radiusKm;
  const radiusCheck = validateDiscoveryRadiusKm(requestedRadius);
  if (!radiusCheck.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_RADIUS',
      message: `Discovery radius must be between ${MIN_DISCOVERY_RADIUS_KM} km and ${MAX_DISCOVERY_RADIUS_KM} km.`,
    };
  }

  try {
    const store = getActiveStore();
    const bounds = geohashQueryBounds({ latitude, longitude }, radiusCheck.radiusKm);
    const candidates = await store.queryOpenRequestsByGeohash(categoryId || undefined, bounds, 40);

    const results: Array<{ card: SafeNearbyRequestCard; km: number }> = [];
    for (const req of candidates) {
      if (!DISCOVERY_ALLOWED_REQUEST_STATUSES.has(req.status as BookingStatus)) continue;
      if (req.userId === input.actorUid) continue;
      if (req.assignedProId && req.assignedProId !== input.actorUid) continue;

      const rGeohash = req.approxGeohash || req.serviceLocation?.geohash;
      if (rGeohash && !geohashMatchesBounds(rGeohash, bounds)) continue;

      // Read precise coords exclusively from protected private snapshot/address (server-side only!)
      let coords = await store.getRequestPrivateCoords(req.id);
      if (
        !coords &&
        typeof req.serviceLocation?.latitude === 'number' &&
        typeof req.serviceLocation?.longitude === 'number' &&
        isWithinIndiaBounds(req.serviceLocation.latitude, req.serviceLocation.longitude)
      ) {
        coords = { latitude: req.serviceLocation.latitude, longitude: req.serviceLocation.longitude };
      }
      if (!coords) continue;

      const distanceKm = haversineAerialKm({ latitude, longitude }, coords);
      if (distanceKm > radiusCheck.radiusKm) continue;
      const band = getSafeDistanceBand(distanceKm);
      if (!band) continue;

      const approxLocality = req.approxLocality || req.serviceLocation?.locality || '';
      const approxCity = req.approxCity || req.serviceLocation?.city || '';
      const approxState = req.approxState || req.serviceLocation?.state || '';
      results.push({
        km: distanceKm,
        card: {
          requestId: req.id,
          repairId: req.repairId,
          categoryId: req.categoryId,
          subtypeId: req.subtypeId || req.subcategory,
          issueTitle: req.issueTitle || req.problemText?.slice(0, 80) || 'Service request',
          status: req.status,
          urgency: req.urgency,
          approxLocality,
          approxCity,
          approxState,
          displaySubtitle: 'Nearby service request · Within your service area',
          distanceBand: band,
          approxDistanceLabel: band,
          createdAt: req.createdAt || '',
        },
      });
    }

    results.sort((a, b) => a.km - b.km);
    return {
      ok: true,
      statusCode: 200,
      code: 'OK',
      message: 'Nearby service requests loaded.',
      data: {
        radiusKm: radiusCheck.radiusKm,
        maxRadiusKm: MAX_DISCOVERY_RADIUS_KM,
        requests: results.slice(0, MAX_DISCOVERY_RESULTS).map((r) => r.card),
      },
    };
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: 'DISCOVERY_STORE_UNAVAILABLE',
      message: 'Nearby request discovery is temporarily unavailable.',
    };
  }
}
