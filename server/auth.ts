/**
 * Firebase Admin ID-Token & App Check Verification Middleware (Fail-Closed).
 *
 * Security & IAM rules:
 * - Initializes `firebase-admin/app` guarded with `getApps()` using only `projectId`
 *   from `firebase-applet-config.json` — never requests, reads, or commits a service
 *   account private key.
 * - `verifyIdToken(token)` (without `checkRevoked=true`) requires NO IAM permissions
 *   and verifies Google-signed Firebase Auth JWTs cryptographically.
 * - `checkRevoked=true` is strictly opt-in via `FIREBASE_CHECK_REVOKED=true` because
 *   revocation lookups require IAM on a user-owned Firebase project.
 * - Never ships fake authentication, insecure production fallbacks, or App Check debug tokens.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { logSecurityEvent } from './security';
import {
  isAdminAuthFresh,
  isAdminMfaVerified,
  isAuthorizedAdminTokenClaims,
} from '../src/lib/adminAuth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type AdminAuthMode = 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';

export type AdminMfaStatus =
  | 'VERIFIED_ON_TOKEN'
  | 'UNAVAILABLE_STARTER_TIER'
  | 'REQUIRED_NOT_VERIFIED';

export type DeveloperAdminDenialReason =
  | 'OK'
  | 'UNAUTHENTICATED'
  | 'ALLOWLIST_EMPTY'
  | 'UID_NOT_ALLOWLISTED'
  | 'EMAIL_UNVERIFIED'
  | 'MISSING_DEVELOPER_CLAIM'
  | 'MFA_REQUIRED';

export interface DeveloperAdminDecision {
  allowed: boolean;
  reason: DeveloperAdminDenialReason;
  authMode: AdminAuthMode;
  uidAllowlisted: boolean;
  hasDeveloperClaim: boolean;
  mfaVerified: boolean;
  mfaStatus: AdminMfaStatus;
}

/**
 * Resolves the server-only admin authorization mode.
 * - Default (strict): `CLAIMS_AND_UID` (requires exact UID allowlist AND admin/developer custom claim).
 * - Billing-free opt-in: `UID_ALLOWLIST_ONLY` (requires exact UID allowlist, verified Firebase ID token,
 *   and `email_verified === true`; zero email matching, zero client trust, MFA reported honestly).
 */
export function getAdminAuthMode(rawEnv?: string): AdminAuthMode {
  const value = (rawEnv ?? process.env.ADMIN_AUTH_MODE ?? '').trim().toLowerCase();
  return value === 'uid_allowlist_only' ? 'UID_ALLOWLIST_ONLY' : 'CLAIMS_AND_UID';
}

export function getDeveloperAdminUidAllowlist(rawEnv?: string): Set<string> {
  const source = rawEnv ?? process.env.DEVELOPER_ADMIN_UIDS ?? process.env.ADMIN_ALLOWED_UIDS ?? '';
  const set = new Set<string>();
  for (const part of source.split(',')) {
    const clean = part.trim();
    if (clean.length >= 6 && clean.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(clean)) {
      set.add(clean);
    }
  }
  return set;
}

/**
 * Pure, deny-by-default developer admin evaluator.
 *
 * Strict mode (`CLAIMS_AND_UID`, default) requires:
 *   1. Verified Firebase UID present in exact `DEVELOPER_ADMIN_UIDS` allowlist
 *   2. Server-issued boolean custom claim (`admin === true || developer === true`)
 *   3. Second-factor MFA claim (`firebase.sign_in_second_factor`) when `REQUIRE_ADMIN_MFA=true`
 *
 * Billing-free Starter Tier mode (`ADMIN_AUTH_MODE=uid_allowlist_only`) requires:
 *   1. Verified Firebase UID present in exact `DEVELOPER_ADMIN_UIDS` allowlist
 *   2. Verified Firebase ID token with `email_verified === true` (defense-in-depth; NEVER matches email strings)
 *   3. Second-factor MFA claim when `REQUIRE_ADMIN_MFA=true`
 *
 * Never trusts email strings, display name, request headers, body fields, Firestore role docs, or localStorage.
 */
