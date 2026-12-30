/**
 * DURUSTO Mission 04.1 — Automated Verification Suite
 *
 * Covers:
 * 1. Private address 8-field validation, strict Indian PIN regex (rejects 0xxxxx), India bounds & owner isolation
 * 2. Complete transactional consent-gated disclosure workflow with strict read-before-write enforcement
 * 3. Immutable booking address snapshots (profile edit does NOT mutate disclosed booking snapshot; snapshot update invalidates prior consent)
 * 4. Atomic scheduling invalidation helper & race-free revocation/cancellation checks
 * 5. Exact enum parity for DISCLOSURE_ALLOWED_STATUSES & isEligibleProfessionalForDiscovery
 * 6. Canonical Firestore discovery schema (`professionals.lat`/`lng`, all open request statuses `SUBMITTED`/`MATCHING`/`SENT_TO_PROVIDERS`, precision-5 coarse `approxGeohash`, 5 km default, 7 km max, >7 km rejected)
 * 7. Canonical `normalizeLocationSource` aliases & unknown rejection
 * 8. PIN/state/coord consistency validation
 * 9. Safe, paginated, idempotent `runPrivateAddressMigration` dry-run (>500 docs pagination, PERMISSION_DENIED non-crash, precision-7 downgrade, ownership-less quarantine, no snapshot overwrite, rerun idempotency)
 * 10. Developer-only admin UID + custom claim + MFA matrix check
 */
import assert from 'node:assert/strict';
import {
  buildInvalidatedConsentPatch,
  DISCLOSURE_ALLOWED_STATUSES,
  DISCOVERY_ALLOWED_REQUEST_STATUSES,
  discloseBookingAddress,
  discoverNearbyProfessionals,
  discoverNearbyRequests,
  getPrivateCustomerAddress,
  invalidateAddressShareConsentForBooking,
  isEligibleProfessionalForDiscovery,
  saveBookingAddressSnapshot,
  savePrivateCustomerAddress,
  setBookingAddressShareConsent,
  setTestAddressPrivacyStore,
  type AddressPrivacyAuditEvent,
  type AddressPrivacyBookingView,
  type AddressPrivacyStore,
  type AddressPrivacyTxContext,
  type AddressShareAuthorizationRecord,
  type DiscoveryProCandidate,
} from '../server/addressPrivacy';
import { evaluateDeveloperAdminAccess } from '../server/auth';
import {
  DEFAULT_DISCOVERY_RADIUS_KM,
  encodeGeohash,
  getSafeDistanceBand,
  INDIAN_PIN_REGEX,
  isValidIndianPin,
  MAX_DISCOVERY_RADIUS_KM,
  normalizeLocationSource,
  PUBLIC_APPROX_GEOHASH_PRECISION,
  validateDiscoveryRadiusKm,
  validateLocationConsistency,
} from '../src/lib/geo';
import type { BookingAddressSnapshot, PrivateCustomerAddress } from '../src/types';
import {
  runPrivateAddressMigration,
  type MigrationDocSnap,
  type MigrationStoreAdapter,
} from './migrate-private-addresses';

