/**
 * Shared pure developer-administrator claim verification helpers.
 *
 * Security invariants:
 * - Zero personal email addresses or credentials are stored in source code or frontend bundles.
 * - Never trusts display names, form emails, client-side flags, localStorage values,
 *   or client-writable Firestore documents (such as `/admins/{uid}`).
 * - Client-side checks (`isAuthorizedAdminTokenClaims`) are purely UX gates; true
 *   enforcement ALWAYS occurs server-side (`server/auth.ts`: UID allowlist + verified
 *   Firebase ID token + custom claim + optional MFA + recent auth) and in `firestore.rules`.
 */
export interface AdminTokenClaimsInput {
  [key: string]: unknown;
  email?: unknown;
  email_verified?: unknown;
  admin?: unknown;
  developer?: unknown;
  auth_time?: unknown;
  firebase?: {
    sign_in_second_factor?: unknown;
    [key: string]: unknown;
  };
}

/**
 * Returns true ONLY if the server-issued Firebase ID token contains an explicit
 * boolean `admin: true` or `developer: true` custom claim.
 * Never elevates based on email, displayName, or client flags.
 */
export function isAuthorizedAdminTokenClaims(
  claims: AdminTokenClaimsInput | null | undefined
): boolean {
  if (!claims || typeof claims !== 'object') return false;
  return claims.admin === true || claims.developer === true;
}

/**
 * Checks whether the verified Firebase ID token indicates second-factor (MFA) sign-in.
 */
export function isAdminMfaVerified(claims: AdminTokenClaimsInput | null | undefined): boolean {
  if (!claims || typeof claims !== 'object') return false;
  const factor = claims.firebase?.sign_in_second_factor;
  return typeof factor === 'string' && factor.trim().length > 0;
}

/**
 * Checks whether `auth_time` (epoch seconds) falls within `maxAgeSec`.
 */
export function isAdminAuthFresh(
  claims: AdminTokenClaimsInput | null | undefined,
  maxAgeSec: number,
  nowEpochSec: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!claims || typeof claims !== 'object') return false;
  const authTime = claims.auth_time;
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime <= 0) {
    return false;
  }
  const age = nowEpochSec - authTime;
  return age >= -60 && age <= maxAgeSec;
}