export function evaluateDeveloperAdminAccess(
  claims: Record<string, unknown> | null | undefined,
  uid: string | null | undefined,
  options?: { allowlistRaw?: string; requireMfa?: boolean; authMode?: AdminAuthMode }
): DeveloperAdminDecision {
  const authMode = options?.authMode ?? getAdminAuthMode();
  const requireMfa = options?.requireMfa ?? process.env.REQUIRE_ADMIN_MFA === 'true';

  if (
    !uid ||
    typeof uid !== 'string' ||
    !/^[a-zA-Z0-9_-]{6,128}$/.test(uid) ||
    !claims ||
    typeof claims !== 'object'
  ) {
    return {
      allowed: false,
      reason: 'UNAUTHENTICATED',
      authMode,
      uidAllowlisted: false,
      hasDeveloperClaim: false,
      mfaVerified: false,
      mfaStatus: requireMfa ? 'REQUIRED_NOT_VERIFIED' : authMode === 'UID_ALLOWLIST_ONLY' ? 'UNAVAILABLE_STARTER_TIER' : 'REQUIRED_NOT_VERIFIED',
    };
  }
  const allowlist = getDeveloperAdminUidAllowlist(options?.allowlistRaw);
  const uidAllowlisted = allowlist.has(uid);
  const hasDeveloperClaim = isAuthorizedAdminTokenClaims(claims);
  const mfaVerified = isAdminMfaVerified(claims);
  const mfaStatus: AdminMfaStatus = mfaVerified
    ? 'VERIFIED_ON_TOKEN'
    : requireMfa
      ? 'REQUIRED_NOT_VERIFIED'
      : authMode === 'UID_ALLOWLIST_ONLY'
        ? 'UNAVAILABLE_STARTER_TIER'
        : 'REQUIRED_NOT_VERIFIED';

  if (allowlist.size === 0) {
    return {
      allowed: false,
      reason: 'ALLOWLIST_EMPTY',
      authMode,
      uidAllowlisted: false,
      hasDeveloperClaim,
      mfaVerified,
      mfaStatus,
    };
  }
  if (!uidAllowlisted) {
    return {
      allowed: false,
      reason: 'UID_NOT_ALLOWLISTED',
      authMode,
      uidAllowlisted: false,
      hasDeveloperClaim,
      mfaVerified,
      mfaStatus,
    };
  }
  if (authMode === 'UID_ALLOWLIST_ONLY') {
    if (claims.email_verified !== true) {
      return {
        allowed: false,
        reason: 'EMAIL_UNVERIFIED',
        authMode,
        uidAllowlisted: true,
        hasDeveloperClaim,
        mfaVerified,
        mfaStatus,
      };
    }
  } else if (!hasDeveloperClaim) {
    return {
      allowed: false,
      reason: 'MISSING_DEVELOPER_CLAIM',
      authMode,
      uidAllowlisted: true,
      hasDeveloperClaim: false,
      mfaVerified,
      mfaStatus,
    };
  }
  if (requireMfa && !mfaVerified) {
    return {
      allowed: false,
      reason: 'MFA_REQUIRED',
      authMode,
      uidAllowlisted: true,
      hasDeveloperClaim,
      mfaVerified: false,
      mfaStatus: 'REQUIRED_NOT_VERIFIED',
    };
  }
  return {
    allowed: true,
    reason: 'OK',
    authMode,
    uidAllowlisted: true,
    hasDeveloperClaim,
    mfaVerified,
    mfaStatus,
  };
}

export interface VerifiedAuthContext {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  adminAuthMode: AdminAuthMode;
  adminDenialReason: DeveloperAdminDenialReason;
  hasDeveloperClaim: boolean;
  uidAllowlisted: boolean;
  mfaVerified: boolean;
  mfaStatus: AdminMfaStatus;
  revocationCheckEnabled: boolean;
  claims: DecodedIdToken;
  authTime: number;
  issuedAt: number;
  appCheckVerified: boolean;
}

