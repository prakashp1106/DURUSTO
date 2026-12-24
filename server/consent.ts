/**
 * Server-Authoritative DPDP Consent Verification & Cache Invalidation Engine.
 *
 * Security invariants:
 * - DENY BY DEFAULT: Missing consent record ALWAYS denies optional AI processing.
 * - NEVER trusts `X-Consent-AI`, `localStorage`, cookies, or request-body flags.
 * - Verifies `userId === verifiedUid`, `purposeId`, `granted === true`, no `withdrawnAt`,
 *   and `noticeVersion === PRIVACY_NOTICE_VERSION` from the authoritative store.
 * - Rechecks immediately before invoking Gemini AND supports a second post-check
 *   to block concurrent consent withdrawals from returning processed results.
 * - Fails closed (`503 CONSENT_STORE_UNAVAILABLE`) when authoritative storage or
 *   IAM permissions are unavailable.
 */
import { PRIVACY_NOTICE_VERSION } from '../src/data/complianceRegistry';
import {
  getAuthorityStore,
  type AuthoritativeConsentRecord,
  type AuthorityStore,
} from './authority';

export type ConsentCheckCode =
  | 'CONSENT_GRANTED'
  | 'CONSENT_REQUIRED'
  | 'CONSENT_WITHDRAWN'
  | 'CONSENT_NOTICE_OUTDATED'
  | 'CONSENT_STORE_UNAVAILABLE';

export interface ConsentCheckResult {
  allowed: boolean;
  statusCode: 200 | 403 | 503;
  code: ConsentCheckCode;
  message: string;
  noticeVersion: string;
  recordId?: string;
}

const CONSENT_CACHE_TTL_MS = 3_000;
const consentDecisionCache = new Map<string, { expiresAt: number; result: ConsentCheckResult }>();

function cacheKey(uid: string, purposeId: string): string {
  return `${uid}:${purposeId}`;
}

export function invalidateConsentCache(uid: string, purposeId?: string): void {
  if (!uid) return;
  if (purposeId) {
    consentDecisionCache.delete(cacheKey(uid, purposeId));
    return;
  }
  const prefix = `${uid}:`;
  for (const k of consentDecisionCache.keys()) {
    if (k.startsWith(prefix)) {
      consentDecisionCache.delete(k);
    }
  }
}

export function clearAllConsentCaches(): void {
  consentDecisionCache.clear();
}

function selectLatestRecord(
  records: AuthoritativeConsentRecord[],
  uid: string,
  purposeId: string
): AuthoritativeConsentRecord | null {
  const scoped = records.filter((r) => r.userId === uid && r.purposeId === purposeId);
  if (scoped.length === 0) return null;

  scoped.sort((a, b) => {
    const tA = Date.parse(a.recordedAt || '') || 0;
    const tB = Date.parse(b.recordedAt || '') || 0;
    if (tA !== tB) return tB - tA;
    // Safe tie-breaker: withdrawal/denial wins if two events share the exact same timestamp
    const aDenied = !a.granted || Boolean(a.withdrawnAt);
    const bDenied = !b.granted || Boolean(b.withdrawnAt);
    if (aDenied !== bDenied) return aDenied ? -1 : 1;
    return b.id.localeCompare(a.id);
  });

  return scoped[0];
}

export async function verifyAuthoritativeConsent(input: {
  uid: string;
  purposeId: string;
  requiredNoticeVersion?: string;
  skipCache?: boolean;
  store?: AuthorityStore;
}): Promise<ConsentCheckResult> {
  const requiredVersion = input.requiredNoticeVersion || PRIVACY_NOTICE_VERSION;
  if (!input.uid) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'CONSENT_REQUIRED',
      message: 'Verified account identity is required to verify consent.',
      noticeVersion: requiredVersion,
    };
  }

  const key = cacheKey(input.uid, input.purposeId);
  if (!input.skipCache && !input.store) {
    const cached = consentDecisionCache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.result;
    }
    if (cached) consentDecisionCache.delete(key);
  }

  const store = input.store || getAuthorityStore();
  let records: AuthoritativeConsentRecord[];
  try {
    records = await store.getConsentRecords(input.uid, input.purposeId);
  } catch {
    invalidateConsentCache(input.uid, input.purposeId);
    return {
      allowed: false,
      statusCode: 503,
      code: 'CONSENT_STORE_UNAVAILABLE',
      message:
        'Authoritative consent verification is temporarily unavailable. Optional AI processing is paused; please browse service categories manually.',
      noticeVersion: requiredVersion,
    };
  }

  const latest = selectLatestRecord(records, input.uid, input.purposeId);
  let result: ConsentCheckResult;

  if (!latest) {
    result = {
      allowed: false,
      statusCode: 403,
      code: 'CONSENT_REQUIRED',
      message: `Explicit affirmative consent for ${input.purposeId} is required before optional AI processing.`,
      noticeVersion: requiredVersion,
    };
  } else if (latest.noticeVersion !== requiredVersion) {
    result = {
      allowed: false,
      statusCode: 403,
      code: 'CONSENT_NOTICE_OUTDATED',
      message: `Your prior ${input.purposeId} consent was recorded under an outdated privacy notice (${latest.noticeVersion}). Please review notice ${requiredVersion} and re-confirm in Privacy Rights.`,
      noticeVersion: requiredVersion,
      recordId: latest.id,
    };
  } else if (!latest.granted || Boolean(latest.withdrawnAt)) {
    result = {
      allowed: false,
      statusCode: 403,
      code: 'CONSENT_WITHDRAWN',
      message: `Optional ${input.purposeId} consent is withdrawn. Please browse service categories manually or re-enable consent in Privacy Rights.`,
      noticeVersion: requiredVersion,
      recordId: latest.id,
    };
  } else {
    result = {
      allowed: true,
      statusCode: 200,
      code: 'CONSENT_GRANTED',
      message: 'Verified authoritative consent is active.',
      noticeVersion: latest.noticeVersion,
      recordId: latest.id,
    };
  }

  if (!input.store) {
    if (result.allowed) {
      consentDecisionCache.set(key, {
        expiresAt: Date.now() + CONSENT_CACHE_TTL_MS,
        result,
      });
    } else {
      // Never cache a stale allow after denial/withdrawal
      consentDecisionCache.delete(key);
    }
  }

  return result;
}
