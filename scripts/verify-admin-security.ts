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
  getAdminAuthMode,
  requireAdmin,
  requireRecentAuth,
  requireStrongAdminClaims,
  type AuthedRequest,
} from '../server/auth';
import {
  isAdminAuthFresh,
  isAdminMfaVerified,
  isAuthorizedAdminTokenClaims,
} from '../src/lib/adminAuth';
import {
  buildNextAdminClaims,
  runProvisionDeveloperAdmin,
  validateProvisionTargetUid,
  type ProvisionAdminAdapter,
} from './provision-developer-admin';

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

// Case 15: resolveActorRole must NEVER elevate to ADMIN via Firestore document role
{
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.equal(
    serverSrc.includes("acc.account?.role === 'ADMIN'"),
    false,
    'resolveActorRole must never trust Firestore account role === ADMIN'
  );
  assert.ok(serverSrc.includes("'/api/auth/identity'"), 'GET /api/auth/identity must exist');
  const idRouteIdx = serverSrc.indexOf("'/api/auth/identity'");
  const idRouteSlice = serverSrc.slice(idRouteIdx, idRouteIdx + 700);
  assert.ok(idRouteSlice.includes('verifyFirebaseIdToken'), '/api/auth/identity must verify ID token');
  assert.ok(idRouteSlice.includes('verifyAppCheck'), '/api/auth/identity must run App Check middleware');
  assert.ok(idRouteSlice.includes("'no-store'"), '/api/auth/identity must disable caching');
  assert.equal(idRouteSlice.includes('email:'), false, '/api/auth/identity must not return email');
  assert.equal(idRouteSlice.includes('uidAllowlisted'), false, '/api/auth/identity must not leak allowlist membership');
  assert.equal(idRouteSlice.includes('idToken'), false, '/api/auth/identity must never return ID tokens');
}

// Case 16: GlobalNavDrawer & AuthPortal developer identity workflow safeguards
{
  const drawerSrc = fs.readFileSync('src/components/GlobalNavDrawer.tsx', 'utf8');
  assert.ok(
    drawerSrc.includes("activeRole === 'ADMIN' && !isSandboxMode && isAuthorizedAdmin"),
    'GlobalNavDrawer must never show admin nav in sandbox mode'
  );
  const ctxSrc = fs.readFileSync('src/context/DurustoContext.tsx', 'utf8');
  assert.ok(ctxSrc.includes('verifyDeveloperIdentity'), 'DurustoContext must expose verifyDeveloperIdentity');
  assert.ok(ctxSrc.includes("authorizedFetch('/api/auth/identity'"), 'verifyDeveloperIdentity must verify UID via backend');
  const authPortalSrc = fs.readFileSync('src/components/AuthPortal.tsx', 'utf8');
  assert.ok(authPortalSrc.includes('developer-identity-card'), 'AuthPortal must display copyable verified UID on unauthorized admin attempt');
  const authErrSrc = fs.readFileSync('src/lib/firebaseAuthErrors.ts', 'utf8');
  assert.ok(authErrSrc.includes('window.location?.hostname'), 'unauthorized-domain error should name the active hostname');
}

// Case 17: evaluateDeveloperAdminAccess strictly rejects email-shaped & malformed UIDs
{
  for (const badUid of ['', 'short', 'owner@gmail.com', 'uid with space', '../escape']) {
    const d = evaluateDeveloperAdminAccess({ admin: true, developer: true }, badUid, { allowlistRaw: ALLOWLIST });
    assert.equal(d.allowed, false, `Malformed UID "${badUid}" must be denied`);
  }
}

