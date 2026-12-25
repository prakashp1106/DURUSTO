/**
 * Authenticated API client & non-authoritative UI consent hint helper.
 * Attaches verified Firebase ID token (`Authorization: Bearer <idToken>`) and,
 * when configured, the Firebase App Check token (`X-Firebase-AppCheck`).
 *
 * SECURITY NOTE:
 * - Never sends `X-Consent-AI` headers as authorization.
 * - Local storage hints below are strictly UX helpers (default OFF / false) and are
 *   NEVER relied upon by the backend for consent or authorization decisions.
 */
import { auth, getAppCheckTokenString, isAppCheckConfigured } from './firebase';

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});

  const user = auth.currentUser;
  if (user && !headers.has('Authorization')) {
    try {
      const idToken = await user.getIdToken();
      if (idToken) {
        headers.set('Authorization', `Bearer ${idToken}`);
      }
    } catch {
      // Let backend fail closed with 401
    }
  }

  let sentAppCheckToken: string | null = headers.get('X-Firebase-AppCheck');
  if (!sentAppCheckToken) {
    sentAppCheckToken = await getAppCheckTokenString(false);
    if (sentAppCheckToken) {
      headers.set('X-Firebase-AppCheck', sentAppCheckToken);
    }
  }

  const res = await fetch(input, { ...init, headers });

  if (res.status === 401 && isAppCheckConfigured()) {
    try {
      const body = (await res.clone().json()) as { code?: unknown };
      if (body?.code === 'APP_CHECK_EXPIRED' || body?.code === 'APP_CHECK_INVALID') {
        const refreshedToken = await getAppCheckTokenString(true);
        if (refreshedToken && refreshedToken !== sentAppCheckToken) {
          headers.set('X-Firebase-AppCheck', refreshedToken);
          return fetch(input, { ...init, headers });
        }
      }
    } catch {
      // Non-JSON 401 — return original response untouched
    }
  }

  return res;
}

const CONSENT_HINT_PREFIX = 'durusto_ai_optin_hint:';

/**
 * Updates non-authoritative UX hint only. Server verifies Firestore consentRecords.
 */
export function setAiConsentHint(uid: string, granted: boolean, noticeVersion?: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (granted && noticeVersion) {
      window.localStorage.setItem(`${CONSENT_HINT_PREFIX}${uid}`, `granted:${noticeVersion}`);
    } else {
      window.localStorage.removeItem(`${CONSENT_HINT_PREFIX}${uid}`);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Non-authoritative UX check — STRICTLY DENY BY DEFAULT (returns false unless
 * user explicitly opted in under the current notice version).
 */
export function hasAiConsentOptInHint(
  uid: string | undefined | null,
  currentNoticeVersion: string
): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${CONSENT_HINT_PREFIX}${uid}`) === `granted:${currentNoticeVersion}`;
  } catch {
    return false;
  }
}

export function clearAiConsentHint(uid: string | undefined | null): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${CONSENT_HINT_PREFIX}${uid}`);
  } catch {
    // ignore
  }
}
