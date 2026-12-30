/**
 * Pure, unit-testable Firebase Authentication error mapping and helper metadata.
 * Keeps live error messaging honest, actionable, and free of fake fallback claims.
 */

export const FIREBASE_CONSOLE_EMAIL_AUTH_URL =
  'https://console.firebase.google.com/project/wise-leaf-ljp90/authentication/providers';

export const FIREBASE_CONSOLE_AUTH_PATH =
  'Firebase Console -> Project "wise-leaf-ljp90" -> Authentication -> Sign-in method -> Email/Password -> Enable';

export interface MappedAuthError {
  code: string;
  message: string;
  actionRequired?: string;
}

export function extractFirebaseAuthCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'unknown';
  const rec = err as { code?: unknown; message?: unknown };
  if (typeof rec.code === 'string' && rec.code.startsWith('auth/')) return rec.code;
  const msg = typeof rec.message === 'string' ? rec.message : String(err);
  if (msg.includes('PASSWORD_LOGIN_DISABLED') || msg.includes('OPERATION_NOT_ALLOWED')) {
    return 'auth/operation-not-allowed';
  }
  const match = msg.match(/auth\/[a-z0-9-]+/i);
  return match ? match[0].toLowerCase() : 'unknown';
}

export function mapFirebaseAuthError(err: unknown): MappedAuthError {
  const code = extractFirebaseAuthCode(err);
  switch (code) {
    case 'auth/operation-not-allowed':
      return {
        code,
        message:
          'Email/Password sign-in is currently disabled on the Firebase project (wise-leaf-ljp90). Please continue with Google Sign-In, or enable the Email/Password provider in Firebase Console.',
        actionRequired: FIREBASE_CONSOLE_AUTH_PATH,
      };
    case 'auth/email-already-in-use':
      return {
        code,
        message:
          'An account with this email address already exists. Please switch to Log in, use Forgot password, or continue with Google.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        code,
        message:
          'Incorrect email or password. Please double-check your details, use Forgot password to reset, or sign in with Google.',
      };
    case 'auth/invalid-email':
      return {
        code,
        message: 'Please enter a valid email address.',
      };
    case 'auth/weak-password':
      return {
        code,
        message: 'Please choose a stronger password with at least 8 characters including letters and numbers.',
      };
    case 'auth/too-many-requests':
      return {
        code,
        message:
          'Too many failed attempts were made. Please wait a few minutes before trying again or reset your password.',
      };
    case 'auth/user-disabled':
      return {
        code,
        message: 'This account has been disabled. Please contact DURUSTO support for assistance.',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message: 'Could not reach the authentication server. Check your internet connection and try again.',
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Google sign-in popup was closed before finishing. Please try again.',
      };
    case 'auth/popup-blocked':
      return {
        code,
        message: 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.',
      };
    case 'auth/unauthorized-domain': {
      const host =
        typeof window !== 'undefined' && window.location?.hostname
          ? ` "${window.location.hostname}"`
          : '';
      return {
        code,
        message: `This domain${host} is not yet allowlisted in Firebase Authentication. Add it under Firebase Console -> Authentication -> Settings -> Authorized domains.`,
      };
    }
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message:
          'This email is already linked to another sign-in method (such as Google). Please use that sign-in method to access your account.',
      };
    case 'auth/missing-password':
      return {
        code,
        message: 'Please enter your password to continue.',
      };
    default: {
      const raw = err instanceof Error ? err.message : String(err || '');
      return {
        code,
        message: raw || 'Authentication could not be completed. Please try again.',
      };
    }
  }
}

export function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isStrongPassword(password: string): boolean {
  return password.length >= 8;
}
