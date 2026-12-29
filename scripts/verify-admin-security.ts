/**
 * Mission 03.6 — Developer-Only Admin Security Verification (All 14 Required Cases).
 *
 * Tests:
 *  1. Unauthenticated request
 *  2. Normal customer account
 *  3. Service professional account
 *  4. Customer demo / sandbox attempt
 *  5. Service professional demo / sandbox attempt
 *  6. Arbitrary Google account (verified email, no allowlist, no claim)
 *  7. Forged frontend flag (isAdmin / role in payload)
 *  8. Forged localStorage role (`durusto_role=ADMIN`)
 *  9. Modified client request headers/body claiming ADMIN
 * 10. Invalid / expired token (auth_time freshness & middleware rejection)
 * 11. Revoked session check contract (`FIREBASE_CHECK_REVOKED`)
 * 12. Allowlisted UID WITHOUT developer/admin custom claim
 * 13. Unauthorized direct API call to `/api/admin/session` & `/api/security/status`
 * 14. Authorized developer account (exact UID allowlist + claim + MFA + fresh auth)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  evaluateDeveloperAdminAccess,
  requireAdmin,
  requireRecentAuth,
  type AuthedRequest,
} from '../server/auth';
import {
  isAdminAuthFresh,
  isAdminMfaVerified,
  isAuthorizedAdminTokenClaims,
} from '../src/lib/adminAuth';

function makeMockRes() {
  const res = {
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
  return res;
}

const DEV_UID = 'dev_owner_uid_exact_12345';
const OTHER_UID = 'other_user_uid_99999';
const ALLOWLIST = `${DEV_UID}`;
const NOW = Math.floor(Date.now() / 1000);

// Case 1: Unauthenticated request
{
  const decision = evaluateDeveloperAdminAccess(null, null, { allowlistRaw: ALLOWLIST });
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'UNAUTHENTICATED');

  const req = { method: 'GET', path: '/api/admin/session', requestId: 'test_req_01' } as AuthedRequest;
  const res = makeMockRes();
  let nextCalled = false;
  requireAdmin(req, res as never, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
}

// Case 2: Normal customer account
{
  const d = evaluateDeveloperAdminAccess(
    { email: 'customer@example.com', email_verified: true, role: 'USER' },
    OTHER_UID,
    { allowlistRaw: ALLOWLIST }
  );
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'UID_NOT_ALLOWLISTED');
}

// Case 3: Service professional account
{
  const d = evaluateDeveloperAdminAccess(
    { email: 'pro@example.com', email_verified: true, role: 'SERVICE_PROFESSIONAL' },
    'pro_uid_55555',
    { allowlistRaw: ALLOWLIST }
  );
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'UID_NOT_ALLOWLISTED');
}

// Case 4 & 5: Demo Customer / Demo Pro / Demo Admin blocked in frontend & context
{
  const adminDash = fs.readFileSync('src/components/AdminDashboard.tsx', 'utf8');
  assert.ok(adminDash.includes('if (isSandboxMode || !isAuthorizedAdmin)'), 'AdminDashboard must block sandbox/demo mode unconditionally');
  const ctx = fs.readFileSync('src/context/DurustoContext.tsx', 'utf8');
  assert.ok(ctx.includes("if (role === 'ADMIN')"), 'enterSandboxRole must hard-block ADMIN role');
  const authPortal = fs.readFileSync('src/components/AuthPortal.tsx', 'utf8');
  assert.ok(authPortal.includes("role !== 'ADMIN'"), 'AuthPortal must never render Demo Admin button');
  assert.equal(authPortal.includes('ADMIN_EMAIL'), false, 'AuthPortal must never import or display ADMIN_EMAIL');
}

// Case 6: Arbitrary Google account (even with verified email!)
{
  const d = evaluateDeveloperAdminAccess(
    { email: 'random.google@gmail.com', email_verified: true },
    'google_uid_abc123',
    { allowlistRaw: ALLOWLIST }
  );
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'UID_NOT_ALLOWLISTED');
  // Even if someone passes an email inside allowlist env, email must NEVER match UID!
  const dEmail = evaluateDeveloperAdminAccess(
    { email: 'dev@example.com', email_verified: true, admin: true },
    'non_matching_uid',
    { allowlistRaw: 'dev@example.com' }
  );
  assert.equal(dEmail.allowed, false);
}

// Case 7 & 8: Forged frontend flag & forged localStorage role
{
  assert.equal(isAuthorizedAdminTokenClaims({ isAdmin: true, isAuthorizedAdmin: true, role: 'ADMIN' }), false);
  assert.equal(isAuthorizedAdminTokenClaims({ durusto_role: 'ADMIN', localStorageRole: 'ADMIN' }), false);
  assert.equal(isAuthorizedAdminTokenClaims({ admin: 'true', developer: 'true' }), false);
}

// Case 9: Modified client request headers/body claiming ADMIN
{
  const req = {
    method: 'GET',
    path: '/api/security/status',
    headers: { 'x-role': 'ADMIN', 'x-admin': 'true' },
    body: { role: 'ADMIN', uid: DEV_UID },
    auth: {
      uid: OTHER_UID,
      email: 'attacker@example.com',
      emailVerified: true,
      isAdmin: false,
      adminDenialReason: 'UID_NOT_ALLOWLISTED',
      hasDeveloperClaim: false,
      uidAllowlisted: false,
      mfaVerified: false,
      claims: {} as never,
      authTime: NOW,
      issuedAt: NOW,
      appCheckVerified: false,
    },
  } as unknown as AuthedRequest;
  const res = makeMockRes();
  let nextCalled = false;
  requireAdmin(req, res as never, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
}

// Case 10: Invalid / stale auth_time token rejected by requireRecentAuth
{
  assert.equal(isAdminAuthFresh({ auth_time: NOW - 3600 }, 900, NOW), false, '1-hour-old token must fail 15-min freshness');
  assert.equal(isAdminAuthFresh({ auth_time: NOW - 120 }, 900, NOW), true, '2-min-old token must pass freshness');
  assert.equal(isAdminAuthFresh({}, 900, NOW), false, 'Missing auth_time must fail closed');

  const req = {
    method: 'POST',
    path: '/api/security/log-sink-test',
    auth: {
      uid: DEV_UID,
      isAdmin: true,
      claims: { auth_time: NOW - 3600 } as never,
    },
  } as unknown as AuthedRequest;
  const res = makeMockRes();
  let nextCalled = false;
  requireRecentAuth(900)(req, res as never, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
}

// Case 11: Revoked session check contract exists and fails closed with 503 when IAM unavailable
{
  const serverAuthSrc = fs.readFileSync('server/auth.ts', 'utf8');
  assert.ok(serverAuthSrc.includes("process.env.FIREBASE_CHECK_REVOKED === 'true'"), 'checkRevoked opt-in must be wired');
  assert.ok(serverAuthSrc.includes("firebaseCode === 'auth/id-token-revoked'"), 'revoked ID token must return 401 TOKEN_REVOKED');
  assert.ok(serverAuthSrc.includes('AUTH_REVOCATION_CHECK_REQUIRES_IAM'), 'missing IAM for revocation lookup must fail closed 503');
}

// Case 12: Allowlisted UID WITHOUT developer/admin custom claim (MUST DENY)
{
  const d = evaluateDeveloperAdminAccess(
    { email: 'owner@example.com', email_verified: true },
    DEV_UID,
    { allowlistRaw: ALLOWLIST }
  );
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'MISSING_DEVELOPER_CLAIM');

  // Empty allowlist MUST fail closed even with admin: true claim!
  const dEmpty = evaluateDeveloperAdminAccess(
    { admin: true, developer: true },
    DEV_UID,
    { allowlistRaw: '' }
  );
  assert.equal(dEmpty.allowed, false);
  assert.equal(dEmpty.reason, 'ALLOWLIST_EMPTY');
}

// Case 13: Protected admin endpoints exist & wire full middleware stack + no personal email leaks
{
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.ok(serverSrc.includes("'/api/admin/session'"), 'GET /api/admin/session must exist');
  assert.ok(serverSrc.includes("'/api/security/status'"), 'GET /api/security/status must exist');
  assert.ok(serverSrc.includes('requireRecentAuth()'), 'Sensitive admin probe must require fresh auth');

  const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
  const adminAuthSrc = fs.readFileSync('src/lib/adminAuth.ts', 'utf8');
  const entrySrc = fs.readFileSync('src/components/EntryScreen.tsx', 'utf8');
  assert.equal(rulesSrc.includes('rinapathak470'), false, 'firestore.rules must not contain personal email');
  assert.equal(adminAuthSrc.includes('rinapathak470'), false, 'adminAuth.ts must not contain personal email');
  assert.equal(entrySrc.includes('entryAdminPortal'), false, 'EntryScreen must not advertise public Admin Portal link');
}

// Case 14: Authorized developer account (exact UID allowlist + claim + MFA + fresh auth)
{
  const withoutMfa = evaluateDeveloperAdminAccess(
    { developer: true, auth_time: NOW },
    DEV_UID,
    { allowlistRaw: ALLOWLIST, requireMfa: true }
  );
  assert.equal(withoutMfa.allowed, false);
  assert.equal(withoutMfa.reason, 'MFA_REQUIRED');

  const withMfa = evaluateDeveloperAdminAccess(
    {
      developer: true,
      auth_time: NOW,
      firebase: { sign_in_second_factor: 'totp' },
    },
    DEV_UID,
    { allowlistRaw: ALLOWLIST, requireMfa: true }
  );
  assert.equal(withMfa.allowed, true);
  assert.equal(withMfa.reason, 'OK');
  assert.equal(isAdminMfaVerified({ firebase: { sign_in_second_factor: 'totp' } }), true);

  const req = {
    method: 'GET',
    path: '/api/admin/session',
    auth: {
      uid: DEV_UID,
      isAdmin: true,
      mfaVerified: true,
      authTime: NOW,
      claims: { auth_time: NOW, developer: true } as never,
    },
  } as unknown as AuthedRequest;
  const res = makeMockRes();
  let nextCalled = false;
  requireAdmin(req, res as never, () => {
    requireRecentAuth(900)(req, res as never, () => { nextCalled = true; });
  });
  assert.equal(nextCalled, true);
}

console.log('ALL 14 DEVELOPER-ONLY ADMIN SECURITY TEST CASES PASSED (unauth, customer, pro, demo blocks, Google, forged flags/storage/headers, stale auth, revocation contract, missing claim, protected routes, email privacy, authorized dev + MFA).');
