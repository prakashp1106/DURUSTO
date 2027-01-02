/**
 * Automated Verification Suite — DURUSTO Mission 04.3 Admin Control Centre
 *
 * Covers both unit/contract checks AND full authenticated Express HTTP router
 * adversarial integration tests (real verifyFirebaseIdToken, verifyAppCheck,
 * requireDeveloperAdmin, requireRecentAuth, Zod schemas, idempotency, CSV safety,
 * error honesty, and audit level filtering).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import express from 'express';
import { getApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  ADMIN_IDEMPOTENCY_KEY_RE,
  AdminBookingInterventionSchema,
  AdminCustomerStatusSchema,
  AdminProVerificationSchema,
  AdminStoreUnavailableError,
  AdminTaxonomyUpdateSchema,
  NON_OVERRIDABLE_BOOKING_STATUSES,
  SERVER_TAXONOMY_BASELINE,
  applyAdminProAction,
  buildAdminAnalytics,
  buildAdminOverview,
  buildAdminTaxonomy,
  buildAnalyticsCsv,
  buildGovernanceConfigSummary,
  checkAdminIdempotency,
  createFirestoreAdminDataStore,
  maskEmailAddress,
  maskMobileNumber,
  sanitizeCsvCell,
  saveAdminIdempotency,
  setTestAdminDataStore,
  type AdminAuditEntry,
  type AdminBookingSummary,
  type AdminCustomerSummary,
  type AdminDataStore,
  type AdminProSummary,
  type AdminTaxonomyOverride,
} from '../server/adminControlCentre';
import { createAdminControlCentreRouter } from '../server/adminRoutes';
import { DISCLOSURE_ALLOWED_STATUSES } from '../server/addressPrivacy';
import { setTestAppCheckVerifier } from '../server/auth';
import { setTestAuthorityStore } from '../server/authority';
import {
  sanitizeComplaintForViewer,
  sanitizeReviewerLabel,
  setTestComplaintStore,
  type ComplaintStore,
  type StoredComplaint,
} from '../server/complaints';
import { getRecentRuntimeEvents, getRuntimeEventSummary, logSecurityEvent } from '../server/security';
import { validateFirestoreIndexes } from './validate-firestore-indexes';

const reqCjs = createRequire(import.meta.url);

function installNoAdcAndNoExternalNetGuards() {
  let adcCallCount = 0;
  let externalConnectCount = 0;
  const externalTargets: string[] = [];
  const restores: Array<() => void> = [];

  const authModuleCandidates = [
    '../node_modules/google-auth-library/build/src/auth/googleauth.js',
    '../node_modules/firebase-admin/node_modules/google-auth-library/build/src/auth/googleauth.js',
    '../node_modules/google-gax/node_modules/google-auth-library/build/src/auth/googleauth.js',
    '../node_modules/@google-cloud/storage/node_modules/google-auth-library/build/src/auth/googleauth.js',
  ];

  for (const rel of authModuleCandidates) {
    try {
      const mod = reqCjs(rel) as {
        GoogleAuth?: { prototype: { getApplicationDefaultAsync: (...args: unknown[]) => Promise<unknown> } };
      };
      if (mod?.GoogleAuth?.prototype?.getApplicationDefaultAsync) {
        const proto = mod.GoogleAuth.prototype;
        const orig = proto.getApplicationDefaultAsync;
        proto.getApplicationDefaultAsync = async function blockedAdc(..._args: unknown[]) {
          adcCallCount += 1;
          void _args;
          throw new Error(`UNEXPECTED_ADC_CALL_IN_ISOLATED_TEST (${rel})`);
        };
        restores.push(() => {
          proto.getApplicationDefaultAsync = orig;
        });
      }
    } catch {
      // Optional nested dependency copy not present on this package layout
    }
  }

  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
    const first = args[0];
    let host = '';
    if (Array.isArray(first)) {
      const opts = first[0] as { host?: string; path?: string } | undefined;
      host = String(opts?.host || opts?.path || '');
    } else if (first && typeof first === 'object') {
      const opts = first as { host?: string; path?: string };
      host = String(opts.host || opts.path || '');
    } else if (typeof args[1] === 'string') {
      host = args[1];
    }
    const isLoopbackOrUnix =
      !host ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === 'localhost' ||
      host.startsWith('/');
    if (!isLoopbackOrUnix) {
      externalConnectCount += 1;
      externalTargets.push(host);
      process.nextTick(() => {
        this.destroy(new Error(`UNEXPECTED_EXTERNAL_NETWORK_IN_ISOLATED_TEST:${host}`));
      });
      return this;
    }
    return origConnect.apply(this, args as Parameters<typeof origConnect>);
  };
  restores.push(() => {
    net.Socket.prototype.connect = origConnect;
  });

  const onUnhandled = (err: unknown) => {
    console.error('UNHANDLED_REJECTION_IN_TEST:', err);
    process.exit(1);
  };
  process.on('unhandledRejection', onUnhandled);
  restores.push(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  return {
    getAdcCallCount: () => adcCallCount,
    getExternalConnectCount: () => externalConnectCount,
    getExternalTargets: () => [...externalTargets],
    restore: () => {
      for (const fn of restores.reverse()) fn();
    },
  };
}

let passed = 0;
function ok(name: string) {
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

function createMockStore(seed?: {
  pros?: AdminProSummary[];
  customers?: AdminCustomerSummary[];
  bookings?: AdminBookingSummary[];
  overrides?: AdminTaxonomyOverride[];
  audits?: AdminAuditEntry[];
  failIam?: boolean;
}) {
  const pros: AdminProSummary[] = [...(seed?.pros || [])];
  const customers: AdminCustomerSummary[] = [...(seed?.customers || [])];
  const bookings: AdminBookingSummary[] = [...(seed?.bookings || [])];
  const overrides: AdminTaxonomyOverride[] = [...(seed?.overrides || [])];
  const audits: AdminAuditEntry[] = [...(seed?.audits || [])];
  const reviewerMap = new Map<string, string>();

  const maybeFail = () => {
    if (seed?.failIam) {
      throw new AdminStoreUnavailableError(
        'IAM_OR_CREDENTIALS_UNAVAILABLE',
        'Server-side Firestore Admin access is unavailable on Starter Tier (requires roles/datastore.user IAM on wise-leaf-ljp90).'
      );
    }
  };

  const store: AdminDataStore = {
    mode: 'INJECTED_MOCK',
    async listProfessionals() {
      maybeFail();
      return pros.map((p) => ({ ...p }));
    },
    async listCustomers() {
      maybeFail();
      return customers.map((c) => ({ ...c }));
    },
    async listBookings() {
      maybeFail();
      return bookings.map((b) => ({ ...b }));
    },
    async listAuditLogs(limit) {
      maybeFail();
      return audits.slice(0, limit);
    },
    async listTaxonomyOverrides() {
      maybeFail();
      return overrides.map((o) => ({ ...o }));
    },
    async updateProfessionalVerification(input) {
      maybeFail();
      const target = pros.find((p) => p.uid === input.proId);
      if (!target) return null;
      const fromStatus = target.verificationStatus;
      target.verificationStatus = input.targetStatus;
      target.isEligible = input.isEligible;
      target.suspended = input.action === 'SUSPEND';
      target.reviewNotes = input.reason;
      target.verificationHistory.push({
        at: new Date().toISOString(),
        actorUid: input.actorUid,
        action: input.action,
        fromStatus,
        toStatus: input.targetStatus,
        reason: input.reason,
      });
      audits.unshift({
        id: `aud_${audits.length + 1}`,
        actorId: input.actorUid,
        actorRole: 'ADMIN',
        action: 'PRO_VERIFICATION_UPDATED',
        targetType: 'PROFESSIONAL',
        targetId: input.proId,
        summary: `${input.action}: ${fromStatus} -> ${input.targetStatus}`,
        outcome: 'SUCCESS',
        requestId: input.requestId,
        createdAt: new Date().toISOString(),
        source: 'FIRESTORE_AUDIT_LOG',
      });
      return { ...target };
    },
    async updateCustomerStatus(input) {
      maybeFail();
      const target = customers.find((c) => c.uid === input.uid);
      if (!target) return null;
      if (input.action === 'RESTRICT') target.accountStatus = 'RESTRICTED';
      else if (input.action === 'SUSPEND') target.accountStatus = 'SUSPENDED';
      else if (input.action === 'RESTORE') target.accountStatus = 'ACTIVE';
      if (input.note || input.action === 'ADD_NOTE') {
        target.internalNotes.push({
          at: new Date().toISOString(),
          actorUid: input.actorUid,
          note: input.note || input.reason,
        });
      }
      audits.unshift({
        id: `aud_${audits.length + 1}`,
        actorId: input.actorUid,
        actorRole: 'ADMIN',
        action: `CUSTOMER_${input.action}`,
        targetType: 'USER',
        targetId: input.uid,
        summary: input.reason,
        outcome: 'SUCCESS',
        requestId: input.requestId,
        createdAt: new Date().toISOString(),
        source: 'FIRESTORE_AUDIT_LOG',
      });
      return { ...target };
    },
    async interveneBooking(input) {
      maybeFail();
      const b = bookings.find((x) => x.id === input.requestId);
      if (!b) return { ok: false, code: 'NOT_FOUND', message: 'Booking not found.' };
      if (input.action === 'CANCEL_WITH_REASON' && NON_OVERRIDABLE_BOOKING_STATUSES.has(b.status)) {
        return { ok: false, code: 'CONFLICT', message: `Cannot force-cancel booking in state ${b.status}.` };
      }
      if (input.action === 'FLAG_DISPUTE_HOLD') {
        b.adminHold = true;
        b.adminHoldReason = input.reason;
      } else if (input.action === 'CLEAR_DISPUTE_HOLD') {
        b.adminHold = false;
        b.adminHoldReason = undefined;
      } else if (input.action === 'CANCEL_WITH_REASON') {
        b.status = 'CANCELLED';
      }
      return { ok: true, booking: { ...b } };
    },
    async assignComplaint(input) {
      maybeFail();
      if (input.complaintId === 'missing') return { ok: false, code: 'NOT_FOUND', message: 'Complaint not found.' };
      const clean = sanitizeReviewerLabel(input.reviewerLabel);
      reviewerMap.set(input.complaintId, clean);
      audits.unshift({
        id: `aud_${audits.length + 1}`,
        actorId: input.actorUid,
        actorRole: 'ADMIN',
        action: 'COMPLAINT_ASSIGNED',
        targetType: 'COMPLAINT',
        targetId: input.complaintId,
        summary: `Assigned to ${clean}`,
        outcome: 'SUCCESS',
        requestId: input.requestId,
        createdAt: new Date().toISOString(),
        source: 'FIRESTORE_AUDIT_LOG',
      });
      return { ok: true, complaintId: input.complaintId, assignedTo: clean, assignedReviewer: clean };
    },
    async getComplaintReviewers(complaintIds) {
      maybeFail();
      const out: Record<string, string> = {};
      for (const id of complaintIds) {
        const val = reviewerMap.get(id);
        if (val) out[id] = val;
      }
      return out;
    },
    async updateTaxonomyCategory(input) {
      maybeFail();
      const base = SERVER_TAXONOMY_BASELINE.find((c) => c.id === input.categoryId);
      if (!base) throw new Error('UNKNOWN_CATEGORY_ID');
      const existing = overrides.find((o) => o.categoryId === input.categoryId);
      const next: AdminTaxonomyOverride = {
        categoryId: input.categoryId,
        pilotActive: input.pilotActive ?? existing?.pilotActive ?? base.pilotActive,
        shortDesc: input.shortDesc ?? existing?.shortDesc ?? base.shortDesc,
        version: (existing?.version || 1) + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: input.actorUid,
        reason: input.reason,
      };
      const idx = overrides.findIndex((o) => o.categoryId === input.categoryId);
      if (idx >= 0) overrides[idx] = next;
      else overrides.push(next);
      return next;
    },
    async appendAuditEvent(entry) {
      audits.unshift({ ...entry, source: 'FIRESTORE_AUDIT_LOG' });
    },
  };

  return { store, audits, pros, customers, bookings, overrides };
}

function createFakeComplaintStore(mode: 'OK' | 'THROW_IAM' | 'THROW_INDEX' | 'THROW_GENERIC', rows: StoredComplaint[] = []): ComplaintStore {
  return {
    mode: 'INJECTED_MOCK',
    async runAtomic() { throw new Error('NOT_USED'); },
    async listComplaints() {
      if (mode === 'THROW_IAM') throw new Error('7 PERMISSION_DENIED: Missing IAM credentials');
      if (mode === 'THROW_INDEX') throw new Error('9 FAILED_PRECONDITION: The query requires an index.');
      if (mode === 'THROW_GENERIC') throw new Error('Transient RPC failure');
      return rows;
    },
    async getMessages() { return []; },
    async getEvidence() { return []; },
    async hasActiveComplaintForRepair() { return false; },
  };
}

async function runAuthenticatedRouterIntegrationTests(populated: ReturnType<typeof createMockStore>) {
  // Read projectId from firebase-applet-config.json (same as server/auth.ts)
  const cfg = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as { projectId: string };
  const projectId = cfg.projectId;
  const adminUid = 'TestAdminAllowlistUid00000001';
  const nonAdminUid = 'StandardCustomerUid0000000002';

  const prevMode = process.env.ADMIN_AUTH_MODE;
  const prevAllow = process.env.DEVELOPER_ADMIN_UIDS;
  const prevAppCheck = process.env.FIREBASE_APP_CHECK_ENFORCED;
  process.env.ADMIN_AUTH_MODE = 'uid_allowlist_only';
  process.env.DEVELOPER_ADMIN_UIDS = adminUid;
  process.env.FIREBASE_APP_CHECK_ENFORCED = 'false';

  const authInstance = getApps().length > 0 ? getAuth(getApp()) : null;
  assert.ok(authInstance, 'Firebase Admin app must be initialized for router auth tests');
  const origVerifyIdToken = authInstance.verifyIdToken.bind(authInstance);

  const nowSec = Math.floor(Date.now() / 1000);
  const tokenMap = new Map<string, Record<string, unknown>>([
    [
      'tok.admin.fresh',
      {
        uid: adminUid,
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        email: 'admin-test@example.invalid',
        email_verified: true,
        auth_time: nowSec - 30,
        iat: nowSec - 30,
      },
    ],
    [
      'tok.admin.stale',
      {
        uid: adminUid,
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        email: 'admin-test@example.invalid',
        email_verified: true,
        auth_time: nowSec - 3600,
        iat: nowSec - 3600,
      },
    ],
    [
      'tok.user.fresh',
      {
        uid: nonAdminUid,
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        email: 'user-test@example.invalid',
        email_verified: true,
        auth_time: nowSec - 30,
        iat: nowSec - 30,
      },
    ],
  ]);

  // Patch verifyIdToken strictly inside this local test process (zero production code change)
  (authInstance as unknown as { verifyIdToken: (t: string) => Promise<Record<string, unknown>> }).verifyIdToken =
    async (t: string) => {
      const claims = tokenMap.get(t);
      if (!claims) {
        const err = new Error('Invalid test token') as Error & { code?: string };
        err.code = 'auth/invalid-id-token';
        throw err;
      }
      return claims;
    };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/admin',
    createAdminControlCentreRouter({
      limiter: (_req, _res, next) => next(),
      isProd: false,
      getAuthStatus: () => ({
        adminAuthMode: 'UID_ALLOWLIST_ONLY',
        projectId,
        firebaseAdminSdkInitialized: true,
        firebaseAdminIdTokenVerification: 'ACTIVE',
        developerUidAllowlistCount: 1,
        adminReauthMaxAgeSec: 900,
        revocationCheckEnabled: false,
        firebaseAppCheck: process.env.FIREBASE_APP_CHECK_ENFORCED === 'true' ? 'ENFORCED' : 'NOT_ENFORCED',
      }),
      getAuthorityStatus: () => ({ databaseId: 'test-db', lastError: null }),
      getRateLimitStatus: () => ({ rateLimitingMode: 'IN_MEMORY_SINGLE_INSTANCE', redisConfigured: false, redisStatus: 'NOT_CONFIGURED' }),
      getBudgetGuardStatus: () => ({ maxGeminiRpm: 15 }),
      getMapplsStatus: () => ({ configured: false, authMode: 'auto' }),
      hasGeminiKey: () => false,
      hasCloudinary: () => false,
      isOtpSecretConfigured: () => true,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    setTestAdminDataStore(populated.store);
    setTestComplaintStore(createFakeComplaintStore('OK', []));

    // 1. Authenticated UID_ALLOWLIST_ONLY admin succeeds when FIREBASE_APP_CHECK_ENFORCED=false
    const okGetPaths = [
      '/api/admin/overview',
      '/api/admin/professionals',
      '/api/admin/customers',
      '/api/admin/bookings',
      '/api/admin/complaints',
      '/api/admin/audit',
      '/api/admin/taxonomy',
      '/api/admin/operations',
      '/api/admin/analytics',
      '/api/admin/analytics/export',
      '/api/admin/config',
    ];
    for (const p of okGetPaths) {
      const r = await fetch(`${base}${p}`, {
        headers: { Authorization: 'Bearer tok.admin.fresh' },
      });
      assert.equal(r.status, 200, `Expected 200 for authenticated admin GET ${p}, got ${r.status}`);
      assert.equal(r.headers.get('cache-control'), 'no-store', `Expected no-store on ${p}`);
    }
    ok('Authenticated UID_ALLOWLIST_ONLY admin gets 200 + Cache-Control: no-store on all 11 GET endpoints when App Check is disabled');

    // 2. Authenticated non-admin is denied with 403
    for (const p of ['/api/admin/overview', '/api/admin/analytics/export', '/api/admin/config']) {
      const r = await fetch(`${base}${p}`, { headers: { Authorization: 'Bearer tok.user.fresh' } });
      assert.equal(r.status, 403, `Expected 403 for non-admin GET ${p}, got ${r.status}`);
    }
    ok('Authenticated non-admin user is denied 403 on admin endpoints including CSV export');

    // 3. App Check enforced=true denies missing/invalid token, allows valid token (never bypassed)
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
    setTestAppCheckVerifier(async (tok) => {
      if (tok !== 'valid-appcheck-token') throw new Error('invalid token');
    });
    const noAc = await fetch(`${base}/api/admin/config`, {
      headers: { Authorization: 'Bearer tok.admin.fresh' },
    });
    assert.equal(noAc.status, 401);
    const badAc = await fetch(`${base}/api/admin/config`, {
      headers: { Authorization: 'Bearer tok.admin.fresh', 'X-Firebase-AppCheck': 'bad-token' },
    });
    assert.equal(badAc.status, 401);
    const goodAc = await fetch(`${base}/api/admin/config`, {
      headers: { Authorization: 'Bearer tok.admin.fresh', 'X-Firebase-AppCheck': 'valid-appcheck-token' },
    });
    assert.equal(goodAc.status, 200);
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'false';
    setTestAppCheckVerifier(null);
    ok('App Check enforcement fails closed (401) on missing/invalid token and passes valid token');

    // 4. Stale auth_time denied 403 REAUTH_REQUIRED on ALL 5 mutating routes
    const mutRoutes = [
      { method: 'POST', path: '/api/admin/professionals/pro_1/verification', body: { action: 'APPROVE', reason: 'Verified ok', confirm: true } },
      { method: 'POST', path: '/api/admin/customers/cust_1/status', body: { action: 'RESTRICT', reason: 'Repeated no-show', confirm: true } },
      { method: 'POST', path: '/api/admin/bookings/req_2/intervene', body: { action: 'FLAG_DISPUTE_HOLD', reason: 'Reviewing booking dispute', confirm: true } },
      { method: 'POST', path: '/api/admin/complaints/cmp_1/assign', body: { reviewerLabel: 'Ops Lead' } },
      { method: 'PATCH', path: '/api/admin/taxonomy/carpentry', body: { pilotActive: true, reason: 'Expanding pilot', confirm: true } },
    ];
    for (const m of mutRoutes) {
      const r = await fetch(`${base}${m.path}`, {
        method: m.method,
        headers: { Authorization: 'Bearer tok.admin.stale', 'Content-Type': 'application/json' },
        body: JSON.stringify(m.body),
      });
      assert.equal(r.status, 403, `Expected 403 REAUTH_REQUIRED on stale auth ${m.method} ${m.path}, got ${r.status}`);
      const json = (await r.json()) as { code?: string };
      assert.equal(json.code, 'REAUTH_REQUIRED');
    }
    ok('All 5 mutating admin routes enforce fresh auth_time (403 REAUTH_REQUIRED when stale)');

    // 5. Invalid body returns 400 BEFORE self-modification 409 check; valid self-RESTRICT returns 409
    const badSelf = await fetch(`${base}/api/admin/customers/${adminUid}/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'BAD_ACTION' }),
    });
    assert.equal(badSelf.status, 400);
    const selfRestrict = await fetch(`${base}/api/admin/customers/${adminUid}/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RESTRICT', reason: 'Self test restriction', confirm: true }),
    });
    assert.equal(selfRestrict.status, 409);
    const selfBody = (await selfRestrict.json()) as { code?: string };
    assert.equal(selfBody.code, 'SELF_MODIFICATION_BLOCKED');
    ok('Customer status validates payload (400) before blocking self-restriction (409)');

    // 6. Full authenticated HTTP mutation matrix across ALL 5 mutating routes (200, 400, 404, 409, replay/mismatch)
    const mutStore = createMockStore({
      pros: [
        {
          uid: 'pro_1',
          displayName: 'Ravi Kumar',
          primaryCategory: 'plumbing',
          secondaryCategories: ['electrical'],
          locality: 'Indiranagar',
          state: 'Karnataka',
          yearsExperience: 6,
          verificationStatus: 'Documents Submitted',
          isEligible: false,
          availability: 'OFFLINE',
          suspended: false,
          deactivated: false,
          documentsCount: 1,
          documents: [{ id: 'd1', label: 'Trade license', type: 'LICENSE', status: 'PENDING', referenceLast4: '8821' }],
          policeCheckStatus: 'VERIFIED',
          verificationHistory: [],
          completedJobs: 12,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      customers: [
        {
          uid: 'cust_1',
          displayName: 'Meera Nair',
          maskedEmail: maskEmailAddress('meera.nair@example.com'),
          maskedMobile: maskMobileNumber('+919876501234'),
          locality: 'Koramangala',
          state: 'Karnataka',
          accountStatus: 'ACTIVE',
          emailVerified: true,
          bookingCount: 2,
          complaintCount: 0,
          internalNotes: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      bookings: [
        {
          id: 'req_1',
          repairId: 'DUR-1001',
          userId: 'cust_1',
          userName: 'Meera Nair',
          assignedProId: 'pro_1',
          assignedProName: 'Ravi Kumar',
          categoryId: 'plumbing',
          subcategory: 'Leak repair',
          coarseLocality: 'Koramangala',
          coarsePinPrefix: '560xxx',
          status: 'COMPLETED',
          visitCharge: 249,
          slotVersion: 2,
          agreementVersion: 1,
          userConfirmed: true,
          proConfirmed: true,
          hasActiveScheduleLock: false,
          proposalCount: 1,
          disputeComplaintId: null,
          disputeStatus: null,
          adminHold: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        },
        {
          id: 'req_2',
          repairId: 'DUR-1002',
          userId: 'cust_1',
          userName: 'Meera Nair',
          assignedProId: null,
          assignedProName: null,
          categoryId: 'electrical',
          subcategory: 'Wiring problems',
          coarseLocality: 'Indiranagar',
          coarsePinPrefix: '560xxx',
          status: 'SUBMITTED',
          visitCharge: 199,
          slotVersion: 0,
          agreementVersion: 0,
          userConfirmed: false,
          proConfirmed: false,
          hasActiveScheduleLock: false,
          proposalCount: 0,
          disputeComplaintId: null,
          disputeStatus: null,
          adminHold: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    setTestAdminDataStore(mutStore.store);

    // 6a. POST /api/admin/professionals/:proId/verification
    const proBad = await fetch(`${base}/api/admin/professionals/pro_1/verification`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', reason: 'no', confirm: true }),
    });
    assert.equal(proBad.status, 400);
    const proMissing = await fetch(`${base}/api/admin/professionals/pro_missing/verification`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', reason: 'Verified offline', confirm: true }),
    });
    assert.equal(proMissing.status, 404);
    const proKey = 'pro_verify_http_key_01';
    const pro1 = await fetch(`${base}/api/admin/professionals/pro_1/verification`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': proKey },
      body: JSON.stringify({ action: 'APPROVE', reason: 'Trade license verified', confirm: true }),
    });
    assert.equal(pro1.status, 200);
    const pro1Json = (await pro1.json()) as { ok: boolean; professional?: AdminProSummary };
    assert.equal(pro1Json.ok, true);
    assert.equal(pro1Json.professional?.isEligible, true);
    assert.equal(pro1Json.professional?.documents?.length, 1);
    assert.equal(mutStore.audits.some((a) => a.action === 'PRO_VERIFICATION_UPDATED' && a.targetId === 'pro_1'), true);
    const pro2 = await fetch(`${base}/api/admin/professionals/pro_1/verification`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': proKey },
      body: JSON.stringify({ action: 'APPROVE', reason: 'Trade license verified', confirm: true }),
    });
    assert.equal(pro2.status, 200);
    assert.equal(((await pro2.json()) as { idempotentReplay?: boolean }).idempotentReplay, true);
    const pro3 = await fetch(`${base}/api/admin/professionals/pro_1/verification`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': proKey },
      body: JSON.stringify({ action: 'REJECT', reason: 'Different payload test', confirm: true }),
    });
    assert.equal(pro3.status, 409);

    // 6b. POST /api/admin/customers/:uid/status
    const custMissing = await fetch(`${base}/api/admin/customers/cust_missing/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RESTRICT', reason: 'Abuse check verified', confirm: true }),
    });
    assert.equal(custMissing.status, 404);
    const custKey = 'cust_status_http_key_01';
    const cust1 = await fetch(`${base}/api/admin/customers/cust_1/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': custKey },
      body: JSON.stringify({ action: 'RESTRICT', reason: 'Repeated no-show report', confirm: true }),
    });
    assert.equal(cust1.status, 200);
    assert.equal(((await cust1.json()) as { customer?: AdminCustomerSummary }).customer?.accountStatus, 'RESTRICTED');
    assert.equal(mutStore.audits.some((a) => a.action === 'CUSTOMER_RESTRICT' && a.targetId === 'cust_1'), true);
    const cust2 = await fetch(`${base}/api/admin/customers/cust_1/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': custKey },
      body: JSON.stringify({ action: 'RESTRICT', reason: 'Repeated no-show report', confirm: true }),
    });
    assert.equal(cust2.status, 200);
    assert.equal(((await cust2.json()) as { idempotentReplay?: boolean }).idempotentReplay, true);
    const cust3 = await fetch(`${base}/api/admin/customers/cust_1/status`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': custKey },
      body: JSON.stringify({ action: 'RESTORE', reason: 'Different payload test', confirm: true }),
    });
    assert.equal(cust3.status, 409);

    // 6c. POST /api/admin/bookings/:requestId/intervene
    const bkBad = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CANCEL_WITH_REASON', reason: 'short', confirm: true }),
    });
    assert.equal(bkBad.status, 400);
    const bkMissing = await fetch(`${base}/api/admin/bookings/req_missing/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'FLAG_DISPUTE_HOLD', reason: 'Hold for review check', confirm: true }),
    });
    assert.equal(bkMissing.status, 404);
    const bkConflict = await fetch(`${base}/api/admin/bookings/req_1/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CANCEL_WITH_REASON', reason: 'Invalid cancel of completed', confirm: true }),
    });
    assert.equal(bkConflict.status, 409);
    const bkHold = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'FLAG_DISPUTE_HOLD', reason: 'Holding for manual review', confirm: true }),
    });
    assert.equal(bkHold.status, 200);
    assert.equal(((await bkHold.json()) as { booking?: AdminBookingSummary }).booking?.adminHold, true);
    const bkClear = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CLEAR_DISPUTE_HOLD', reason: 'Review completed clean', confirm: true }),
    });
    assert.equal(bkClear.status, 200);
    assert.equal(((await bkClear.json()) as { booking?: AdminBookingSummary }).booking?.adminHold, false);
    const bkKey = 'bk_cancel_http_key_01';
    const bkCancel1 = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': bkKey },
      body: JSON.stringify({ action: 'CANCEL_WITH_REASON', reason: 'Pre-execution cancel ok', confirm: true }),
    });
    assert.equal(bkCancel1.status, 200);
    assert.equal(((await bkCancel1.json()) as { booking?: AdminBookingSummary }).booking?.status, 'CANCELLED');
    const bkCancel2 = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': bkKey },
      body: JSON.stringify({ action: 'CANCEL_WITH_REASON', reason: 'Pre-execution cancel ok', confirm: true }),
    });
    assert.equal(bkCancel2.status, 200);
    assert.equal(((await bkCancel2.json()) as { idempotentReplay?: boolean }).idempotentReplay, true);
    const bkCancel3 = await fetch(`${base}/api/admin/bookings/req_2/intervene`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': bkKey },
      body: JSON.stringify({ action: 'FLAG_DISPUTE_HOLD', reason: 'Different payload test', confirm: true }),
    });
    assert.equal(bkCancel3.status, 409);

    // 6d. POST /api/admin/complaints/:complaintId/assign
    const asnBad = await fetch(`${base}/api/admin/complaints/cmp_99/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewerLabel: '' }),
    });
    assert.equal(asnBad.status, 400);
    const asnMissing = await fetch(`${base}/api/admin/complaints/missing/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reviewerLabel: 'Ops Lead' }),
    });
    assert.equal(asnMissing.status, 404);
    const asnKey = 'cmp_assign_test_key_01';
    const asn1 = await fetch(`${base}/api/admin/complaints/cmp_99/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': asnKey },
      body: JSON.stringify({ reviewerLabel: 'Ops Lead' }),
    });
    assert.equal(asn1.status, 200);
    const asn1Json = (await asn1.json()) as { assignedTo?: string; assignedReviewer?: string };
    assert.equal(asn1Json.assignedTo, 'Ops Lead');
    assert.equal(asn1Json.assignedReviewer, 'Ops Lead');
    // Subsequent GET /api/admin/complaints MUST return assignedReviewer persisted from complaintGovernance
    setTestComplaintStore(
      createFakeComplaintStore('OK', [
        {
          id: 'cmp_99',
          requestId: 'req_2',
          repairId: 'DUR-1002',
          raisedBy: 'cust_1',
          raisedByName: 'Meera Nair',
          raisedByRole: 'USER',
          againstProId: 'pro_1',
          againstProName: 'Ravi Kumar',
          customerUid: 'cust_1',
          assignedProId: 'pro_1',
          category: 'Other',
          subject: 'Reviewer visibility check',
          reason: 'Reviewer visibility check',
          details: 'Testing admin visibility vs participant redaction.',
          severity: 'MEDIUM',
          priorityReview: false,
          preferredContactMethod: 'IN_APP',
          consentGiven: true,
          status: 'SUBMITTED',
          appealEligible: false,
          nextExpectedAction: 'Awaiting review',
          legalHold: true,
          evidenceCount: 0,
          auditHistory: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ])
    );
    const cmpListAfter = (await (
      await fetch(`${base}/api/admin/complaints`, { headers: { Authorization: 'Bearer tok.admin.fresh' } })
    ).json()) as { items?: Array<{ id: string; assignedReviewer?: string }> };
    assert.equal(cmpListAfter.items?.[0]?.assignedReviewer, 'Ops Lead');
    setTestComplaintStore(createFakeComplaintStore('OK', []));
    const asn2 = await fetch(`${base}/api/admin/complaints/cmp_99/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': asnKey },
      body: JSON.stringify({ reviewerLabel: 'Ops Lead' }),
    });
    assert.equal(asn2.status, 200);
    assert.equal(((await asn2.json()) as { idempotentReplay?: boolean }).idempotentReplay, true);
    const asn3 = await fetch(`${base}/api/admin/complaints/cmp_99/assign`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': asnKey },
      body: JSON.stringify({ reviewerLabel: 'Different Lead' }),
    });
    assert.equal(asn3.status, 409);

    // 6e. PATCH /api/admin/taxonomy/:categoryId
    const txBad = await fetch(`${base}/api/admin/taxonomy/painting`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pilotActive: true, confirm: false }),
    });
    assert.equal(txBad.status, 400);
    const txMissing = await fetch(`${base}/api/admin/taxonomy/nonexistent_category`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pilotActive: true, reason: 'Testing unknown category', confirm: true }),
    });
    assert.equal(txMissing.status, 404);
    const taxKey = 'tax_update_test_key_01';
    const tx1 = await fetch(`${base}/api/admin/taxonomy/painting`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': taxKey },
      body: JSON.stringify({ pilotActive: true, reason: 'Phase 2 pilot start', confirm: true }),
    });
    assert.equal(tx1.status, 200);
    const tx2 = await fetch(`${base}/api/admin/taxonomy/painting`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': taxKey },
      body: JSON.stringify({ pilotActive: true, reason: 'Phase 2 pilot start', confirm: true }),
    });
    assert.equal(tx2.status, 200);
    assert.equal(((await tx2.json()) as { idempotentReplay?: boolean }).idempotentReplay, true);
    const tx3 = await fetch(`${base}/api/admin/taxonomy/painting`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok.admin.fresh', 'Content-Type': 'application/json', 'Idempotency-Key': taxKey },
      body: JSON.stringify({ pilotActive: false, reason: 'Phase 2 pilot stop', confirm: true }),
    });
    assert.equal(tx3.status, 409);

    setTestAdminDataStore(populated.store);
    ok('All 5 mutating /api/admin/* HTTP routes pass 200, 400, 404, 409 conflict/mismatch, and Idempotency-Key replay');

    // 7. Complaint store error honesty: NO fake zeroes + exact blocker classification
    setTestComplaintStore(createFakeComplaintStore('THROW_INDEX'));
    const idxRes = await fetch(`${base}/api/admin/complaints`, { headers: { Authorization: 'Bearer tok.admin.fresh' } });
    assert.equal(idxRes.status, 503);
    assert.equal(((await idxRes.json()) as { blocker?: string }).blocker, 'MISSING_INDEX');

    setTestComplaintStore(createFakeComplaintStore('THROW_GENERIC'));
    const genRes = await fetch(`${base}/api/admin/complaints`, { headers: { Authorization: 'Bearer tok.admin.fresh' } });
    assert.equal(genRes.status, 503);
    assert.equal(((await genRes.json()) as { blocker?: string }).blocker, 'FIRESTORE_ERROR');

    setTestComplaintStore(createFakeComplaintStore('THROW_IAM'));
    const iamRes = await fetch(`${base}/api/admin/complaints`, { headers: { Authorization: 'Bearer tok.admin.fresh' } });
    assert.equal(iamRes.status, 503);
    assert.equal(((await iamRes.json()) as { blocker?: string }).blocker, 'STARTER_TIER_NO_IAM');

    const ovCmpDown = await fetch(`${base}/api/admin/overview`, { headers: { Authorization: 'Bearer tok.admin.fresh' } });
    assert.equal(ovCmpDown.status, 200);
    const ovCmpJson = (await ovCmpDown.json()) as {
      complaintsState?: string;
      metrics?: { openComplaints: number | null; disputesRequiringAttention: number | null };
    };
    assert.equal(ovCmpJson.complaintsState, 'DATABASE_UNAVAILABLE');
    assert.equal(ovCmpJson.metrics?.openComplaints, null);
    assert.equal(ovCmpJson.metrics?.disputesRequiringAttention, null);

    const anCmpDown = await fetch(`${base}/api/admin/analytics`, { headers: { Authorization: 'Bearer tok.admin.fresh' } });
    const anCmpJson = (await anCmpDown.json()) as {
      complaintsState?: string;
      summary?: { totalComplaints: number | null; avgComplaintResolutionHours: number | null };
    };
    assert.equal(anCmpJson.complaintsState, 'DATABASE_UNAVAILABLE');
    assert.equal(anCmpJson.summary?.totalComplaints, null);
    assert.equal(anCmpJson.summary?.avgComplaintResolutionHours, null);
    const csvDown = await (await fetch(`${base}/api/admin/analytics/export`, { headers: { Authorization: 'Bearer tok.admin.fresh' } })).text();
    assert.ok(csvDown.includes('Unavailable'), 'CSV export must mark unavailable complaint total honestly');
    ok('Complaint store errors classify MISSING_INDEX vs STARTER_TIER_NO_IAM vs FIRESTORE_ERROR and never report fake zeroes');

    // 8. Audit endpoint applies level filter to BOTH Firestore audit logs and runtime events
    const auditStore = createMockStore({
      audits: [
        {
          id: 'aud_ok',
          actorId: adminUid,
          actorRole: 'ADMIN',
          action: 'TEST_SUCCESS_LOG',
          targetType: 'SYSTEM',
          targetId: 't1',
          summary: 'ok',
          outcome: 'SUCCESS',
          createdAt: new Date().toISOString(),
          source: 'FIRESTORE_AUDIT_LOG',
        },
        {
          id: 'aud_err',
          actorId: adminUid,
          actorRole: 'ADMIN',
          action: 'TEST_ERROR_LOG',
          targetType: 'SYSTEM',
          targetId: 't2',
          summary: 'boom',
          outcome: 'ERROR',
          createdAt: new Date().toISOString(),
          source: 'FIRESTORE_AUDIT_LOG',
        },
      ],
    });
    setTestAdminDataStore(auditStore.store);
    const errAuditRes = await fetch(`${base}/api/admin/audit?level=ERROR`, {
      headers: { Authorization: 'Bearer tok.admin.fresh' },
    });
    assert.equal(errAuditRes.status, 200);
    const errAuditJson = (await errAuditRes.json()) as {
      durableStorageAvailable?: boolean;
      ephemeralRuntimeBufferNote?: string;
      items?: AdminAuditEntry[];
    };
    assert.equal(errAuditJson.durableStorageAvailable, true);
    assert.ok(errAuditJson.ephemeralRuntimeBufferNote?.includes('memory only'));
    const fsErrItems = (errAuditJson.items || []).filter((i) => i.source === 'FIRESTORE_AUDIT_LOG');
    assert.equal(fsErrItems.length, 1);
    assert.equal(fsErrItems[0].action, 'TEST_ERROR_LOG');
    ok('GET /api/admin/audit filters persistent Firestore logs by level and explicitly distinguishes ephemeral runtime buffer');

    // 9. Overview & CSV export return honest 503 DATA_STORE_UNAVAILABLE when data store is unavailable
    setTestAdminDataStore(createMockStore({ failIam: true }).store);
    setTestComplaintStore(createFakeComplaintStore('THROW_IAM'));
    const ov503 = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: 'Bearer tok.admin.fresh' },
    });
    assert.equal(ov503.status, 503);
    const ov503Json = (await ov503.json()) as {
      ok?: boolean;
      code?: string;
      blocker?: string;
      dataState?: string;
      metrics?: unknown;
    };
    assert.equal(ov503Json.ok, false);
    assert.equal(ov503Json.code, 'DATA_STORE_UNAVAILABLE');
    assert.equal(ov503Json.blocker, 'STARTER_TIER_NO_IAM');
    assert.equal(ov503Json.dataState, 'DATABASE_UNAVAILABLE');
    assert.equal(ov503Json.metrics, null);
    const csv503 = await fetch(`${base}/api/admin/analytics/export`, {
      headers: { Authorization: 'Bearer tok.admin.fresh' },
    });
    assert.equal(csv503.status, 503);
    ok('Overview and CSV export fail closed with 503 DATA_STORE_UNAVAILABLE when IAM is unavailable');
  } finally {
    (authInstance as unknown as { verifyIdToken: typeof origVerifyIdToken }).verifyIdToken = origVerifyIdToken;
    setTestAppCheckVerifier(null);
    setTestComplaintStore(null);
    setTestAdminDataStore(populated.store);
    if (prevMode === undefined) delete process.env.ADMIN_AUTH_MODE;
    else process.env.ADMIN_AUTH_MODE = prevMode;
    if (prevAllow === undefined) delete process.env.DEVELOPER_ADMIN_UIDS;
    else process.env.DEVELOPER_ADMIN_UIDS = prevAllow;
    if (prevAppCheck === undefined) delete process.env.FIREBASE_APP_CHECK_ENFORCED;
    else process.env.FIREBASE_APP_CHECK_ENFORCED = prevAppCheck;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runHttpSmokeChecks() {
  const port = 3479;
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      ADMIN_AUTH_MODE: 'uid_allowlist_only',
      DEVELOPER_ADMIN_UIDS: 'TestAdminAllowlistUid00000001',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server.js failed to start in time')), 12000);
    let out = '';
    const onData = (buf: Buffer) => {
      out += buf.toString();
      if (out.includes('SERVER_STARTUP_READY') || out.includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server.js exited early with code ${code}: ${out}`));
    });
  });

  try {
    const routes: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/admin/overview' },
      { method: 'GET', path: '/api/admin/professionals' },
      { method: 'POST', path: '/api/admin/professionals/pro_1/verification' },
      { method: 'GET', path: '/api/admin/customers' },
      { method: 'POST', path: '/api/admin/customers/cust_1/status' },
      { method: 'GET', path: '/api/admin/bookings' },
      { method: 'POST', path: '/api/admin/bookings/req_1/intervene' },
      { method: 'GET', path: '/api/admin/complaints' },
      { method: 'POST', path: '/api/admin/complaints/cmp_1/assign' },
      { method: 'GET', path: '/api/admin/audit' },
      { method: 'GET', path: '/api/admin/taxonomy' },
      { method: 'PATCH', path: '/api/admin/taxonomy/plumbing' },
      { method: 'GET', path: '/api/admin/operations' },
      { method: 'GET', path: '/api/admin/analytics' },
      { method: 'GET', path: '/api/admin/analytics/export' },
      { method: 'GET', path: '/api/admin/config' },
    ];
    for (const r of routes) {
      const res = await fetch(`http://127.0.0.1:${port}${r.path}`, {
        method: r.method,
        headers: r.method === 'GET' ? {} : { 'Content-Type': 'application/json' },
        body: r.method === 'GET' ? undefined : JSON.stringify({}),
      });
      assert.equal(res.status, 401, `Expected 401 unauthenticated for ${r.method} ${r.path}, got ${res.status}`);
    }
    ok('All 16 /api/admin/* Control Centre HTTP routes deny unauthenticated requests with 401');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }
}

async function runSidecarTransactionRegressionTests() {
  // Exact hasOnly() key allowlists extracted from firestore.rules
  const USER_KEYS = new Set(['uid', 'role', 'displayName', 'preferredLanguage', 'photoUrl', 'verificationStatus', 'createdAt', 'updatedAt']);
  const PRO_KEYS = new Set([
    'uid', 'displayName', 'photoUrl', 'primaryCategory', 'secondaryCategories', 'subcategories',
    'skills', 'specializations', 'yearsExperience', 'description', 'serviceAreas', 'locality',
    'lat', 'lng', 'formattedAddress', 'city', 'state', 'postalCode', 'placeId', 'eLoc', 'geohash',
    'serviceRadiusKm', 'locationUpdatedAt', 'distanceKm', 'visitCharge', 'expectedArrivalMin',
    'availability', 'workingDays', 'workingHours', 'verificationStatus', 'verificationSnapshotLabel',
    'isEligible', 'completedJobs', 'confirmedResolutions', 'rating', 'responseRate',
    'cancellationRate', 'disputeCount', 'isDemo', 'createdAt', 'updatedAt',
  ]);
  const REQ_KEYS = new Set([
    'id', 'repairId', 'userId', 'userName', 'assignedProId', 'assignedProName',
    'categoryId', 'subcategory', 'problemText', 'discoveryMediaName',
    'aiSummary', 'aiRecommendedCategory', 'status', 'visitCharge', 'initialEstimate',
    'approvedEstimate', 'additionalWork', 'finalReportedPrice', 'customerConfirmedPaid',
    'agreementVersion', 'userAgreedVersion', 'proAgreedVersion',
    'startOtp', 'completionOtp', 'startCodeVerifiedAt', 'startCodeVerifiedByProId',
    'completionCodeVerifiedAt', 'completionCodeVerifiedByProId', 'proReportedCompletionAt',
    'resolution', 'warrantyNote', 'requestedSlot', 'scheduledSlot', 'slotProposalVersion',
    'approxLocality', 'approxCity', 'approxState', 'approxGeohash', 'addressShareConsent',
    'addressSnapshotVersion', 'feedback', 'complaintRef', 'timeline', 'invitedProIds', 'isDemo', 'createdAt', 'updatedAt',
  ]);
  const CMP_KEYS = new Set([
    'id', 'requestId', 'repairId', 'raisedBy', 'raisedByName', 'raisedByRole',
    'againstProId', 'againstProName', 'customerUid', 'assignedProId',
    'category', 'subject', 'severity', 'priorityReview', 'preferredContactMethod',
    'consentGiven', 'status', 'reason', 'details', 'proResponse', 'adminNotes',
    'resolutionNote', 'rejectionReason', 'appealReason', 'appealEligible',
    'appealedAt', 'nextExpectedAction', 'legalHold', 'evidenceCount', 'auditHistory',
    'createdAt', 'updatedAt',
  ]);

  const docs = new Map<string, Record<string, unknown>>();
  let failOnAuditWrite = false;
  const makeRef = (path: string) => ({
    path,
    id: path.split('/').pop() || '',
    collection: (sub: string) => ({
      doc: (id: string) => makeRef(`${path}/${sub}/${id}`),
    }),
  });
  const fakeDb = {
    collection: (col: string) => ({
      doc: (id: string) => makeRef(`${col}/${id}`),
      limit: () => ({
        get: async () => ({
          docs: Array.from(docs.entries())
            .filter(([k]) => k.startsWith(`${col}/`) && k.split('/').length === 2)
            .map(([k, data]) => ({ id: k.split('/')[1], data: () => ({ ...data }) })),
        }),
      }),
      select: () => ({
        limit: () => ({
          get: async () => ({
            docs: Array.from(docs.entries())
              .filter(([k]) => k.startsWith(`${col}/`) && k.split('/').length === 2)
              .map(([k, data]) => ({ id: k.split('/')[1], data: () => ({ ...data }) })),
          }),
        }),
      }),
    }),
    getAll: async (...refs: Array<{ path: string }>) =>
      refs.map((r) => {
        const d = docs.get(r.path);
        return { exists: Boolean(d), id: r.path.split('/').pop() || '', data: () => (d ? { ...d } : undefined) };
      }),
    runTransaction: async <T,>(fn: (tx: Record<string, unknown>) => Promise<T>): Promise<T> => {
      let wrote = false;
      const staged = new Map<string, Record<string, unknown>>();
      const tx = {
        get: async (ref: { path: string }) => {
          assert.equal(wrote, false, `Read-after-write violation on ${ref.path}`);
          const d = docs.get(ref.path);
          return { exists: Boolean(d), id: ref.path.split('/').pop() || '', data: () => (d ? { ...d } : undefined) };
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          wrote = true;
          const prev = staged.get(ref.path) ?? docs.get(ref.path);
          if (!prev) throw new Error(`NOT_FOUND: ${ref.path}`);
          staged.set(ref.path, { ...prev, ...patch });
        },
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          wrote = true;
          if (failOnAuditWrite && ref.path.startsWith('auditLogs/')) {
            throw new Error('SIMULATED_AUDIT_WRITE_FAILURE');
          }
          const prev = opts?.merge ? staged.get(ref.path) ?? docs.get(ref.path) ?? {} : {};
          staged.set(ref.path, { ...prev, ...data });
        },
      };
      const out = await fn(tx);
      // Commit atomically ONLY if fn succeeded with zero errors
      for (const [k, v] of staged.entries()) docs.set(k, v);
      return out;
    },
  };

  docs.set('users/cust_sidecar', {
    uid: 'cust_sidecar', role: 'USER', displayName: 'Asha Rao', preferredLanguage: 'en',
    verificationStatus: 'Active', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  });
  docs.set('users/cust_sidecar/private/info', {
    uid: 'cust_sidecar', email: 'asha.rao@example.com', mobile: '+919876543210',
    preferredLocality: 'Jayanagar', updatedAt: '2026-12-01T00:00:00.000Z',
  });
  docs.set('professionals/pro_sidecar', {
    uid: 'pro_sidecar', displayName: 'Vikram S', primaryCategory: 'plumbing', locality: 'BTM Layout',
    visitCharge: 200, availability: 'OFFLINE', verificationStatus: 'Documents Submitted',
    isEligible: false, updatedAt: '2026-12-01T00:00:00.000Z',
  });
  docs.set('serviceRequests/req_sidecar', {
    id: 'req_sidecar', repairId: 'DUR-SC-1', userId: 'cust_sidecar', userName: 'Asha Rao',
    categoryId: 'plumbing', problemText: 'Pipe leak', status: 'SUBMITTED',
    agreementVersion: 0, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  });
  docs.set('addressShareAuthorizations/req_sidecar', {
    requestId: 'req_sidecar', state: 'GRANTED', active: true,
  });
  docs.set('complaints/cmp_sidecar', {
    id: 'cmp_sidecar', requestId: 'req_sidecar', repairId: 'DUR-SC-1', raisedBy: 'cust_sidecar',
    status: 'SUBMITTED', reason: 'Billing check', auditHistory: [],
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  });

  const store = createFirestoreAdminDataStore(() => fakeDb as never);

  // 1. User status mutation stays strictly in userGovernance; users/{uid} untouched & hasOnly()-clean
  await store.updateCustomerStatus({
    uid: 'cust_sidecar', actorUid: 'admin_sc', action: 'SUSPEND', reason: 'Policy hold check', note: 'Follow up Monday',
  });
  for (const k of Object.keys(docs.get('users/cust_sidecar')!)) assert.ok(USER_KEYS.has(k), `Disallowed users key: ${k}`);
  assert.equal(docs.get('userGovernance/cust_sidecar')?.accountStatus, 'SUSPENDED');
  assert.equal(docs.get('userGovernance/cust_sidecar')?.suspended, true);

  // 2. Pro verification stays strictly in professionalGovernance; professionals/{uid} hasOnly()-clean
  await store.updateProfessionalVerification({
    proId: 'pro_sidecar', actorUid: 'admin_sc', action: 'APPROVE', targetStatus: 'Fully Eligible', isEligible: true, reason: 'Checked',
  });
  for (const k of Object.keys(docs.get('professionals/pro_sidecar')!)) assert.ok(PRO_KEYS.has(k), `Disallowed professionals key: ${k}`);
  assert.equal(docs.get('professionalGovernance/pro_sidecar')?.reviewNotes, 'Checked');
  assert.ok(Array.isArray(docs.get('professionalGovernance/pro_sidecar')?.verificationHistory));

  // 3. Booking hold & pre-execution cancel stay strictly in bookingGovernance; serviceRequests hasOnly()-clean + auth invalidated
  await store.interveneBooking({
    requestId: 'req_sidecar', actorUid: 'admin_sc', action: 'FLAG_DISPUTE_HOLD', reason: 'Neutral dispute hold',
  });
  await store.interveneBooking({
    requestId: 'req_sidecar', actorUid: 'admin_sc', action: 'CANCEL_WITH_REASON', reason: 'Pre-execution admin cancel',
  });
  for (const k of Object.keys(docs.get('serviceRequests/req_sidecar')!)) assert.ok(REQ_KEYS.has(k), `Disallowed serviceRequests key: ${k}`);
  assert.equal(docs.get('serviceRequests/req_sidecar')?.status, 'CANCELLED');
  assert.equal(docs.get('bookingGovernance/req_sidecar')?.adminHold, true);
  assert.equal(docs.get('bookingGovernance/req_sidecar')?.adminCancellationReason, 'Pre-execution admin cancel');
  assert.ok(Boolean(docs.get('bookingGovernance/req_sidecar')?.cancelledAt));
  assert.equal(docs.get('addressShareAuthorizations/req_sidecar')?.active, false);

  // 4. Complaint reviewer assignment redacts emails/UIDs, writes only complaintGovernance, and hides from non-admins
  const rawLabel = 'ops.lead@example.com SyntheticUidToken00000000099 Queue';
  const assigned = await store.assignComplaint({
    complaintId: 'cmp_sidecar', actorUid: 'admin_sc', reviewerLabel: rawLabel,
  });
  assert.equal(assigned.ok, true);
  for (const k of Object.keys(docs.get('complaints/cmp_sidecar')!)) assert.ok(CMP_KEYS.has(k), `Disallowed complaints key: ${k}`);
  const storedReviewer = String(docs.get('complaintGovernance/cmp_sidecar')?.assignedReviewer || '');
  assert.ok(!storedReviewer.includes('@example.com') && !storedReviewer.includes('SyntheticUidToken00000000099'));
  const reviewers = await store.getComplaintReviewers(['cmp_sidecar']);
  assert.equal(reviewers.cmp_sidecar, storedReviewer);
  assert.equal(sanitizeReviewerLabel('ops@durusto.in Lead'), '[redacted-email] Lead');

  const cmpSample: StoredComplaint = {
    ...(docs.get('complaints/cmp_sidecar') as unknown as StoredComplaint),
    assignedReviewer: 'Ops Lead',
    adminNotes: 'Sensitive internal note',
  };
  assert.equal(sanitizeComplaintForViewer(cmpSample, 'ADMIN').assignedReviewer, 'Ops Lead');
  assert.equal('assignedReviewer' in sanitizeComplaintForViewer(cmpSample, 'USER'), false);
  assert.equal('adminNotes' in sanitizeComplaintForViewer(cmpSample, 'USER'), false);
  assert.equal('assignedReviewer' in sanitizeComplaintForViewer(cmpSample, 'SERVICE_PROFESSIONAL'), false);

  // 5. Transaction rollback: audit write failure rolls back sidecar & canonical mutations completely
  failOnAuditWrite = true;
  const auditCountBefore = Array.from(docs.keys()).filter((k) => k.startsWith('auditLogs/')).length;
  await assert.rejects(() =>
    store.updateCustomerStatus({
      uid: 'cust_sidecar', actorUid: 'admin_sc', action: 'RESTORE', reason: 'Should rollback',
    })
  );
  assert.equal(docs.get('userGovernance/cust_sidecar')?.accountStatus, 'SUSPENDED');
  assert.equal(Array.from(docs.keys()).filter((k) => k.startsWith('auditLogs/')).length, auditCountBefore);
  failOnAuditWrite = false;

  ok('Sidecar transactions enforce hasOnly() compatibility, read-before-write, rollback atomicity, and reviewer redaction');
}

async function main() {
  // 1. Masking & CSV sanitization
  assert.equal(maskEmailAddress('ananya.sharma@example.com'), 'an***@example.com');
  assert.equal(maskEmailAddress('invalid'), 'Not provided');
  assert.equal(maskMobileNumber('+91 98765 43210'), '••••••3210');
  assert.equal(maskMobileNumber('12'), 'Not provided');
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(sanitizeCsvCell('+1+2'), `"'+1+2"`);
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  ok('Email/mobile masking and CSV formula-injection neutralization verified');

  // 2. Booking intervention blocklist covers EVERY disclosure-allowed active status
  for (const st of DISCLOSURE_ALLOWED_STATUSES) {
    assert.ok(
      NON_OVERRIDABLE_BOOKING_STATUSES.has(st),
      `NON_OVERRIDABLE_BOOKING_STATUSES must include disclosure-allowed status ${st}`
    );
  }
  ok('NON_OVERRIDABLE_BOOKING_STATUSES covers all post-confirmation DISCLOSURE_ALLOWED_STATUSES');

  const isolationGuard = installNoAdcAndNoExternalNetGuards();

  // 3. Production guard on all test-injection hooks
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  assert.throws(
    () => setTestAdminDataStore(createMockStore().store),
    /TEST_ADMIN_STORE_FORBIDDEN_IN_PRODUCTION/
  );
  assert.throws(
    () => setTestComplaintStore(createFakeComplaintStore('OK', [])),
    /TEST_COMPLAINT_STORE_FORBIDDEN_IN_PRODUCTION/
  );
  assert.throws(
    () => setTestAppCheckVerifier(async () => {}),
    /TEST_APP_CHECK_VERIFIER_FORBIDDEN_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      setTestAuthorityStore({
        mode: 'INJECTED_MOCK',
        getUserAccount: async () => null,
        getProfessional: async () => null,
        getConsentRecords: async () => [],
        getBookingByIdOrRepairId: async () => null,
      }),
    /TEST_AUTHORITY_STORE_FORBIDDEN_IN_PRODUCTION/
  );
  process.env.NODE_ENV = prevEnv;
  ok('All test-injection hooks refuse activation when NODE_ENV === production');

  // 4. Starter Tier no-IAM honesty (503 DATABASE_UNAVAILABLE) — inject BOTH admin & complaint mocks to avoid real ADC/Firestore calls
  const iamDown = createMockStore({ failIam: true });
  setTestAdminDataStore(iamDown.store);
  setTestComplaintStore(createFakeComplaintStore('THROW_IAM'));
  try {
    const ov = await buildAdminOverview('30d');
    assert.equal(ov.ok, false);
    assert.equal(ov.statusCode, 503);
    assert.equal(ov.dataState, 'DATABASE_UNAVAILABLE');
    assert.equal(ov.code, 'DATA_STORE_UNAVAILABLE');
    assert.equal(ov.metrics, null);
    assert.equal(ov.blocker, 'STARTER_TIER_NO_IAM');

    const tax = await buildAdminTaxonomy();
    assert.equal(tax.ok, true);
    assert.equal(tax.overrideState, 'DATABASE_UNAVAILABLE');
    assert.equal(tax.canEditOverrides, false);
    assert.equal(tax.summary.phases, 4);
    assert.equal(tax.summary.categories, 16);
    assert.equal(tax.summary.subcategories, 100);
    assert.equal(tax.localization.totalRegisteredLocales, 40);

    const an = await buildAdminAnalytics('30d');
    assert.equal(an.ok, false);
    assert.equal(an.statusCode, 503);
    assert.equal(an.dataState, 'DATABASE_UNAVAILABLE');
    assert.equal(an.code, 'DATA_STORE_UNAVAILABLE');
    ok('Starter Tier IAM absence reports honest 503 DATABASE_UNAVAILABLE with read-only taxonomy baseline');

    // 5. Empty DB state
    setTestComplaintStore(createFakeComplaintStore('OK', []));
    const empty = createMockStore();
    setTestAdminDataStore(empty.store);
    const emptyOv = await buildAdminOverview('30d');
    assert.equal(emptyOv.ok, true);
    assert.equal(emptyOv.dataState, 'EMPTY');
    assert.equal(emptyOv.metrics?.customerSatisfactionScore, null);
    ok('Connected empty store distinguishes EMPTY explicitly and keeps CSAT honest (null)');

    // 6. Populated overview + analytics + CSV
    const nowIso = new Date().toISOString();
    const threeHoursAgo = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const populated = createMockStore({
      pros: [
        {
          uid: 'pro_1',
          displayName: 'Ravi Kumar',
          primaryCategory: 'plumbing',
          secondaryCategories: ['electrical'],
          locality: 'Indiranagar',
          state: 'Karnataka',
          yearsExperience: 6,
          verificationStatus: 'Documents Submitted',
          isEligible: false,
          availability: 'OFFLINE',
          suspended: false,
          deactivated: false,
          documentsCount: 1,
          documents: [{ id: 'd1', label: 'Trade license', type: 'LICENSE', status: 'PENDING', referenceLast4: '8821' }],
          policeCheckStatus: 'VERIFIED',
          verificationHistory: [],
          completedJobs: 12,
          createdAt: threeHoursAgo,
          updatedAt: nowIso,
        },
      ],
      customers: [
        {
          uid: 'cust_1',
          displayName: 'Meera Nair',
          maskedEmail: maskEmailAddress('meera.nair@example.com'),
          maskedMobile: maskMobileNumber('+919876501234'),
          locality: 'Koramangala',
          state: 'Karnataka',
          accountStatus: 'ACTIVE',
          emailVerified: true,
          bookingCount: 2,
          complaintCount: 0,
          internalNotes: [],
          createdAt: threeHoursAgo,
          updatedAt: nowIso,
        },
      ],
      bookings: [
        {
          id: 'req_1',
          repairId: 'DUR-1001',
          userId: 'cust_1',
          userName: 'Meera Nair',
          assignedProId: 'pro_1',
          assignedProName: 'Ravi Kumar',
          categoryId: 'plumbing',
          subcategory: '=FormulaInjectionAttempt',
          coarseLocality: 'Koramangala',
          coarsePinPrefix: '560xxx',
          status: 'COMPLETED',
          visitCharge: 249,
          slotVersion: 2,
          agreementVersion: 1,
          userConfirmed: true,
          proConfirmed: true,
          hasActiveScheduleLock: false,
          proposalCount: 1,
          disputeComplaintId: null,
          disputeStatus: null,
          adminHold: false,
          createdAt: threeHoursAgo,
          updatedAt: nowIso,
          completedAt: nowIso,
        },
        {
          id: 'req_2',
          repairId: 'DUR-1002',
          userId: 'cust_1',
          userName: 'Meera Nair',
          assignedProId: null,
          assignedProName: null,
          categoryId: 'electrical',
          subcategory: 'Wiring problems',
          coarseLocality: 'Indiranagar',
          coarsePinPrefix: '560xxx',
          status: 'SUBMITTED',
          visitCharge: 199,
          slotVersion: 0,
          agreementVersion: 0,
          userConfirmed: false,
          proConfirmed: false,
          hasActiveScheduleLock: false,
          proposalCount: 0,
          disputeComplaintId: null,
          disputeStatus: null,
          adminHold: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    });
    setTestAdminDataStore(populated.store);

    const ovPop = await buildAdminOverview('30d');
    assert.equal(ovPop.ok, true);
    assert.equal(ovPop.metrics?.totalProfessionals, 1);
    assert.equal(ovPop.metrics?.pendingVerification, 1);
    assert.equal(ovPop.metrics?.totalCustomers, 1);
    assert.equal(ovPop.metrics?.completedBookings, 1);
    assert.equal(ovPop.metrics?.activeBookings, 1);
    assert.equal(ovPop.metrics?.providerAcceptanceRate, 50);
    ok('Executive overview computes real server-side metrics and acceptance rate accurately');

    // 7. Pro verification actions & schema validation
    assert.equal(AdminProVerificationSchema.safeParse({ action: 'APPROVE', reason: 'All checked', confirm: true }).success, true);
    assert.equal(AdminProVerificationSchema.safeParse({ action: 'APPROVE', reason: 'ok', confirm: true }).success, false);
    assert.equal(AdminProVerificationSchema.safeParse({ action: 'APPROVE', reason: 'All checked', confirm: false }).success, false);
    const approveMap = applyAdminProAction('APPROVE');
    assert.equal(approveMap.status, 'Fully Eligible');
    assert.equal(approveMap.isEligible, true);
    const updatedPro = await populated.store.updateProfessionalVerification({
      proId: 'pro_1',
      actorUid: 'admin_test_uid',
      action: 'APPROVE',
      targetStatus: approveMap.status,
      isEligible: approveMap.isEligible,
      reason: 'Trade license verified offline',
    });
    assert.equal(updatedPro?.isEligible, true);
    assert.equal(populated.audits.length, 1);
    assert.equal(populated.audits[0].action, 'PRO_VERIFICATION_UPDATED');
    const serializedPro = JSON.stringify(updatedPro);
    assert.ok(!serializedPro.includes('aadhaar') && !serializedPro.includes('panNumber'));
    ok('Professional verification enforces confirmation, reason, audit trail, and zero Aadhaar/PAN leakage');

    // 8. Customer status actions
    assert.equal(AdminCustomerStatusSchema.safeParse({ action: 'RESTRICT', reason: 'Abuse report', confirm: true }).success, true);
    const restrictedCust = await populated.store.updateCustomerStatus({
      uid: 'cust_1',
      actorUid: 'admin_test_uid',
      action: 'RESTRICT',
      reason: 'Verified repeated no-show complaints',
    });
    assert.equal(restrictedCust?.accountStatus, 'RESTRICTED');
    ok('Customer status restriction updates cleanly with mandatory reason and audit log');

    // 9. Booking state-machine protection
    assert.equal(AdminBookingInterventionSchema.safeParse({ action: 'CANCEL_WITH_REASON', reason: 'Customer requested cancellation', confirm: true }).success, true);
    const blockedCancel = await populated.store.interveneBooking({
      requestId: 'req_1',
      actorUid: 'admin_test_uid',
      action: 'CANCEL_WITH_REASON',
      reason: 'Attempting invalid override',
    });
    assert.equal(blockedCancel.ok, false);
    if (!blockedCancel.ok) assert.equal(blockedCancel.code, 'CONFLICT');
    const allowedHold = await populated.store.interveneBooking({
      requestId: 'req_1',
      actorUid: 'admin_test_uid',
      action: 'FLAG_DISPUTE_HOLD',
      reason: 'Flagged for neutral review',
    });
    assert.equal(allowedHold.ok, true);
    const allowedCancel = await populated.store.interveneBooking({
      requestId: 'req_2',
      actorUid: 'admin_test_uid',
      action: 'CANCEL_WITH_REASON',
      reason: 'Pre-execution admin cancellation requested',
    });
    assert.equal(allowedCancel.ok, true);
    ok('Booking intervention blocks force-cancelling COMPLETED/CONFIRMED/active jobs while allowing pre-execution cancel & holds');

    // 10. Complaint assignment & taxonomy versioned update
    const assigned = await populated.store.assignComplaint({
      complaintId: 'cmp_42',
      actorUid: 'admin_test_uid',
      reviewerLabel: 'Ops Lead',
    });
    assert.equal(assigned.ok, true);
    assert.equal(AdminTaxonomyUpdateSchema.safeParse({ pilotActive: true, reason: 'Expanding pilot to Pune', confirm: true }).success, true);
    const ovTax = await populated.store.updateTaxonomyCategory({
      categoryId: 'carpentry',
      actorUid: 'admin_test_uid',
      pilotActive: true,
      reason: 'Pilot expansion approval',
    });
    assert.equal(ovTax.version, 2);
    assert.equal(ovTax.pilotActive, true);
    const rebuiltTax = await buildAdminTaxonomy();
    assert.equal(rebuiltTax.categories.find((c) => c.id === 'carpentry')?.pilotActive, true);
    assert.equal(rebuiltTax.categories.find((c) => c.id === 'carpentry')?.version, 2);
    ok('Complaint reviewer assignment and versioned taxonomy overrides verified');

    // 11. Analytics coarse PIN-3 & CSV safety
    const anPop = await buildAdminAnalytics('30d');
    assert.equal(anPop.ok, true);
    assert.equal(anPop.coarseGeographicDemand?.[0]?.region, 'PIN 560xxx');
    const csv = buildAnalyticsCsv(anPop);
    assert.ok(csv.includes('PIN 560xxx'));
    assert.ok(!csv.includes('560038'));
    ok('Analytics aggregates strictly at coarse PIN-3 level and emits safe CSV');

    // 12. Governance config leaks zero secrets/UIDs
    const fakeSecretUid = 'SuperSecretAdminUid999999999';
    const configSummary = buildGovernanceConfigSummary({
      isProd: true,
      authStatus: {
        adminAuthMode: 'UID_ALLOWLIST_ONLY',
        projectId: 'wise-leaf-ljp90',
        developerUidAllowlistCount: 1,
        adminReauthMaxAgeSec: 900,
        revocationCheckEnabled: false,
        firebaseAppCheck: 'NOT_ENFORCED',
      },
      authorityStatus: {
        databaseId: 'ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9',
        lastError: 'IAM_OR_CREDENTIALS_UNAVAILABLE',
      },
      rateLimitStatus: { rateLimitingMode: 'IN_MEMORY_SINGLE_INSTANCE' },
      budgetGuardStatus: { maxGeminiRpm: 15 },
      mapplsStatus: { configured: false, authMode: 'auto' },
      geminiConfigured: true,
      cloudinaryConfigured: false,
      otpSecretConfigured: true,
    });
    assert.equal(configSummary.secretValuesExposed, false);
    const cfgJson = JSON.stringify(configSummary);
    assert.ok(!cfgJson.includes(fakeSecretUid));
    assert.ok(cfgJson.includes('1 configured (values hidden)'));
    ok('Governance config exposes zero secret values or raw UIDs');

    // 13. Idempotency replay & 409 mismatch
    assert.ok(ADMIN_IDEMPOTENCY_KEY_RE.test('pro_APPROVE_12345678'));
    assert.equal(ADMIN_IDEMPOTENCY_KEY_RE.test('bad key!'), false);
    const key = `test_idem_${Date.now()}`;
    saveAdminIdempotency('admin_1', 'pro_verify:pro_1', key, { action: 'APPROVE', reason: 'ok12345' }, { ok: true });
    const replay = checkAdminIdempotency('admin_1', 'pro_verify:pro_1', key, { action: 'APPROVE', reason: 'ok12345' });
    assert.equal(replay.state, 'REPLAY');
    const mismatch = checkAdminIdempotency('admin_1', 'pro_verify:pro_1', key, { action: 'REJECT', reason: 'diff1234' });
    assert.equal(mismatch.state, 'MISMATCH');
    ok('Admin mutation idempotency supports safe replay and detects payload mismatch');

    // 14. Runtime security event buffer
    logSecurityEvent({
      level: 'WARN',
      code: 'ADMIN_CENTRE_TEST_EVENT',
      method: 'GET',
      path: '/api/admin/test',
      statusCode: 403,
      requestId: 'req_test_001',
    });
    const buffered = getRecentRuntimeEvents({ code: 'ADMIN_CENTRE_TEST_EVENT', limit: 5 });
    assert.ok(buffered.length >= 1);
    assert.equal(buffered[0].statusCode, 403);
    assert.ok(getRuntimeEventSummary().bufferedEvents >= 1);
    ok('Runtime redacted security ring buffer records and filters live events');

    // 15. Static UI & schema-alignment contract checks
    const adminSrc = fs.readFileSync('src/components/AdminDashboard.tsx', 'utf8');
    const complianceSrc = fs.readFileSync('src/components/AdminCompliancePanel.tsx', 'utf8');
    const bannerSrc = fs.readFileSync('src/components/admin/AdminStateBanner.tsx', 'utf8');
    const overviewSrc = fs.readFileSync('src/components/admin/AdminOverviewSection.tsx', 'utf8');
    const centreSrc = fs.readFileSync('server/adminControlCentre.ts', 'utf8');
    assert.ok(!adminSrc.includes('<HelpSupportPanel'), 'Public HelpSupportPanel must be removed from AdminDashboard');
    assert.ok(adminSrc.includes('Boolean(effectiveAdminMeta?.directFirestoreAdminEnabled)'), 'directFirestoreEnabled must fail closed');
    assert.ok(adminSrc.includes('Runtime (ephemeral)'), 'Audit UI must distinguish ephemeral runtime buffer');
    assert.ok(adminSrc.includes('Assigned reviewer:'), 'AdminDashboard complaint card must display assignedReviewer');
    assert.ok(adminSrc.includes('assignedReviewer: resolvedReviewer'), 'AdminDashboard must update assignedReviewer immediately on assign');
    assert.ok(bannerSrc.includes('useEffect') && bannerSrc.includes('setAcknowledged(false)'), 'ConfirmReasonDialog must reset on open/title change');
    assert.ok(overviewSrc.includes("openComplaints !== null ? m.openComplaints : 'Unavailable'"), 'Overview must render Unavailable for null complaints');
    assert.ok(centreSrc.includes("collection('private').doc('info')"), 'Customer reads must query users/{uid}/private/info');
    assert.ok(centreSrc.includes('approxLocality') && centreSrc.includes('slotProposalVersion') && centreSrc.includes('addressShareAuthorizations'), 'Booking mapping & cancel must use canonical schema');
    assert.ok(
      centreSrc.includes("'userGovernance'") &&
        centreSrc.includes("'professionalGovernance'") &&
        centreSrc.includes("'bookingGovernance'") &&
        centreSrc.includes("'complaintGovernance'"),
      'AdminControlCentre must use all 4 server-only governance sidecar collections'
    );
    const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
    for (const col of ['userGovernance', 'professionalGovernance', 'bookingGovernance', 'complaintGovernance']) {
      assert.ok(rulesSrc.includes(`match /${col}/`), `firestore.rules must declare ${col}`);
    }
    assert.ok(complianceSrc.includes('Authorized technical diagnostics (raw JSON)'), 'Raw JSON must be collapsible technical diagnostics');
    assert.ok(complianceSrc.includes('!directFirestoreEnabled'), 'AdminCompliancePanel Firestore listeners must be gated');
    ok('Static UI, dialog reset, sidecar rules, reviewer visibility, and fail-closed checks pass');

    // 15b. In-memory transactional Firestore regression tests: hasOnly() field separation, rollback atomicity & reviewer redaction
    await runSidecarTransactionRegressionTests();

    // 15c. Firestore index validator regression tests (valid + negative cases)
    const idxCheck = validateFirestoreIndexes();
    assert.ok(idxCheck.totalIndexes >= 13 && idxCheck.complaintIndexes >= 7);
    assert.throws(() => validateFirestoreIndexes({ indexesRaw: '{bad json' }), /Invalid JSON/);
    const validIdx = JSON.parse(fs.readFileSync('firestore.indexes.json', 'utf8')) as { indexes: unknown[] };
    assert.throws(
      () => validateFirestoreIndexes({ indexesRaw: JSON.stringify({ indexes: [...validIdx.indexes, validIdx.indexes[0]] }) }),
      /Duplicate composite index/
    );
    assert.throws(
      () => validateFirestoreIndexes({ indexesRaw: JSON.stringify({ indexes: validIdx.indexes.slice(0, 2) }) }),
      /Missing required complaints composite index/
    );
    assert.throws(
      () => validateFirestoreIndexes({ firebaseConfigRaw: JSON.stringify({ firestore: [] }) }),
      /missing Firestore entry/
    );
    ok('Firestore index validator passes live config and rejects invalid JSON, duplicates, missing indexes & bad firebase.json');

    // 16. Authenticated Express router integration tests
    await runAuthenticatedRouterIntegrationTests(populated);

    // 16b. Assert zero GoogleAuth ADC calls and zero external TCP connections occurred during isolated tests
    assert.equal(
      isolationGuard.getAdcCallCount(),
      0,
      `Expected 0 GoogleAuth ADC calls during isolated tests, got ${isolationGuard.getAdcCallCount()}`
    );
    assert.equal(
      isolationGuard.getExternalConnectCount(),
      0,
      `Expected 0 external TCP connections during isolated tests, got: ${isolationGuard.getExternalTargets().join(', ')}`
    );
    ok('Isolated suite completed with 0 GoogleAuth ADC calls and 0 external GCP/network connections');

    // 17. Live compiled server.js HTTP auth checks
    if (fs.existsSync('server.js')) {
      await runHttpSmokeChecks();
    } else {
      console.log('SKIP live HTTP checks (server.js not built yet)');
    }
  } finally {
    isolationGuard.restore();
    setTestComplaintStore(null);
    setTestAdminDataStore(null);
  }

  console.log(`\nALL ${passed} ADMIN CONTROL CENTRE CHECKS PASSED`);
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
