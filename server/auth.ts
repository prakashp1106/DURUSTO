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
import { ADMIN_EMAIL, isAuthorizedAdminTokenClaims } from '../src/lib/adminAuth';

export { ADMIN_EMAIL };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface VerifiedAuthContext {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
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
    const isAdmin = isAuthorizedAdminTokenClaims(decoded);

    liveTokenVerifiedCount += 1;
    req.auth = {
      uid: decoded.uid,
      email,
      emailVerified,
      isAdmin,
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
 * Enforces verified administrator privileges derived exclusively from server-verified claims.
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
      meta: { uid: req.auth.uid },
    });
    res.status(403).json({
      code: 'ADMIN_REQUIRED',
      error: 'Administrator privileges are required for this endpoint.',
    });
    return;
  }
  next();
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