export interface AuthedRequest extends Request {
  auth?: VerifiedAuthContext;
  requestId?: string;
}

interface AppletFirebaseConfig {
  projectId?: string;
  recaptchaSiteKey?: string;
}

function loadAppletFirebaseConfig(): AppletFirebaseConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '../firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as AppletFirebaseConfig;
        return parsed;
      }
    } catch {
      // continue checking fallback paths
    }
  }
  return {};
}

const appletConfig = loadAppletFirebaseConfig();
const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || appletConfig.projectId || '').trim();

let liveTokenVerifiedCount = 0;
let liveAppCheckVerifiedCount = 0;
let initError: string | null = null;
type AppCheckVerifierFn = (token: string) => Promise<void>;
let testAppCheckVerifier: AppCheckVerifierFn | null = null;

/**
 * Strictly for automated tests — never allowed when NODE_ENV === 'production'.
 */
export function setTestAppCheckVerifier(verifier: AppCheckVerifierFn | null): void {
  if (process.env.NODE_ENV === 'production' && verifier !== null) {
    throw new Error('TEST_APP_CHECK_VERIFIER_FORBIDDEN_IN_PRODUCTION');
  }
  testAppCheckVerifier = verifier;
}

export function classifyAppCheckError(err: unknown): {
  statusCode: 401 | 503;
  code: 'APP_CHECK_EXPIRED' | 'APP_CHECK_INVALID' | 'APP_CHECK_INFRA_UNAVAILABLE';
  reason: string;
} {
  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const msg = err instanceof Error ? err.message : '';
  const lower = `${rawCode} ${msg}`.toLowerCase();

  if (
    rawCode === 'app-check/internal-error' ||
    lower.includes('permission_denied') ||
    lower.includes('insufficient-permission') ||
    lower.includes('credential') ||
    lower.includes('jwks') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      statusCode: 503,
      code: 'APP_CHECK_INFRA_UNAVAILABLE',
      reason: rawCode || 'APP_CHECK_INFRA_ERROR',
    };
  }
  if (lower.includes('expired')) {
    return {
      statusCode: 401,
      code: 'APP_CHECK_EXPIRED',
      reason: rawCode || 'APP_CHECK_EXPIRED',
    };
  }
  return {
    statusCode: 401,
    code: 'APP_CHECK_INVALID',
    reason: rawCode || 'APP_CHECK_INVALID',
  };
}

function getAdminApp(): App | null {
  if (!PROJECT_ID) {
    initError = 'MISSING_PROJECT_ID';
    return null;
  }
  try {
    if (getApps().length > 0) {
      return getApp();
    }
    return initializeApp({ projectId: PROJECT_ID });
  } catch (err) {
    initError = err instanceof Error ? err.message : 'ADMIN_INIT_FAILED';
    return null;
  }
}

// Initialize eagerly at module load so startup status is accurate
getAdminApp();

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/);
  return match ? match[1] : null;
}

