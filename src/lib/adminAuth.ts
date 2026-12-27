/**
 * Shared pure admin authorization policy used by both the browser client
 * (`src/lib/firestoreService.ts`) and Express backend (`server/auth.ts`).
 *
 * Mirrors `isAdmin()` in `firestore.rules` exactly:
 *   (email_verified === true && email.toLowerCase() === ADMIN_EMAIL) || admin === true
 *
 * Never trusts client-writable Firestore documents (such as `/admins/{uid}`)
 * as an independent admin authority.
 */
export const ADMIN_EMAIL = 'rinapathak470@gmail.com';

export interface AdminTokenClaimsInput {
  [key: string]: unknown;
  email?: unknown;
  email_verified?: unknown;
  admin?: unknown;
}

export function isAuthorizedAdminTokenClaims(
  claims: AdminTokenClaimsInput | null | undefined
): boolean {
  if (!claims || typeof claims !== 'object') return false;
  if (claims.admin === true) return true;
  const emailVerified = claims.email_verified === true;
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  return emailVerified && email === ADMIN_EMAIL.toLowerCase();
}
