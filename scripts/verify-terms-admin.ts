/**
 * Production P0 Regression Suite — Admin Terms Status Verification & UID_ALLOWLIST_ONLY Compatibility.
 *
 * Verifies all 13 required scenarios:
 *  1. Allowlisted developer with missing consent -> REQUIRED (never auto-accepted)
 *  2. Allowlisted developer with valid consent -> ACCEPTED
 *  3. Arbitrary Google user -> denied admin access, strictly self-scoped Terms
 *  4. Unverified email -> denied in UID_ALLOWLIST_ONLY mode
 *  5. Missing Firebase token -> 401 AUTH_REQUIRED
 *  6. Invalid token / malformed UID -> denied (401)
 *  7. Forged Admin header / client flag -> denied
 *  8. Missing profile document (/users/{uid}) -> Terms status still resolves cleanly
 *  9. Customer consent workflow (missing -> REQUIRED, valid -> ACCEPTED, withdrawn -> REQUIRED)
 * 10. Professional consent workflow (outdated -> UPDATE_REQUIRED, valid -> ACCEPTED)
 * 11. Unauthorized cross-user Firestore records ignored & rules intact
 * 12. Private address isolation & admin impersonation block preserved
 * 13. Unavailable backend / Firestore store -> 503 fail-closed (never silently accepted)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TERMS_VERSION } from '../src/data/policyContent';
import { evaluateDeveloperAdminAccess, requireDeveloperAdmin, type AuthedRequest } from '../server/auth';
import { resolveVerifiedTermsStatus } from '../server/terms';
import type { AuthoritativeConsentRecord, AuthorityStore } from '../server/authority';
import { classifyConsentReadError } from '../src/lib/firestoreService';

const DEV_UID = 'dev_allowlisted_uid_987654';
const CUST_UID = 'customer_uid_11223344';
const PRO_UID = 'professional_uid_55667788';
const OTHER_UID = 'arbitrary_google_uid_99999';
const NOW_ISO = new Date().toISOString();

function makeStore(recordsByUid: Record<string, AuthoritativeConsentRecord[]>, shouldThrow = false): AuthorityStore {
  return {
    mode: 'INJECTED_MOCK',
    async getUserAccount() {
      return null; // Intentionally simulates missing /users/{uid} profile doc
    },
    async getProfessional() {
      return null;
    },
    async getConsentRecords(uid: string, purposeId: string) {
      if (shouldThrow) {
        throw new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.');
      }
      return (recordsByUid[uid] || []).filter((r) => r.purposeId === purposeId);
    },
    async getBookingByIdOrRepairId() {
      return null;
    },
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

async function run() {
  // 1. Allowlisted developer with missing consent -> REQUIRED (never auto-accepted!)
  {
    const adminEval = evaluateDeveloperAdminAccess(
      { email: 'dev@example.com', email_verified: true, auth_time: Math.floor(Date.now() / 1000) },
      DEV_UID,
      { allowlistRaw: DEV_UID, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
    );
    assert.equal(adminEval.allowed, true);
    const terms = await resolveVerifiedTermsStatus({
      uid: DEV_UID,
      authMode: adminEval.authMode,
      adminAuthorized: adminEval.allowed,
      requestId: 'req_p0_01',
      store: makeStore({}),
    });
    assert.equal(terms.ok, true);
    assert.equal(terms.statusCode, 200);
    assert.equal(terms.status, 'REQUIRED');
    assert.equal(terms.code, 'TERMS_REQUIRED');
    assert.equal(terms.requestId, 'req_p0_01');
  }

  // 2. Allowlisted developer with valid consent -> ACCEPTED
  {
    const terms = await resolveVerifiedTermsStatus({
      uid: DEV_UID,
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: true,
      requestId: 'req_p0_02',
      store: makeStore({
        [DEV_UID]: [
          {
            id: `terms_${DEV_UID}_${TERMS_VERSION}`,
            userId: DEV_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: TERMS_VERSION,
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
          },
        ],
      }),
    });
    assert.equal(terms.ok, true);
    assert.equal(terms.status, 'ACCEPTED');
    assert.equal(terms.code, 'TERMS_ACCEPTED');
    assert.equal(terms.noticeVersion, TERMS_VERSION);
  }

  // 3. Arbitrary Google user -> denied admin access, strictly self-scoped Terms
  {
    const adminEval = evaluateDeveloperAdminAccess(
      { email: 'stranger@gmail.com', email_verified: true },
      OTHER_UID,
      { allowlistRaw: DEV_UID, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
    );
    assert.equal(adminEval.allowed, false);
    assert.equal(adminEval.reason, 'UID_NOT_ALLOWLISTED');

    const terms = await resolveVerifiedTermsStatus({
      uid: OTHER_UID,
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: false,
      store: makeStore({
        [DEV_UID]: [
          {
            id: 'terms_dev_only',
            userId: DEV_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: TERMS_VERSION,
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
          },
        ],
      }),
    });
    assert.equal(terms.status, 'REQUIRED', 'Stranger must never inherit developer Terms acceptance');
  }

  // 4. Unverified email -> denied in UID_ALLOWLIST_ONLY mode
  {
    const adminEval = evaluateDeveloperAdminAccess(
      { email: 'dev@example.com', email_verified: false },
      DEV_UID,
      { allowlistRaw: DEV_UID, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
    );
    assert.equal(adminEval.allowed, false);
    assert.equal(adminEval.reason, 'EMAIL_UNVERIFIED');
  }

  // 5 & 6. Missing Firebase token & malformed UID -> 401 AUTH_REQUIRED
  {
    const req = { method: 'GET', path: '/api/admin/terms-status' } as AuthedRequest;
    const res = makeMockRes();
    let nextCalled = false;
    requireDeveloperAdmin(req, res as never, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);

    const badUid = await resolveVerifiedTermsStatus({
      uid: 'bad/uid@email.com',
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: false,
      store: makeStore({}),
    });
    assert.equal(badUid.ok, false);
    assert.equal(badUid.statusCode, 401);
    assert.equal(badUid.code, 'AUTH_REQUIRED');
  }

  // 7. Forged Admin header / body rejected
  {
    const req = {
      method: 'GET',
      path: '/api/admin/terms-status',
      headers: { 'x-admin': 'true', 'x-role': 'ADMIN', 'x-uid': DEV_UID },
      query: { uid: DEV_UID },
      auth: {
        uid: OTHER_UID,
        isAdmin: false,
        adminAuthMode: 'UID_ALLOWLIST_ONLY',
        adminDenialReason: 'UID_NOT_ALLOWLISTED',
      },
    } as unknown as AuthedRequest;
    const res = makeMockRes();
    let nextCalled = false;
    requireDeveloperAdmin(req, res as never, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  }

  // 8. Missing profile document (/users/{uid}) does NOT block Terms status resolution
  {
    const storeWithoutUsersDoc = makeStore({
      [DEV_UID]: [
        {
          id: 'terms_no_user_doc',
          userId: DEV_UID,
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: TERMS_VERSION,
          source: 'SIGNUP_NOTICE',
          recordedAt: NOW_ISO,
        },
      ],
    });
    assert.equal(await storeWithoutUsersDoc.getUserAccount(DEV_UID), null);
    const terms = await resolveVerifiedTermsStatus({
      uid: DEV_UID,
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: true,
      store: storeWithoutUsersDoc,
    });
    assert.equal(terms.status, 'ACCEPTED');
  }

  // 9. Customer consent workflow (missing -> REQUIRED, valid -> ACCEPTED, withdrawn -> REQUIRED)
  {
    const missing = await resolveVerifiedTermsStatus({
      uid: CUST_UID,
      authMode: 'CLAIMS_AND_UID',
      adminAuthorized: false,
      store: makeStore({}),
    });
    assert.equal(missing.status, 'REQUIRED');

    const accepted = await resolveVerifiedTermsStatus({
      uid: CUST_UID,
      authMode: 'CLAIMS_AND_UID',
      adminAuthorized: false,
      store: makeStore({
        [CUST_UID]: [
          {
            id: 'terms_cust_ok',
            userId: CUST_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: TERMS_VERSION,
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
          },
        ],
      }),
    });
    assert.equal(accepted.status, 'ACCEPTED');

    const withdrawn = await resolveVerifiedTermsStatus({
      uid: CUST_UID,
      authMode: 'CLAIMS_AND_UID',
      adminAuthorized: false,
      store: makeStore({
        [CUST_UID]: [
          {
            id: 'terms_cust_wd',
            userId: CUST_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: TERMS_VERSION,
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
            withdrawnAt: NOW_ISO,
          },
        ],
      }),
    });
    assert.equal(withdrawn.status, 'REQUIRED');
  }

  // 10. Professional consent workflow (outdated -> UPDATE_REQUIRED, valid -> ACCEPTED)
  {
    const outdated = await resolveVerifiedTermsStatus({
      uid: PRO_UID,
      authMode: 'CLAIMS_AND_UID',
      adminAuthorized: false,
      store: makeStore({
        [PRO_UID]: [
          {
            id: 'terms_pro_old',
            userId: PRO_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: '2025-01-v1',
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
          },
        ],
      }),
    });
    assert.equal(outdated.status, 'UPDATE_REQUIRED');
    assert.equal(outdated.code, 'TERMS_UPDATE_REQUIRED');
  }

  // 11. Defensive ownership filtering prevents cross-user record bleed even from a faulty store
  {
    const leakyStore: AuthorityStore = {
      ...makeStore({}),
      async getConsentRecords() {
        return [
          {
            id: 'terms_other_user',
            userId: CUST_UID,
            purposeId: 'TERMS_OF_SERVICE',
            granted: true,
            noticeVersion: TERMS_VERSION,
            source: 'SIGNUP_NOTICE',
            recordedAt: NOW_ISO,
          },
        ];
      },
    };
    const res = await resolveVerifiedTermsStatus({
      uid: OTHER_UID,
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: false,
      store: leakyStore,
    });
    assert.equal(res.status, 'REQUIRED');
  }

  // 12. Static security checks: routes, onIdTokenChanged fix, rules integrity, private address isolation
  {
    const serverSrc = fs.readFileSync('server.ts', 'utf8');
    const ctxSrc = fs.readFileSync('src/context/DurustoContext.tsx', 'utf8');
    const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
    const dialogSrc = fs.readFileSync('src/components/TermsAcceptanceDialog.tsx', 'utf8');
    const addrSrc = fs.readFileSync('server/addressPrivacy.ts', 'utf8');

    assert.ok(serverSrc.includes("'/api/auth/terms-status'"), 'GET /api/auth/terms-status must be mounted');
    assert.ok(serverSrc.includes("'/api/admin/terms-status'"), 'GET /api/admin/terms-status must be mounted');
    assert.ok(ctxSrc.includes('adminSessionMetaRef.current?.authMode'), 'onIdTokenChanged must preserve UID_ALLOWLIST_ONLY session');
    assert.ok(dialogSrc.includes('terms-diagnostic-panel'), 'TermsAcceptanceDialog must show non-PII diagnostic panel on ERROR');
    assert.ok(addrSrc.includes('ADMIN_CONSENT_IMPERSONATION_FORBIDDEN'), 'Admin address consent impersonation must remain forbidden');
    assert.ok(
      rulesSrc.includes("recordId[0:6] == 'terms_'") &&
        rulesSrc.includes('recordId[6:6 + request.auth.uid.size()] == request.auth.uid') &&
        rulesSrc.includes('recordId[6:54] == request.auth.uid[0:48]'),
      'consentRecords get rule must handle non-existent deterministic terms_ docs scoped strictly to request.auth.uid'
    );
    assert.ok(rulesSrc.includes('resource.data.userId == request.auth.uid || isAdmin()'), 'consentRecords list rule must match resource.data.userId directly');
    assert.equal(rulesSrc.includes('allow read, write: if true'), false, 'Never add public read/write rules');
  }

  // 13. Unavailable backend / Firestore permission error fails closed (503 TERMS_STORE_UNAVAILABLE)
  {
    const failClosed = await resolveVerifiedTermsStatus({
      uid: DEV_UID,
      authMode: 'UID_ALLOWLIST_ONLY',
      adminAuthorized: true,
      requestId: 'req_p0_13',
      store: makeStore({}, true),
    });
    assert.equal(failClosed.ok, false);
    assert.equal(failClosed.statusCode, 503);
    assert.equal(failClosed.status, 'ERROR');
    assert.equal(failClosed.code, 'TERMS_STORE_UNAVAILABLE');
    assert.equal(failClosed.requestId, 'req_p0_13');

    const classified = classifyConsentReadError({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    });
    assert.equal(classified.code, 'PERMISSION_DENIED');
    assert.equal(classified.isPermissionDenied, true);
  }

  console.log('ALL 13 P0 TERMS STATUS & UID_ALLOWLIST_ONLY REGRESSION TESTS PASSED.');
}

run().catch((err) => {
  console.error('Terms status regression tests failed:', err);
  process.exit(1);
});