function extractAppCheckToken(req: Request): string | null {
  const raw = req.headers['x-firebase-appcheck'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  return trimmed;
}

function isTokenErrorCode(code: string): boolean {
  return (
    code === 'auth/id-token-expired' ||
    code === 'auth/id-token-revoked' ||
    code === 'auth/argument-error' ||
    code === 'auth/invalid-id-token' ||
    code === 'auth/user-disabled' ||
    code === 'auth/user-not-found'
  );
}

/**
 * Verifies the Firebase ID token from `Authorization: Bearer <token>`.
 * Strictly fails closed (`401` on missing/expired/invalid/revoked, `503` on infra failure).
 * Never derives UID or role from request body, query params, or custom headers.
 */
export async function verifyFirebaseIdToken(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const rawAuthHeader = req.headers.authorization;
  const token = extractBearerToken(req);

  if (!token) {
    logSecurityEvent({
      level: 'WARN',
      code: rawAuthHeader ? 'AUTH_MALFORMED_BEARER' : 'AUTH_MISSING_TOKEN',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 401,
    });
    res.status(401).json({
      code: rawAuthHeader ? 'INVALID_AUTH_HEADER' : 'AUTH_REQUIRED',
      error: 'A valid Firebase ID token is required.',
    });
    return;
  }

  const app = getAdminApp();
  if (!app) {
    logSecurityEvent({
      level: 'ERROR',
      code: 'AUTH_INFRA_UNAVAILABLE',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 503,
      meta: { reason: initError || 'NO_ADMIN_APP' },
    });
    res.status(503).json({
      code: 'AUTH_INFRA_UNAVAILABLE',
      error: 'Authentication verification service is temporarily unavailable.',
    });
    return;
  }

  const checkRevoked = process.env.FIREBASE_CHECK_REVOKED === 'true';

  try {
    const decoded = await getAuth(app).verifyIdToken(token, checkRevoked);
    const expectedIssuer = `https://securetoken.google.com/${PROJECT_ID}`;
    if (decoded.aud !== PROJECT_ID || decoded.iss !== expectedIssuer) {
      logSecurityEvent({
        level: 'WARN',
        code: 'AUTH_WRONG_PROJECT_TOKEN',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 401,
      });
      res.status(401).json({
        code: 'WRONG_PROJECT_TOKEN',
        error: 'Token audience or issuer does not match this project.',
      });
      return;
    }
    const email = typeof decoded.email === 'string' ? decoded.email.toLowerCase() : null;
    const emailVerified = decoded.email_verified === true;
    const adminDecision = evaluateDeveloperAdminAccess(decoded, decoded.uid);

    liveTokenVerifiedCount += 1;
    req.auth = {
      uid: decoded.uid,
      email,
      emailVerified,
      isAdmin: adminDecision.allowed,
      adminAuthMode: adminDecision.authMode,
      adminDenialReason: adminDecision.reason,
      hasDeveloperClaim: adminDecision.hasDeveloperClaim,
      uidAllowlisted: adminDecision.uidAllowlisted,
      mfaVerified: adminDecision.mfaVerified,
      mfaStatus: adminDecision.mfaStatus,
      revocationCheckEnabled: checkRevoked,
      claims: decoded,
      authTime: decoded.auth_time,
      issuedAt: decoded.iat,
      appCheckVerified: false,
    };
    next();
  } catch (err) {
    const firebaseCode =
      err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : '';

    if (firebaseCode === 'auth/id-token-expired') {
      logSecurityEvent({
        level: 'WARN',
        code: 'AUTH_EXPIRED_TOKEN',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 401,
      });
      res.status(401).json({
        code: 'TOKEN_EXPIRED',
        error: 'Session token has expired. Please sign in again.',
      });
      return;
    }

    if (firebaseCode === 'auth/id-token-revoked') {
      logSecurityEvent({
        level: 'WARN',
        code: 'AUTH_REVOKED_TOKEN',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 401,
      });
      res.status(401).json({
        code: 'TOKEN_REVOKED',
        error: 'Session token has been revoked. Please sign in again.',
      });
      return;
    }

    if (isTokenErrorCode(firebaseCode)) {
      logSecurityEvent({
        level: 'WARN',
        code: 'AUTH_INVALID_TOKEN',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 401,
        meta: { reason: firebaseCode },
      });
      res.status(401).json({
        code: 'INVALID_TOKEN',
        error: 'Invalid Firebase ID token.',
      });
      return;
    }

    // Check revocation/IAM or network errors — fail closed honestly with 503
    const errMsg = err instanceof Error ? err.message : '';
    if (
      checkRevoked &&
      (firebaseCode.includes('insufficient-permission') ||
        firebaseCode === 'auth/internal-error' ||
        errMsg.includes('PERMISSION_DENIED') ||
        errMsg.toLowerCase().includes('credential'))
    ) {
      logSecurityEvent({
        level: 'ERROR',
        code: 'AUTH_REVOCATION_CHECK_REQUIRES_IAM',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 503,
      });
      res.status(503).json({
        code: 'AUTH_REVOCATION_INFRA_UNAVAILABLE',
        error: 'Token revocation check requires IAM credentials that are not available.',
      });
      return;
    }

    logSecurityEvent({
      level: 'WARN',
      code: 'AUTH_VERIFY_FAILED',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 401,
      meta: { reason: firebaseCode || 'VERIFY_ERROR' },
    });
    res.status(401).json({
      code: 'INVALID_TOKEN',
      error: 'Unable to verify Firebase ID token.',
    });
  }
}

/**
 * Enforces strict deny-by-default developer administrator access:
 * exact Firebase UID allowlist + verified custom claim + optional MFA.
 * Never leaks allowlist contents, emails, or tokens in responses/logs.
 */
export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    });
    return;
  }
  if (!req.auth.isAdmin) {
    logSecurityEvent({
      level: 'WARN',
      code: 'ADMIN_ACCESS_DENIED',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 403,
      meta: {
        uid: req.auth.uid,
        authMode: req.auth.adminAuthMode,
        reason: req.auth.adminDenialReason,
      },
    });
    res.status(403).json({
      code: 'ADMIN_REQUIRED',
      error: 'Restricted developer administrator privileges are required.',
    });
    return;
  }
  next();
}