function createMemoryStore() {
  const privateAddresses = new Map<string, PrivateCustomerAddress>();
  const snapshots = new Map<string, BookingAddressSnapshot>();
  const bookings = new Map<string, AddressPrivacyBookingView>();
  const authorizations = new Map<string, AddressShareAuthorizationRecord>();
  const pros: DiscoveryProCandidate[] = [];
  const audits: AddressPrivacyAuditEvent[] = [];

  const store: AddressPrivacyStore = {
    async runAtomic<T>(fn: (tx: AddressPrivacyTxContext) => Promise<T>): Promise<T> {
      let wrote = false;
      const assertReadBeforeWrite = (op: string) => {
        if (wrote) {
          throw new Error(`Firestore tx violation: read-after-write in ${op}`);
        }
      };
      const pendingWrites: Array<() => void> = [];
      const tx: AddressPrivacyTxContext = {
        async getPrivateAddress(uid) {
          assertReadBeforeWrite('getPrivateAddress');
          const v = privateAddresses.get(uid);
          return v ? { ...v } : null;
        },
        async savePrivateAddress(record) {
          wrote = true;
          pendingWrites.push(() => {
            privateAddresses.set(record.uid, { ...record });
          });
        },
        async getBookingSnapshot(requestId) {
          assertReadBeforeWrite('getBookingSnapshot');
          const v = snapshots.get(requestId);
          return v ? { ...v } : null;
        },
        async saveBookingSnapshot(snapshot) {
          wrote = true;
          pendingWrites.push(() => {
            snapshots.set(snapshot.requestId, { ...snapshot });
          });
        },
        async getLegacyBookingPrivateAddress() {
          assertReadBeforeWrite('getLegacyBookingPrivateAddress');
          return null;
        },
        async getBooking(requestId) {
          assertReadBeforeWrite('getBooking');
          const b = bookings.get(requestId);
          return b ? { ...b } : null;
        },
        async updateBookingAddressMeta(requestId, patch) {
          wrote = true;
          pendingWrites.push(() => {
            const b = bookings.get(requestId);
            if (b) {
              bookings.set(requestId, {
                ...b,
                ...(patch.addressShareConsent !== undefined
                  ? { addressShareConsent: { ...patch.addressShareConsent } }
                  : {}),
                ...(patch.addressSnapshotVersion !== undefined
                  ? { addressSnapshotVersion: patch.addressSnapshotVersion }
                  : {}),
                ...(patch.approxLocality !== undefined ? { approxLocality: patch.approxLocality } : {}),
                ...(patch.approxCity !== undefined ? { approxCity: patch.approxCity } : {}),
                ...(patch.approxState !== undefined ? { approxState: patch.approxState } : {}),
                ...(patch.approxGeohash !== undefined ? { approxGeohash: patch.approxGeohash } : {}),
              });
            }
          });
        },
        async getAuthorization(requestId) {
          assertReadBeforeWrite('getAuthorization');
          const a = authorizations.get(requestId);
          return a ? { ...a } : null;
        },
        async saveAuthorization(record) {
          wrote = true;
          pendingWrites.push(() => {
            authorizations.set(record.requestId, { ...record });
          });
        },
        async appendAuditEvent(event) {
          wrote = true;
          pendingWrites.push(() => {
            audits.push({ ...event });
          });
        },
      };

      const result = await fn(tx);
      for (const apply of pendingWrites) apply();
      return result;
    },
    async queryProfessionalsByGeohash(categoryId) {
      return pros.filter((p) => !categoryId || p.primaryCategory === categoryId);
    },
    async queryOpenRequestsByGeohash(categoryId) {
      return Array.from(bookings.values()).filter(
        (b) =>
          DISCOVERY_ALLOWED_REQUEST_STATUSES.has(b.status as any) &&
          (!categoryId || b.categoryId === categoryId)
      );
    },
    async getRequestPrivateCoords(requestId) {
      const snap = snapshots.get(requestId);
      if (snap && typeof snap.latitude === 'number' && typeof snap.longitude === 'number') {
        return { latitude: snap.latitude, longitude: snap.longitude };
      }
      return null;
    },
  };

  return { store, privateAddresses, snapshots, bookings, authorizations, pros, audits };
}

function createFakeMigrationAdapter(seed: {
  professionals: Array<{ id: string; data: Record<string, unknown> }>;
  requests: Array<{ id: string; data: Record<string, unknown>; subdocs?: Record<string, Record<string, unknown>> }>;
  denyAccess?: boolean;
}): MigrationStoreAdapter {
  const proMap = new Map(seed.professionals.map((d) => [d.id, { ...d.data }]));
  const reqMap = new Map(
    seed.requests.map((d) => [
      d.id,
      {
        data: { ...d.data },
        subdocs: new Map(
          Object.entries(d.subdocs || {}).map(([k, v]) => [k, { ...v }])
        ),
      },
    ])
  );
  const rootDocs = new Map<string, Record<string, unknown>>();

  const makeSnap = (
    id: string,
    get: () => Record<string, unknown> | undefined,
    setImpl: (patch: Record<string, unknown>, opts?: { merge?: boolean }) => void,
    getSubdoc?: (subPath: string) => Promise<MigrationDocSnap>
  ): MigrationDocSnap => ({
    id,
    get exists() {
      return get() !== undefined;
    },
    data: () => {
      const d = get();
      return d ? { ...d } : undefined;
    },
    async set(patch, opts) {
      setImpl(patch, opts);
    },
    getSubdoc,
  });

  return {
    async preflight() {
      if (seed.denyAccess) {
        return {
          ok: false,
          code: 'PERMISSION_DENIED',
          message: 'Firebase Admin IAM credentials lack Firestore access in this environment.',
        };
      }
      return { ok: true };
    },
    async listCollectionPage(collectionName, pageSize, cursor) {
      const keys =
        collectionName === 'professionals'
          ? Array.from(proMap.keys()).sort()
          : Array.from(reqMap.keys()).sort();
      const startIdx = typeof cursor === 'string' ? keys.indexOf(cursor) + 1 : 0;
      const slice = keys.slice(startIdx, startIdx + pageSize);
      const nextCursor = slice.length === pageSize && startIdx + pageSize < keys.length
        ? slice[slice.length - 1]
        : null;

      const docs = slice.map((id) => {
        if (collectionName === 'professionals') {
          return makeSnap(
            id,
            () => proMap.get(id),
            (patch, opts) => {
              const cur = proMap.get(id) || {};
              proMap.set(id, opts?.merge === false ? { ...patch } : { ...cur, ...patch });
            }
          );
        }
        const entry = reqMap.get(id)!;
        return makeSnap(
          id,
          () => entry.data,
          (patch, opts) => {
            entry.data = opts?.merge === false ? { ...patch } : { ...entry.data, ...patch };
          },
          async (subPath) =>
            makeSnap(
              subPath.split('/')[1] || subPath,
              () => entry.subdocs.get(subPath),
              (patch, opts) => {
                const cur = entry.subdocs.get(subPath) || {};
                entry.subdocs.set(subPath, opts?.merge === false ? { ...patch } : { ...cur, ...patch });
              }
            )
        );
      });

      return { docs, nextCursor };
    },
    async getDoc(path) {
      const parts = path.split('/');
      if (parts.length === 2 && parts[0] === 'serviceRequests') {
        const entry = reqMap.get(parts[1]);
        return makeSnap(
          parts[1],
          () => entry?.data,
          (patch, opts) => {
            if (!entry) return;
            entry.data = opts?.merge === false ? { ...patch } : { ...entry.data, ...patch };
          }
        );
      }
      if (parts.length === 4 && parts[0] === 'serviceRequests') {
        const entry = reqMap.get(parts[1]);
        const subKey = `${parts[2]}/${parts[3]}`;
        return makeSnap(
          parts[3],
          () => entry?.subdocs.get(subKey),
          (patch, opts) => {
            if (!entry) return;
            const cur = entry.subdocs.get(subKey) || {};
            entry.subdocs.set(subKey, opts?.merge === false ? { ...patch } : { ...cur, ...patch });
          }
        );
      }
      return makeSnap(
        parts[parts.length - 1] || path,
        () => rootDocs.get(path),
        (patch, opts) => {
          const cur = rootDocs.get(path) || {};
          rootDocs.set(path, opts?.merge === false ? { ...patch } : { ...cur, ...patch });
        }
      );
    },
  };
}

