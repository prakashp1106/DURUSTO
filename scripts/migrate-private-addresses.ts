/**
 * DURUSTO Mission 04.1 — Safe, Paginated, Idempotent Private Address & Coarse Geohash Migration.
 *
 * SAFETY DEFAULTS:
 * - Strictly DRY-RUN unless `--apply` is explicitly passed.
 * - Uses cursor-based pagination (never stops silently after 500 docs).
 * - Handles PERMISSION_DENIED / missing Admin IAM cleanly with structured non-crashing output.
 * - Never prints names, addresses, phones, emails, UIDs, or raw coordinates.
 * - Never overwrites an existing valid `privateCustomerAddresses/{uid}` or booking `addressSnapshot`.
 * - Quarantines/counts any legacy `serviceRequests/{id}/private/address` lacking reliable `userId`.
 * - Writes ONLY coarse precision-5 `approxGeohash` (~4.9 km) to public `serviceRequests`.
 * - Never deletes legacy records.
 */
import { getAdminFirestore } from '../server/authority';
import {
  clampDiscoveryRadiusKm,
  encodeGeohash,
  isValidIndianPin,
  isWithinIndiaBounds,
  MAX_DISCOVERY_RADIUS_KM,
  normalizeLocationSource,
  PUBLIC_APPROX_GEOHASH_PRECISION,
} from '../src/lib/geo';

export interface MigrationSummary {
  mode: 'DRY_RUN' | 'APPLY';
  professionalsScanned: number;
  professionalsEligible: number;
  professionalsSkipped: number;
  professionalsRadiusClamped: number;
  professionalsGeohashUpdated: number;
  requestsScanned: number;
  requestsEligible: number;
  requestsSkipped: number;
  requestsApproxFieldsUpdated: number;
  requestsHighPrecisionGeohashDowngraded: number;
  legacyAddressesFound: number;
  legacySnapshotsMigrated: number;
  legacyAddressesQuarantined: number;
  failed: number;
}

export interface MigrationDocSnap {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  set(patch: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void>;
  getSubdoc?(subPath: string): Promise<MigrationDocSnap>;
}

export interface MigrationStoreAdapter {
  preflight(): Promise<{ ok: true } | { ok: false; code: string; message: string }>;
  listCollectionPage(
    collectionName: 'professionals' | 'serviceRequests',
    pageSize: number,
    cursor: unknown
  ): Promise<{ docs: MigrationDocSnap[]; nextCursor: unknown | null }>;
  getDoc(path: string): Promise<MigrationDocSnap>;
}

function classifyAdminError(err: unknown): { code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('PERMISSION_DENIED') || raw.includes('Missing or insufficient permissions')) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Firebase Admin IAM credentials lack Firestore access in this environment.',
    };
  }
  if (raw.includes('default credentials') || raw.includes('UNAUTHENTICATED')) {
    return {
      code: 'MISSING_ADMIN_CREDENTIALS',
      message: 'Configure Application Default Credentials or target the Firestore Emulator before running.',
    };
  }
  return { code: 'FIRESTORE_ACCESS_FAILED', message: 'Unable to access Firestore for migration.' };
}

function createFirestoreAdapter(): MigrationStoreAdapter | null {
  const db = getAdminFirestore();
  if (!db) return null;

  const wrap = (ref: FirebaseFirestore.DocumentReference, snap?: FirebaseFirestore.DocumentSnapshot): MigrationDocSnap => ({
    id: ref.id,
    exists: snap ? snap.exists : false,
    data: () => (snap?.exists ? (snap.data() as Record<string, unknown>) : undefined),
    async set(patch, opts) {
      await ref.set(patch, opts || { merge: true });
    },
    async getSubdoc(subPath) {
      const subRef = ref.collection(subPath.split('/')[0]).doc(subPath.split('/')[1]);
      const subSnap = await subRef.get();
      return wrap(subRef, subSnap);
    },
  });

  return {
    async preflight() {
      try {
        await db.collection('professionals').limit(1).get();
        return { ok: true };
      } catch (err) {
        return { ok: false, ...classifyAdminError(err) };
      }
    },
    async listCollectionPage(collectionName, pageSize, cursor) {
      let q = db.collection(collectionName).orderBy('__name__').limit(pageSize);
      if (cursor) q = q.startAfter(cursor);
      const snap = await q.get();
      return {
        docs: snap.docs.map((d) => wrap(d.ref, d)),
        nextCursor: snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null,
      };
    },
    async getDoc(path) {
      const ref = db.doc(path);
      const snap = await ref.get();
      return wrap(ref, snap);
    },
  };
}