export const requireDeveloperAdmin = requireAdmin;

/**
 * Additional guard for highest-assurance routes that MUST require server-issued
 * custom claims (`admin: true` or `developer: true`) and cannot run in billing-free
 * UID-allowlist-only Starter Tier mode.
 */
export function requireStrongAdminClaims(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    });
    return;
  }
  if (!req.auth.isAdmin || !req.auth.hasDeveloperClaim) {
    logSecurityEvent({
      level: 'WARN',
      code: 'ADMIN_STRONG_CLAIM_REQUIRED',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 403,
      meta: {
        uid: req.auth.uid,
        authMode: req.auth.adminAuthMode,
        hasDeveloperClaim: req.auth.hasDeveloperClaim,
      },
    });
    res.status(403).json({
      code: 'ADMIN_CUSTOM_CLAIM_REQUIRED',
      error: 'This operation requires server-issued administrator custom claims.',
    });
    return;
  }
  next();
}

export function getAdminReauthMaxAgeSec(): number {
  const configured = Number(process.env.ADMIN_REAUTH_MAX_AGE_SEC);
  return Number.isFinite(configured) && configured >= 60 && configured <= 86400
    ? Math.floor(configured)
    : 900;
}

/**
 * Requires a fresh authentication (`auth_time` within `maxAgeSec`) for sensitive admin actions.
 */
export function requireRecentAuth(customMaxAgeSec?: number) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Authentication is required.',
      });
      return;
    }
    const maxAgeSec = customMaxAgeSec ?? getAdminReauthMaxAgeSec();
    if (!isAdminAuthFresh(req.auth.claims, maxAgeSec)) {
      logSecurityEvent({
        level: 'WARN',
        code: 'ADMIN_REAUTH_REQUIRED',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: 403,
        meta: { uid: req.auth.uid, maxAgeSec },
      });
      res.status(403).json({
        code: 'REAUTH_REQUIRED',
        error: 'Recent sign-in is required to perform this sensitive action.',
      });
      return;
    }
    next();
  };
}

/**
 * Verifies Firebase App Check (`X-Firebase-AppCheck`) when `FIREBASE_APP_CHECK_ENFORCED=true`.
 * Fails closed (`401` on missing/invalid, `503` on infra error).
 * Never accepts or ships debug tokens.
 */