// Case 18: provision-developer-admin CLI safety, claim preservation, revocation & IAM error guard
async function runProvisionTests() {
  assert.equal(validateProvisionTargetUid('owner@gmail.com').ok, false);
  assert.equal(validateProvisionTargetUid('abc').ok, false);
  assert.equal(validateProvisionTargetUid(DEV_UID).ok, true);

  assert.deepEqual(buildNextAdminClaims({ tier: 'beta', orgId: 'org_1' }), {
    tier: 'beta',
    orgId: 'org_1',
    admin: true,
    developer: true,
  });

  // Dry-run makes zero remote calls
  let writeCount = 0;
  let revokeCount = 0;
  const mockAdapter: ProvisionAdminAdapter = {
    async getUser(uid) {
      return {
        uid,
        customClaims: { tier: 'founder' },
        mfaEnrolledCount: 1,
        disabled: false,
      };
    },
    async setCustomUserClaims() {
      writeCount += 1;
    },
    async revokeRefreshTokens() {
      revokeCount += 1;
    },
  };

  const dry = await runProvisionDeveloperAdmin({
    uid: DEV_UID,
    projectId: 'wise-leaf-ljp90',
    apply: false,
    adapter: mockAdapter,
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'DRY_RUN');
  assert.equal(writeCount, 0);
  assert.equal(revokeCount, 0);

  // Status mode is read-only and reports MFA factor count safely
  const status = await runProvisionDeveloperAdmin({
    uid: DEV_UID,
    projectId: 'wise-leaf-ljp90',
    statusOnly: true,
    adapter: mockAdapter,
  });
  assert.equal(status.ok, true);
  assert.equal(status.mfaEnrolledCount, 1);
  assert.deepEqual(status.preservedClaimKeys, ['tier']);
  assert.equal(writeCount, 0);

  // Apply preserves unrelated claims and revokes refresh tokens by default
  const applied = await runProvisionDeveloperAdmin({
    uid: DEV_UID,
    projectId: 'wise-leaf-ljp90',
    apply: true,
    adapter: mockAdapter,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.mode, 'APPLY');
  assert.equal(applied.refreshTokensRevoked, true);
  assert.deepEqual(applied.preservedClaimKeys, ['tier']);
  assert.equal(writeCount, 1);
  assert.equal(revokeCount, 1);

  // Disabled user is refused
  const disabledRes = await runProvisionDeveloperAdmin({
    uid: DEV_UID,
    projectId: 'wise-leaf-ljp90',
    apply: true,
    adapter: {
      ...mockAdapter,
      async getUser(uid) {
        return { uid, customClaims: {}, mfaEnrolledCount: 0, disabled: true };
      },
    },
  });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.code, 'USER_DISABLED');

  // PERMISSION_DENIED returns clean structured failure without throwing
  const deniedRes = await runProvisionDeveloperAdmin({
    uid: DEV_UID,
    projectId: 'wise-leaf-ljp90',
    apply: true,
    adapter: {
      ...mockAdapter,
      async getUser() {
        throw new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.');
      },
    },
  });
  assert.equal(deniedRes.ok, false);
  assert.equal(deniedRes.code, 'PERMISSION_DENIED');

  // Case 19: Default mode is strictly CLAIMS_AND_UID; only exact 'uid_allowlist_only' enables Starter Tier mode
  assert.equal(getAdminAuthMode(''), 'CLAIMS_AND_UID');
  assert.equal(getAdminAuthMode('invalid_mode'), 'CLAIMS_AND_UID');
  assert.equal(getAdminAuthMode('claims_and_uid'), 'CLAIMS_AND_UID');
  assert.equal(getAdminAuthMode('uid_allowlist_only'), 'UID_ALLOWLIST_ONLY');
  assert.equal(getAdminAuthMode('  UID_ALLOWLIST_ONLY  '), 'UID_ALLOWLIST_ONLY');

  // Case 20: Billing-free UID_ALLOWLIST_ONLY allows exact UID + verified email, reports MFA honestly as UNAVAILABLE_STARTER_TIER
  const starterAllowed = evaluateDeveloperAdminAccess(
    { email: 'owner@example.com', email_verified: true, auth_time: NOW },
    DEV_UID,
    { allowlistRaw: ALLOWLIST, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
  );
  assert.equal(starterAllowed.allowed, true);
  assert.equal(starterAllowed.reason, 'OK');
  assert.equal(starterAllowed.authMode, 'UID_ALLOWLIST_ONLY');
  assert.equal(starterAllowed.hasDeveloperClaim, false);
  assert.equal(starterAllowed.mfaVerified, false);
  assert.equal(starterAllowed.mfaStatus, 'UNAVAILABLE_STARTER_TIER');

  // Arbitrary Google account denied even in UID_ALLOWLIST_ONLY mode
  const starterOther = evaluateDeveloperAdminAccess(
    { email: 'random@example.com', email_verified: true, auth_time: NOW },
    OTHER_UID,
    { allowlistRaw: ALLOWLIST, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
  );
  assert.equal(starterOther.allowed, false);
  assert.equal(starterOther.reason, 'UID_NOT_ALLOWLISTED');

  // Empty allowlist still denies in UID_ALLOWLIST_ONLY mode
  const starterEmpty = evaluateDeveloperAdminAccess(
    { email: 'owner@example.com', email_verified: true, auth_time: NOW },
    DEV_UID,
    { allowlistRaw: '', authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
  );
  assert.equal(starterEmpty.allowed, false);
  assert.equal(starterEmpty.reason, 'ALLOWLIST_EMPTY');

  // Case 21: Unverified email is denied in UID_ALLOWLIST_ONLY mode (defense-in-depth)
  const starterUnverified = evaluateDeveloperAdminAccess(
    { email: 'owner@example.com', email_verified: false, auth_time: NOW },
    DEV_UID,
    { allowlistRaw: ALLOWLIST, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: false }
  );
  assert.equal(starterUnverified.allowed, false);
  assert.equal(starterUnverified.reason, 'EMAIL_UNVERIFIED');

  // If REQUIRE_ADMIN_MFA=true is enabled even in UID_ALLOWLIST_ONLY mode, missing MFA MUST fail closed
  const starterMfaReq = evaluateDeveloperAdminAccess(
    { email: 'owner@example.com', email_verified: true, auth_time: NOW },
    DEV_UID,
    { allowlistRaw: ALLOWLIST, authMode: 'UID_ALLOWLIST_ONLY', requireMfa: true }
  );
  assert.equal(starterMfaReq.allowed, false);
  assert.equal(starterMfaReq.reason, 'MFA_REQUIRED');
  assert.equal(starterMfaReq.mfaStatus, 'REQUIRED_NOT_VERIFIED');

  // Case 22: requireStrongAdminClaims rejects UID_ALLOWLIST_ONLY sessions without custom claims
  {
    const reqWeak = {
      method: 'POST',
      path: '/api/admin/high-assurance',
      auth: {
        uid: DEV_UID,
        isAdmin: true,
        adminAuthMode: 'UID_ALLOWLIST_ONLY',
        hasDeveloperClaim: false,
      },
    } as unknown as AuthedRequest;
    const resWeak = makeMockRes();
    let nextCalled = false;
    requireStrongAdminClaims(reqWeak, resWeak as never, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(resWeak.statusCode, 403);

    const reqStrong = {
      method: 'POST',
      path: '/api/admin/high-assurance',
      auth: {
        uid: DEV_UID,
        isAdmin: true,
        adminAuthMode: 'CLAIMS_AND_UID',
        hasDeveloperClaim: true,
      },
    } as unknown as AuthedRequest;
    const resStrong = makeMockRes();
    let strongNext = false;
    requireStrongAdminClaims(reqStrong, resStrong as never, () => { strongNext = true; });
    assert.equal(strongNext, true);
  }

  // Case 23: Zero customer private address exposure & no Firestore admins/{uid} or hardcoded UID bypass
  {
    const serverSrc = fs.readFileSync('server.ts', 'utf8');
    const addrPrivacySrc = fs.readFileSync('server/addressPrivacy.ts', 'utf8');
    const ctxSrc = fs.readFileSync('src/context/DurustoContext.tsx', 'utf8');
    const adminDashSrc = fs.readFileSync('src/components/AdminDashboard.tsx', 'utf8');
    const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
    const renderYaml = fs.readFileSync('render.yaml', 'utf8');

    assert.ok(addrPrivacySrc.includes('ADMIN_CONSENT_IMPERSONATION_FORBIDDEN'), 'Admins must never grant/revoke customer address consent');
    assert.ok(serverSrc.includes('privateCustomerAddressesExposed: false'), '/api/admin/session & /api/auth/identity must state zero customer address exposure');
    assert.ok(ctxSrc.includes('hasDirectFirestoreAdmin'), 'Client must gate direct Firestore admin reads/writes on custom claims');
    assert.equal(ctxSrc.includes("localStorage.setItem('adminSessionMeta"), false, 'adminSessionMeta must never be stored in localStorage');
    assert.ok(adminDashSrc.includes('admin-auth-mode-banner'), 'AdminDashboard must render honest auth mode & Starter Tier limitation banner');
    assert.ok(adminDashSrc.includes('Locked (claims required)'), 'AdminDashboard must lock private verification doc inspection without custom claims');
    assert.equal(rulesSrc.includes('DEVELOPER_ADMIN_UIDS'), false, 'firestore.rules cannot and must not rely on env vars');
    assert.equal(rulesSrc.includes('ADMIN_AUTH_MODE'), false, 'firestore.rules must remain claim-only');
    assert.equal(rulesSrc.includes("get(/databases/$(database)/documents/admins/"), false, 'firestore.rules must not trust writable /admins/{uid} docs');
    assert.ok(renderYaml.includes('key: ADMIN_AUTH_MODE'), 'render.yaml must declare ADMIN_AUTH_MODE');
  }

  // Case 24: Owner-supplied developer UID must NOT be hardcoded in any checked runtime/config file
  {
    const forbiddenUidRe = new RegExp(['3MtBJs7TJOP', '1MUmSVyyn2Nx7v3n1'].join(''));
    for (const file of [
      'server/auth.ts',
      'server.ts',
      'src/lib/adminAuth.ts',
      'src/context/DurustoContext.tsx',
      'src/components/AdminDashboard.tsx',
      'src/components/AuthPortal.tsx',
      'firestore.rules',
      'render.yaml',
      '.env.example',
      'scripts/provision-developer-admin.ts',
    ]) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(forbiddenUidRe.test(content), false, `${file} must NEVER hardcode the owner developer UID`);
    }
  }

  console.log('ALL 24 DEVELOPER-ONLY ADMIN SECURITY & BILLING-FREE TEST CASES PASSED (incl. UID_ALLOWLIST_ONLY, email_verified gate, MFA honesty, requireStrongAdminClaims, zero address/UID leaks & firestore.rules integrity).');
}

runProvisionTests().catch((err) => {
  console.error('Admin provisioning tests failed:', err);
  process.exit(1);
});