export async function runPrivateAddressMigration(options?: {
  apply?: boolean;
  pageSize?: number;
  adapter?: MigrationStoreAdapter | null;
}): Promise<{ ok: boolean; code: string; message?: string; summary: MigrationSummary }> {
  const apply = Boolean(options?.apply);
  const pageSize = Math.min(Math.max(options?.pageSize ?? 250, 1), 500);
  const summary: MigrationSummary = {
    mode: apply ? 'APPLY' : 'DRY_RUN',
    professionalsScanned: 0,
    professionalsEligible: 0,
    professionalsSkipped: 0,
    professionalsRadiusClamped: 0,
    professionalsGeohashUpdated: 0,
    requestsScanned: 0,
    requestsEligible: 0,
    requestsSkipped: 0,
    requestsApproxFieldsUpdated: 0,
    requestsHighPrecisionGeohashDowngraded: 0,
    legacyAddressesFound: 0,
    legacySnapshotsMigrated: 0,
    legacyAddressesQuarantined: 0,
    failed: 0,
  };

  const adapter = options?.adapter !== undefined ? options.adapter : createFirestoreAdapter();
  if (!adapter) {
    return {
      ok: false,
      code: 'ADMIN_FIRESTORE_UNAVAILABLE',
      message: 'Configure Firebase Admin credentials (or run against emulator) before executing migration.',
      summary,
    };
  }

  const preflight = await adapter.preflight();
  if (!preflight.ok) {
    return {
      ok: false,
      code: preflight.code,
      message: preflight.message,
      summary,
    };
  }

  // 1. Paginated professionals scan: clamp radius <= 7, backfill precision-5 geohash from canonical lat/lng
  let proCursor: unknown | null = null;
  do {
    const page = await adapter.listCollectionPage('professionals', pageSize, proCursor);
    for (const doc of page.docs) {
      summary.professionalsScanned += 1;
      const data = doc.data() || {};
      const patch: Record<string, unknown> = {};

      const rawRadius = typeof data.serviceRadiusKm === 'number' ? data.serviceRadiusKm : undefined;
      if (rawRadius !== undefined && rawRadius > MAX_DISCOVERY_RADIUS_KM) {
        patch.serviceRadiusKm = clampDiscoveryRadiusKm(rawRadius);
        summary.professionalsRadiusClamped += 1;
      }

      const lat = typeof data.lat === 'number' ? data.lat : undefined;
      const lng = typeof data.lng === 'number' ? data.lng : undefined;
      if (!data.geohash && lat !== undefined && lng !== undefined && isWithinIndiaBounds(lat, lng)) {
        patch.geohash = encodeGeohash(lat, lng, PUBLIC_APPROX_GEOHASH_PRECISION);
        summary.professionalsGeohashUpdated += 1;
      }

      if (Object.keys(patch).length === 0) {
        summary.professionalsSkipped += 1;
        continue;
      }
      summary.professionalsEligible += 1;
      if (apply) {
        try {
          await doc.set(patch, { merge: true });
        } catch {
          summary.failed += 1;
        }
      }
    }
    proCursor = page.nextCursor;
  } while (proCursor);

  // 2. Paginated serviceRequests scan: downgrade >5-char approxGeohash & migrate legacy private/address safely
  let reqCursor: unknown | null = null;
  do {
    const page = await adapter.listCollectionPage('serviceRequests', pageSize, reqCursor);
    for (const doc of page.docs) {
      summary.requestsScanned += 1;
      const data = doc.data() || {};
      const patch: Record<string, unknown> = {};
      let modified = false;

      // Downgrade high-precision public approxGeohash (e.g. precision 7..12 -> precision 5)
      if (
        typeof data.approxGeohash === 'string' &&
        data.approxGeohash.length > PUBLIC_APPROX_GEOHASH_PRECISION
      ) {
        patch.approxGeohash = data.approxGeohash.slice(0, PUBLIC_APPROX_GEOHASH_PRECISION);
        summary.requestsHighPrecisionGeohashDowngraded += 1;
        modified = true;
      }

      const legacySnap = doc.getSubdoc
        ? await doc.getSubdoc('private/address')
        : await adapter.getDoc(`serviceRequests/${doc.id}/private/address`);

      if (legacySnap.exists) {
        summary.legacyAddressesFound += 1;
        const legacy = legacySnap.data() || {};
        const ownerUid = typeof data.userId === 'string' ? data.userId.trim() : '';

        if (!ownerUid) {
          // Never guess ownership — quarantine/report for manual review
          summary.legacyAddressesQuarantined += 1;
        } else {
          // Backfill coarse non-PII fields only if missing
          if (!data.approxLocality && typeof legacy.locality === 'string' && legacy.locality.trim()) {
            patch.approxLocality = legacy.locality.trim().slice(0, 160);
            modified = true;
          }
          if (!data.approxCity && typeof legacy.city === 'string' && legacy.city.trim()) {
            patch.approxCity = legacy.city.trim().slice(0, 100);
            modified = true;
          }
          if (!data.approxState && typeof legacy.state === 'string' && legacy.state.trim()) {
            patch.approxState = legacy.state.trim().slice(0, 100);
            modified = true;
          }
          const lat = typeof legacy.latitude === 'number' ? legacy.latitude : undefined;
          const lng = typeof legacy.longitude === 'number' ? legacy.longitude : undefined;
          if (!data.approxGeohash && lat !== undefined && lng !== undefined && isWithinIndiaBounds(lat, lng)) {
            patch.approxGeohash = encodeGeohash(lat, lng, PUBLIC_APPROX_GEOHASH_PRECISION);
            modified = true;
          }

          // Migrate legacy private/address to immutable booking addressSnapshot ONLY if none exists yet
          const existingSnapDoc = doc.getSubdoc
            ? await doc.getSubdoc('private/addressSnapshot')
            : await adapter.getDoc(`serviceRequests/${doc.id}/private/addressSnapshot`);

          const legacyFullText =
            typeof legacy.fullAddress === 'string' && legacy.fullAddress.trim().length >= 3
              ? legacy.fullAddress.trim()
              : typeof legacy.completeAddress === 'string' && legacy.completeAddress.trim().length >= 3
                ? legacy.completeAddress.trim()
                : '';

          if (!existingSnapDoc.exists && legacyFullText) {
            const rawPin = typeof legacy.postalCode === 'string' ? legacy.postalCode.trim() : '';
            const safePin = isValidIndianPin(rawPin) ? rawPin : '';
            const snapshotPayload: Record<string, unknown> = {
              requestId: doc.id,
              customerUid: ownerUid,
              snapshotVersion: 1,
              locality: typeof legacy.locality === 'string' ? legacy.locality.trim().slice(0, 160) : '',
              city: typeof legacy.city === 'string' ? legacy.city.trim().slice(0, 100) : '',
              state: typeof legacy.state === 'string' ? legacy.state.trim().slice(0, 100) : '',
              postalCode: safePin,
              buildingNumber:
                typeof legacy.buildingNumber === 'string' ? legacy.buildingNumber.trim().slice(0, 100) : '',
              streetRoad:
                typeof legacy.streetRoad === 'string' ? legacy.streetRoad.trim().slice(0, 160) : '',
              landmark: typeof legacy.landmark === 'string' ? legacy.landmark.trim().slice(0, 160) : '',
              completeAddress: legacyFullText.slice(0, 500),
              ...(lat !== undefined && lng !== undefined && isWithinIndiaBounds(lat, lng)
                ? { latitude: lat, longitude: lng }
                : {}),
              ...(typeof legacy.eLoc === 'string' ? { eLoc: legacy.eLoc.slice(0, 64) } : {}),
              ...(typeof legacy.placeId === 'string' ? { placeId: legacy.placeId.slice(0, 160) } : {}),
              localityVerified: false,
              locationSource: normalizeLocationSource(legacy.locationSource) || 'MANUAL',
              capturedAt: new Date().toISOString(),
            };
            summary.legacySnapshotsMigrated += 1;
            modified = true;
            if (apply) {
              try {
                await existingSnapDoc.set(snapshotPayload, { merge: false });
              } catch {
                summary.failed += 1;
              }
            }
          }
        }
      }

      if (!modified) {
        summary.requestsSkipped += 1;
        continue;
      }
      summary.requestsEligible += 1;
      if (Object.keys(patch).length > 0) {
        summary.requestsApproxFieldsUpdated += 1;
        if (apply) {
          try {
            await doc.set(patch, { merge: true });
          } catch {
            summary.failed += 1;
          }
        }
      }
    }
    reqCursor = page.nextCursor;
  } while (reqCursor);

  return {
    ok: summary.failed === 0,
    code: summary.failed === 0 ? 'OK' : 'PARTIAL_FAILURE',
    summary,
  };
}

// Execute CLI only when invoked directly
const isMain = process.argv[1]?.endsWith('migrate-private-addresses.ts') || process.argv[1]?.endsWith('migrate-private-addresses.js');
if (isMain) {
  const apply = process.argv.includes('--apply');
  runPrivateAddressMigration({ apply })
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok && result.code !== 'PERMISSION_DENIED' && result.code !== 'MISSING_ADMIN_CREDENTIALS' && result.code !== 'ADMIN_FIRESTORE_UNAVAILABLE') {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.log(JSON.stringify({ ok: false, ...classifyAdminError(err) }, null, 2));
    });
}