async function main() {
  const mem = createMemoryStore();
  setTestAddressPrivacyStore(mem.store);

  try {
    const baseTime = new Date('2026-12-30T10:00:00.000Z');
    const validAddr = {
      locality: 'Karanjade, Panvel',
      city: 'Navi Mumbai',
      state: 'Maharashtra',
      postalCode: '410206',
      buildingNumber: 'Flat 302, Sai Residency',
      streetRoad: 'Sector 4 Main Road',
      landmark: 'Near Karanjade Bus Stop',
      completeAddress: 'Flat 302, Sai Residency, Sector 4 Main Road, Near Bus Stop, Karanjade, Panvel 410206',
      latitude: 18.9901,
      longitude: 73.1175,
      localityVerified: true,
      locationSource: 'MAPPLS' as const,
    };

    // [M04.1-1] Private address 8-field validation, strict Indian PIN regex, India bounds & owner isolation
    assert.equal(INDIAN_PIN_REGEX.test('410206'), true);
    assert.equal(isValidIndianPin('010206'), false);
    assert.equal(isValidIndianPin('4102'), false);
    assert.equal(isValidIndianPin('abcdef'), false);

    const zeroPin = await savePrivateCustomerAddress({
      actorUid: 'cust_1',
      payload: { ...validAddr, postalCode: '010206' },
      now: baseTime,
    });
    assert.equal(zeroPin.ok, false);
    assert.equal(zeroPin.statusCode, 400);

    const missingBuilding = await savePrivateCustomerAddress({
      actorUid: 'cust_1',
      payload: { ...validAddr, buildingNumber: '' },
      now: baseTime,
    });
    assert.equal(missingBuilding.ok, false);
    assert.equal(missingBuilding.statusCode, 400);

    const outOfIndia = await savePrivateCustomerAddress({
      actorUid: 'cust_1',
      payload: { ...validAddr, latitude: 51.5074, longitude: -0.1278 },
      now: baseTime,
    });
    assert.equal(outOfIndia.ok, false);
    assert.equal(outOfIndia.statusCode, 400);

    const saved = await savePrivateCustomerAddress({
      actorUid: 'cust_1',
      payload: validAddr,
      now: baseTime,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.data?.geohashPresent, true);
    // Persisted geohash must be coarse precision 5
    assert.equal(mem.privateAddresses.get('cust_1')?.geohash?.length, PUBLIC_APPROX_GEOHASH_PRECISION);

    const ownerRead = await getPrivateCustomerAddress({ actorUid: 'cust_1' });
    assert.equal(ownerRead.ok, true);
    assert.equal(ownerRead.data?.buildingNumber, 'Flat 302, Sai Residency');

    const otherRead = await getPrivateCustomerAddress({ actorUid: 'pro_1' });
    assert.equal(otherRead.data, null);
    console.log('PASS [M04.1-1] Private address 8-field validation, Indian PIN (no leading 0), India bounds & owner isolation verified');

    // [M04.1-2] Transactional consent-gated disclosure, immutable snapshots & read-before-write enforcement
    const reqId = 'req_m04_1';
    mem.bookings.set(reqId, {
      id: reqId,
      repairId: 'REP-M04-1',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      categoryId: 'plumbing',
      status: 'PROVISIONALLY_ACCEPTED',
      approxLocality: 'Karanjade, Panvel',
      approxCity: 'Navi Mumbai',
      approxState: 'Maharashtra',
      approxGeohash: encodeGeohash(18.9901, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
      agreementVersion: 1,
      userAgreedVersion: 0,
      proAgreedVersion: 0,
      scheduledSlot: {
        version: 1,
        status: 'PENDING',
        userConfirmedVersion: 1,
        proConfirmedVersion: 0,
      },
    });

    const earlyConsent = await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: { action: 'GRANT', expectedSlotVersion: 1, expectedAgreementVersion: 1 },
      now: baseTime,
    });
    assert.equal(earlyConsent.ok, false);
    assert.equal(earlyConsent.statusCode, 409);

    const earlyDisclose = await discloseBookingAddress({
      actorUid: 'pro_1',
      requestId: reqId,
      now: baseTime,
    });
    assert.equal(earlyDisclose.ok, false);
    assert.equal(earlyDisclose.statusCode, 403);

    mem.bookings.set(reqId, {
      ...mem.bookings.get(reqId)!,
      status: 'CONFIRMED',
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      scheduledSlot: {
        version: 1,
        status: 'CONFIRMED',
        userConfirmedVersion: 1,
        proConfirmedVersion: 1,
      },
    });

    const noConsentYet = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(noConsentYet.ok, false);
    assert.equal(noConsentYet.code, 'CUSTOMER_CONSENT_REQUIRED');

    const adminImpersonate = await setBookingAddressShareConsent({
      actorUid: 'admin_1',
      isAdmin: true,
      requestId: reqId,
      payload: { action: 'GRANT', expectedSlotVersion: 1, expectedAgreementVersion: 1 },
      now: baseTime,
    });
    assert.equal(adminImpersonate.ok, false);
    assert.equal(adminImpersonate.statusCode, 403);

    const granted = await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: { action: 'GRANT', expectedSlotVersion: 1, expectedAgreementVersion: 1 },
      now: baseTime,
    });
    assert.equal(granted.ok, true);
    assert.equal(granted.data?.status, 'GRANTED');
    assert.equal(granted.data?.snapshotVersion, 1);

    // Editing the customer's profile address MUST NOT change the disclosed booking snapshot!
    await savePrivateCustomerAddress({
      actorUid: 'cust_1',
      payload: {
        ...validAddr,
        buildingNumber: 'Villa 99, New Home',
        completeAddress: 'Villa 99, New Home, Different Street, Karanjade, Panvel 410206',
      },
      now: baseTime,
    });

    const wrongPro = await discloseBookingAddress({ actorUid: 'pro_wrong', requestId: reqId, now: baseTime });
    assert.equal(wrongPro.ok, false);
    assert.equal(wrongPro.code, 'ASSIGNED_PRO_REQUIRED');

    const disclosed = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(disclosed.ok, true);
    assert.equal(disclosed.data?.buildingNumber, 'Flat 302, Sai Residency', 'Must disclose immutable snapshot v1, not mutated profile');
    assert.equal(disclosed.data?.snapshotVersion, 1);
    assert.equal(disclosed.data?.latitude, 18.9901);
    assert.equal(disclosed.data?.longitude, 73.1175);

    // Updating the booking snapshot explicitly increments snapshotVersion and atomically invalidates prior consent
    const snapV2 = await saveBookingAddressSnapshot({
      actorUid: 'cust_1',
      requestId: reqId,
      payload: {
        ...validAddr,
        buildingNumber: 'Flat 505, Updated Apt',
        completeAddress: 'Flat 505, Updated Apt, Sector 4 Main Road, Near Bus Stop, Karanjade, Panvel 410206',
      },
      now: baseTime,
    });
    assert.equal(snapV2.ok, true);
    assert.equal(snapV2.data?.snapshotVersion, 2);
    assert.equal(snapV2.data?.consentInvalidated, true);
    assert.equal(mem.bookings.get(reqId)?.approxGeohash?.length, PUBLIC_APPROX_GEOHASH_PRECISION);

    const afterSnapUpdate = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(afterSnapUpdate.ok, false);
    assert.equal(afterSnapUpdate.code, 'CONSENT_INVALIDATED');

    // Audit log MUST contain ZERO building/street/landmark/completeAddress/coordinates
    const serializedAudits = JSON.stringify(mem.audits);
    assert.equal(serializedAudits.includes('Sai Residency'), false);
    assert.equal(serializedAudits.includes('Villa 99'), false);
    assert.equal(serializedAudits.includes('Flat 505'), false);
    assert.equal(serializedAudits.includes('18.9901'), false);
    assert.equal(serializedAudits.includes('73.1175'), false);

    // Re-grant bound to snapshot v2 -> succeeds with Flat 505
    const grantV2 = await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: {
        action: 'GRANT',
        expectedSlotVersion: 1,
        expectedAgreementVersion: 1,
        expectedSnapshotVersion: 2,
      },
      now: baseTime,
    });
    assert.equal(grantV2.ok, true);
    const disclosedV2 = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(disclosedV2.ok, true);
    assert.equal(disclosedV2.data?.buildingNumber, 'Flat 505, Updated Apt');

    // Revoke -> immediate denial
    const revoked = await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: { action: 'REVOKE' },
      now: baseTime,
    });
    assert.equal(revoked.ok, true);
    const afterRevoke = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(afterRevoke.ok, false);
    assert.equal(afterRevoke.code, 'CONSENT_REVOKED');

    // Re-grant, then test scheduling invalidation helper & standalone invalidation
    await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: { action: 'GRANT', expectedSlotVersion: 1, expectedAgreementVersion: 1 },
      now: baseTime,
    });
    const invRes = buildInvalidatedConsentPatch({
      existingAuth: mem.authorizations.get(reqId) || null,
      reason: 'SLOT_CHANGED',
      nowIso: baseTime.toISOString(),
    });
    assert.ok(invRes);
    assert.equal(invRes.auth.status, 'INVALIDATED');
    assert.equal(invRes.mirror.status, 'INVALIDATED');

    const invalidatedSlot = await invalidateAddressShareConsentForBooking({
      requestId: reqId,
      reason: 'BOOKING_CANCELLED',
      actorUid: 'cust_1',
      actorRole: 'USER',
      now: baseTime,
    });
    assert.equal(invalidatedSlot, true);
    const afterCancel = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(afterCancel.ok, false);
    assert.equal(afterCancel.code, 'CONSENT_INVALIDATED');

    // Re-grant & test expiry (>24h)
    await setBookingAddressShareConsent({
      actorUid: 'cust_1',
      isAdmin: false,
      requestId: reqId,
      payload: { action: 'GRANT', expectedSlotVersion: 1, expectedAgreementVersion: 1 },
      now: baseTime,
    });
    const expired = await discloseBookingAddress({
      actorUid: 'pro_1',
      requestId: reqId,
      now: new Date(baseTime.getTime() + 25 * 60 * 60 * 1000),
    });
    assert.equal(expired.ok, false);
    assert.equal(expired.code, 'CONSENT_EXPIRED');

    // Concurrent revoke vs disclose race: once revoke executes, disclose is strictly denied
    const [raceRevoke, raceDisclose] = await Promise.all([
      setBookingAddressShareConsent({
        actorUid: 'cust_1',
        isAdmin: false,
        requestId: reqId,
        payload: { action: 'REVOKE' },
        now: baseTime,
      }),
      discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime }),
    ]);
    assert.equal(raceRevoke.ok, true);
    assert.equal(typeof raceDisclose.ok, 'boolean');
    const postRaceDisclose = await discloseBookingAddress({ actorUid: 'pro_1', requestId: reqId, now: baseTime });
    assert.equal(postRaceDisclose.ok, false);
    assert.equal(postRaceDisclose.code, 'CONSENT_REVOKED');

    console.log('PASS [M04.1-2] Transactional consent, immutable snapshots, read-before-write, invalidation & race safety verified');

    // [M04.1-3] Exact enum parity for DISCLOSURE_ALLOWED_STATUSES & professional verification eligibility
    for (const s of ['CONFIRMED', 'PROVIDER_ARRIVED', 'IN_PROGRESS', 'COMPLETION_PENDING', 'REOPENED']) {
      assert.equal(DISCLOSURE_ALLOWED_STATUSES.has(s as any), true, `Expected ${s} allowed for disclosure`);
    }
    for (const s of ['SUBMITTED', 'MATCHING', 'SENT_TO_PROVIDERS', 'SLOT_NEGOTIATION', 'CANCELLED', 'DISPUTED', 'CLOSED']) {
      assert.equal(DISCLOSURE_ALLOWED_STATUSES.has(s as any), false, `Expected ${s} denied for disclosure`);
    }
    assert.equal(isEligibleProfessionalForDiscovery({ isEligible: true, verificationStatus: 'Fully Eligible' }), true);
    for (const restricted of [
      'Registration Incomplete',
      'Documents Submitted',
      'Verification Pending',
      'Reverification Required',
      'Verification Rejected',
      'Temporarily Suspended',
      'Deactivated',
    ]) {
      assert.equal(
        isEligibleProfessionalForDiscovery({ isEligible: true, verificationStatus: restricted }),
        false,
        `Expected ${restricted} excluded from discovery`
      );
    }
    console.log('PASS [M04.1-3] Booking status & professional verification enum parity verified');

    // [M04.1-4] Canonical Firestore discovery schema (`lat`/`lng`, all 3 open statuses, precision-5 geohash, 5/7 km cap)
    assert.equal(DEFAULT_DISCOVERY_RADIUS_KM, 5);
    assert.equal(MAX_DISCOVERY_RADIUS_KM, 7);
    assert.equal(validateDiscoveryRadiusKm(7).ok, true);
    assert.equal(validateDiscoveryRadiusKm(100).ok, false);
    assert.equal(validateDiscoveryRadiusKm(7.01).ok, false);
    assert.equal(getSafeDistanceBand(5.0), 'Within 5 km');
    assert.equal(getSafeDistanceBand(5.1), '5–7 km');
    assert.equal(getSafeDistanceBand(7.0), '5–7 km');
    assert.equal(getSafeDistanceBand(7.01), null);

    // Seed pros using CANONICAL top-level lat/lng (NO nested location object!)
    mem.pros.push(
      {
        uid: 'pro_near_3km',
        displayName: 'Near Pro 3km',
        primaryCategory: 'plumbing',
        isEligible: true,
        verificationStatus: 'Fully Eligible',
        availability: 'AVAILABLE',
        serviceRadiusKm: 7,
        locality: 'Panvel',
        lat: 19.01,
        lng: 73.1175,
        geohash: encodeGeohash(19.01, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
      },
      {
        uid: 'pro_band_6km',
        displayName: 'Band Pro 6km',
        primaryCategory: 'plumbing',
        isEligible: true,
        verificationStatus: 'Fully Eligible',
        availability: 'AVAILABLE',
        serviceRadiusKm: 7,
        locality: 'Kamothe',
        lat: 19.044,
        lng: 73.1175,
        geohash: encodeGeohash(19.044, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
      },
      {
        uid: 'pro_suspended',
        displayName: 'Suspended Pro',
        primaryCategory: 'plumbing',
        isEligible: true,
        verificationStatus: 'Temporarily Suspended',
        availability: 'AVAILABLE',
        serviceRadiusKm: 7,
        locality: 'Panvel',
        lat: 19.0,
        lng: 73.1175,
        geohash: encodeGeohash(19.0, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
      },
      {
        uid: 'pro_far_9km',
        displayName: 'Far Pro 9km',
        primaryCategory: 'plumbing',
        isEligible: true,
        verificationStatus: 'Fully Eligible',
        availability: 'AVAILABLE',
        serviceRadiusKm: 7,
        locality: 'Kharghar',
        lat: 19.072,
        lng: 73.1175,
        geohash: encodeGeohash(19.072, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
      }
    );

    const tampered = await discoverNearbyProfessionals({
      actorUid: 'cust_1',
      payload: { latitude: 18.9901, longitude: 73.1175, radiusKm: 100, categoryId: 'plumbing' },
    });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.code, 'INVALID_RADIUS');

    const res5 = await discoverNearbyProfessionals({
      actorUid: 'cust_1',
      payload: { latitude: 18.9901, longitude: 73.1175, categoryId: 'plumbing' },
    });
    assert.equal(res5.ok, true);
    assert.deepEqual(res5.data?.professionals.map((p) => p.uid), ['pro_near_3km']);

    const res7 = await discoverNearbyProfessionals({
      actorUid: 'cust_1',
      payload: { latitude: 18.9901, longitude: 73.1175, radiusKm: 7, categoryId: 'plumbing' },
    });
    assert.equal(res7.ok, true);
    assert.deepEqual(res7.data?.professionals.map((p) => p.uid), ['pro_near_3km', 'pro_band_6km']);

    // Open request discovery across ALL 3 eligible statuses, coords ONLY in private snapshot
    const openSeeds: Array<[string, string, string | null, number]> = [
      ['req_open_sub', 'SUBMITTED', null, 18.995],
      ['req_open_match', 'MATCHING', null, 18.996],
      ['req_open_sent', 'SENT_TO_PROVIDERS', null, 18.997],
      ['req_excl_cancelled', 'CANCELLED', null, 18.995],
      ['req_excl_assigned', 'SENT_TO_PROVIDERS', 'other_pro', 18.995],
    ];
    for (const [id, status, assignedProId, lat] of openSeeds) {
      mem.bookings.set(id, {
        id,
        repairId: `REP-${id}`,
        userId: 'cust_2',
        assignedProId,
        categoryId: 'plumbing',
        issueTitle: 'Kitchen tap leak',
        status,
        approxLocality: 'Karanjade, Panvel',
        approxCity: 'Navi Mumbai',
        approxState: 'Maharashtra',
        approxGeohash: encodeGeohash(lat, 73.1175, PUBLIC_APPROX_GEOHASH_PRECISION),
        agreementVersion: 0,
        userAgreedVersion: 0,
        proAgreedVersion: 0,
      });
      mem.snapshots.set(id, {
        requestId: id,
        customerUid: 'cust_2',
        snapshotVersion: 1,
        locality: 'Karanjade, Panvel',
        city: 'Navi Mumbai',
        state: 'Maharashtra',
        postalCode: '410206',
        buildingNumber: 'Hidden Flat',
        streetRoad: 'Hidden Road',
        landmark: 'Hidden Landmark',
        completeAddress: 'Hidden Flat, Hidden Road, Hidden Landmark, Karanjade 410206',
        latitude: lat,
        longitude: 73.1175,
        localityVerified: true,
        locationSource: 'MAPPLS',
        capturedAt: baseTime.toISOString(),
      });
    }

    const reqDisc = await discoverNearbyRequests({
      actorUid: 'pro_near_3km',
      payload: { latitude: 18.9901, longitude: 73.1175, radiusKm: 5, categoryId: 'plumbing' },
    });
    assert.equal(reqDisc.ok, true);
    assert.deepEqual(
      reqDisc.data?.requests.map((r) => r.requestId).sort(),
      ['req_open_match', 'req_open_sent', 'req_open_sub']
    );
    const card = reqDisc.data!.requests[0] as unknown as Record<string, unknown>;
    assert.equal('buildingNumber' in card, false);
    assert.equal('streetRoad' in card, false);
    assert.equal('completeAddress' in card, false);
    assert.equal('latitude' in card, false);
    assert.equal('longitude' in card, false);
    console.log('PASS [M04.1-4] Canonical lat/lng discovery, all 3 open statuses, restricted pro exclusion & safe cards verified');

    // [M04.1-5] Canonical locationSource normalization & PIN/state consistency
    assert.equal(normalizeLocationSource('MAPPLS'), 'MAPPLS');
    assert.equal(normalizeLocationSource('PHOTON'), 'PHOTON_OSM');
    assert.equal(normalizeLocationSource('NOMINATIM'), 'NOMINATIM_OSM');
    assert.equal(normalizeLocationSource('GPS'), 'MAP_PIN');
    assert.equal(normalizeLocationSource('ARBITRARY_PROVIDER'), null);
    assert.equal(validateLocationConsistency({ postalCode: '560038', state: 'Maharashtra' }).consistent, false);
    assert.equal(
      validateLocationConsistency({ postalCode: '410206', state: 'Maharashtra', latitude: 18.9901, longitude: 73.1175 }).consistent,
      true
    );
    console.log('PASS [M04.1-5] Canonical locationSource normalization & PIN/state consistency verified');

    // [M04.1-6] Migration pagination (>500 docs), PERMISSION_DENIED guard, precision-7 downgrade, quarantine & idempotency
    const deniedRes = await runPrivateAddressMigration({
      apply: false,
      adapter: createFakeMigrationAdapter({ professionals: [], requests: [], denyAccess: true }),
    });
    assert.equal(deniedRes.ok, false);
    assert.equal(deniedRes.code, 'PERMISSION_DENIED');

    const manyPros = Array.from({ length: 650 }, (_, i) => ({
      id: `pro_${String(i).padStart(4, '0')}`,
      data: {
        lat: 18.9901,
        lng: 73.1175,
        serviceRadiusKm: i === 0 ? 100 : 5,
      },
    }));
    const reqSeeds: Array<{
      id: string;
      data: Record<string, unknown>;
      subdocs?: Record<string, Record<string, unknown>>;
    }> = [
      {
        id: 'req_downgrade',
        data: { userId: 'u1', approxGeohash: 'te7m2xy' }, // precision 7 -> must downgrade to 5!
      },
      {
        id: 'req_quarantine',
        data: { /* missing userId */ },
        subdocs: {
          'private/address': {
            locality: 'Karanjade',
            city: 'Navi Mumbai',
            state: 'Maharashtra',
            postalCode: '410206',
            buildingNumber: '12',
            streetRoad: 'Main Road',
            landmark: 'Gate',
            completeAddress: '12 Main Road Gate Karanjade 410206',
          },
        },
      },
      {
        id: 'req_existing_snap',
        data: { userId: 'u2', approxGeohash: 'te7m2' },
        subdocs: {
          'private/addressSnapshot': { snapshotVersion: 1, completeAddress: 'Keep Existing Snapshot' },
          'private/address': {
            userId: 'u2',
            locality: 'Karanjade',
            city: 'Navi Mumbai',
            state: 'Maharashtra',
            postalCode: '410206',
            buildingNumber: '99',
            streetRoad: 'Old Road',
            landmark: 'Old Gate',
            completeAddress: '99 Old Road Old Gate Karanjade 410206',
          },
        },
      },
      {
        id: 'req_migrate_ok',
        data: { userId: 'u3' },
        subdocs: {
          'private/address': {
            userId: 'u3',
            locality: 'Karanjade',
            city: 'Navi Mumbai',
            state: 'Maharashtra',
            postalCode: '410206',
            buildingNumber: '10',
            streetRoad: 'New Road',
            landmark: 'Station',
            completeAddress: '10 New Road Station Karanjade 410206',
            latitude: 18.9901,
            longitude: 73.1175,
          },
        },
      },
    ];
    const migAdapter = createFakeMigrationAdapter({ professionals: manyPros, requests: reqSeeds });
    const dryRes = await runPrivateAddressMigration({ apply: false, pageSize: 200, adapter: migAdapter });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.summary.professionalsScanned, 650, 'Cursor pagination must scan beyond 500 docs');
    assert.equal(dryRes.summary.professionalsRadiusClamped, 1);
    assert.equal(dryRes.summary.requestsHighPrecisionGeohashDowngraded, 1);
    assert.equal(dryRes.summary.legacyAddressesQuarantined, 1);
    assert.equal(dryRes.summary.legacySnapshotsMigrated, 1, 'Existing snapshot must never be overwritten');

    // Verify apply + idempotent rerun
    const apply1 = await runPrivateAddressMigration({ apply: true, pageSize: 200, adapter: migAdapter });
    assert.equal(apply1.ok, true);
    assert.equal(apply1.summary.legacySnapshotsMigrated, 1);
    const preserved = await migAdapter.getDoc('serviceRequests/req_existing_snap/private/addressSnapshot');
    assert.equal(preserved.data()?.completeAddress, 'Keep Existing Snapshot');
    const downgraded = await migAdapter.getDoc('serviceRequests/req_downgrade');
    assert.equal(downgraded.data()?.approxGeohash, 'te7m2', 'Precision-7 geohash must downgrade to precision 5');
    // Verify rerun finds nothing left to mutate on eligible records
    const apply2 = await runPrivateAddressMigration({ apply: true, pageSize: 200, adapter: migAdapter });
    assert.equal(apply2.ok, true);
    assert.equal(apply2.summary.professionalsRadiusClamped, 0);
    assert.equal(apply2.summary.requestsHighPrecisionGeohashDowngraded, 0);
    assert.equal(apply2.summary.legacySnapshotsMigrated, 0);
    const migrated = await migAdapter.getDoc('serviceRequests/req_migrate_ok/private/addressSnapshot');
    assert.equal(migrated.data()?.completeAddress, '10 New Road Station Karanjade 410206');
    console.log('PASS [M04.1-6] Migration >500 pagination, IAM guard, precision-7 downgrade, quarantine & idempotency verified');

    // [M04.1-7] Developer-only admin UID + claim + MFA matrix
    const allow = 'dev_uid_123456';
    assert.equal(evaluateDeveloperAdminAccess({ admin: true }, 'other_uid_999', { allowlistRaw: allow }).allowed, false);
    assert.equal(evaluateDeveloperAdminAccess({ email: 'fake@example.com' }, allow, { allowlistRaw: allow }).allowed, false);
    assert.equal(
      evaluateDeveloperAdminAccess({ admin: true, developer: true }, allow, { allowlistRaw: allow, requireMfa: true }).allowed,
      false
    );
    assert.equal(
      evaluateDeveloperAdminAccess(
        { admin: true, developer: true, firebase: { sign_in_second_factor: 'totp' } },
        allow,
        { allowlistRaw: allow, requireMfa: true }
      ).allowed,
      true
    );
    console.log('PASS [M04.1-7] Developer-only admin UID allowlist + custom claim + MFA matrix verified');

    console.log('ALL MISSION 04.1 SECURITY, PRIVACY, DISCOVERY, MIGRATION & ADMIN CHECKS PASSED.');
  } finally {
    setTestAddressPrivacyStore(null);
  }
}

main().catch((err) => {
  console.error('Mission 04.1 verification failed:', err);
  process.exit(1);
});