export async function verifyAppCheck(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const enforced = process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';
  if (!enforced) {
    next();
    return;
  }

  const token = extractAppCheckToken(req);
  if (!token) {
    logSecurityEvent({
      level: 'WARN',
      code: 'APP_CHECK_MISSING_TOKEN',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 401,
    });
    res.status(401).json({
      code: 'APP_CHECK_REQUIRED',
      error: 'A valid Firebase App Check token is required.',
    });
    return;
  }

  const app = getAdminApp();
  if (!app) {
    res.status(503).json({
      code: 'APP_CHECK_INFRA_UNAVAILABLE',
      error: 'App Check verification service is temporarily unavailable.',
    });
    return;
  }

  try {
    if (testAppCheckVerifier) {
      await testAppCheckVerifier(token);
    } else {
      await getAppCheck(app).verifyToken(token);
    }
    liveAppCheckVerifiedCount += 1;
    if (req.auth) {
      req.auth.appCheckVerified = true;
    }
    next();
  } catch (err) {
    const classified = classifyAppCheckError(err);
    logSecurityEvent({
      level: classified.statusCode === 503 ? 'ERROR' : 'WARN',
      code:
        classified.code === 'APP_CHECK_INFRA_UNAVAILABLE'
          ? 'APP_CHECK_INFRA_ERROR'
          : classified.code === 'APP_CHECK_EXPIRED'
            ? 'APP_CHECK_EXPIRED_TOKEN'
            : 'APP_CHECK_INVALID_TOKEN',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: classified.statusCode,
      meta: { reason: classified.reason },
    });
    res.status(classified.statusCode).json({
      code: classified.code,
      error:
        classified.statusCode === 503
          ? 'App Check verification service is temporarily unavailable.'
          : classified.code === 'APP_CHECK_EXPIRED'
            ? 'Firebase App Check token has expired. Please refresh and retry.'
            : 'Invalid Firebase App Check token.',
    });
  }
}

/**
 * Honest server-side authentication & App Check readiness report (admin-only).
 */
export function getAuthSecurityStatus() {
  const appCheckEnforced = process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';
  const checkRevoked = process.env.FIREBASE_CHECK_REVOKED === 'true';
  const siteKeyConfigured = Boolean(
    (process.env.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim() ||
      (appletConfig.recaptchaSiteKey || '').trim()
  );

  const adminAuthMode = getAdminAuthMode();
  const requireMfa = process.env.REQUIRE_ADMIN_MFA === 'true';

  return {
    projectId: PROJECT_ID || 'NOT_CONFIGURED',
    firebaseAdminSdkInitialized: getApps().length > 0,
    firebaseAdminInitError: initError,
    firebaseAdminIdTokenVerification:
      getApps().length > 0
        ? liveTokenVerifiedCount > 0
          ? 'LIVE_VERIFIED_ACTIVE'
          : 'IMPLEMENTED_IAM_FREE_NOT_LIVE_VERIFIED'
        : 'NOT_INITIALIZED',
    revocationCheckMode: checkRevoked ? 'ENABLED_REQUIRES_IAM' : 'DISABLED_IAM_FREE_DEFAULT',
    revocationCheckEnabled: checkRevoked,
    adminAuthMode,
    billingFreeStarterTierMode: adminAuthMode === 'UID_ALLOWLIST_ONLY',
    directFirestoreAdminRequiresClaims: true,
    sessionStrategy: 'IN_MEMORY_BEARER_ID_TOKEN',
    developerUidAllowlistCount: getDeveloperAdminUidAllowlist().size,
    developerMfaRequired: requireMfa,
    developerMfaStatus: requireMfa
      ? 'REQUIRED_NOT_VERIFIED'
      : adminAuthMode === 'UID_ALLOWLIST_ONLY'
        ? 'UNAVAILABLE_STARTER_TIER'
        : 'OPTIONAL_NOT_VERIFIED',
    adminReauthMaxAgeSec: getAdminReauthMaxAgeSec(),
    adminEmailFallbackEnabled: false,
    demoAdminAccessAllowed: false,
    devAuthBypassAllowed: false,
    firebaseAppCheck: appCheckEnforced
      ? liveAppCheckVerifiedCount > 0
        ? 'ENFORCED_AND_LIVE_VERIFIED'
        : 'ENFORCED_NOT_LIVE_VERIFIED'
      : 'NOT_ENFORCED',
    appCheckSiteKeyConfigured: siteKeyConfigured,
    appCheckDebugTokenEnvPresent: Boolean((process.env.FIREBASE_APP_CHECK_DEBUG_TOKEN || '').trim()),
    debugTokensShipped: false,
    liveTokenVerifiedCount,
    liveAppCheckVerifiedCount,
  };
}
