/**
 * Server-Verified Terms of Service Status Resolution (Fail-Closed).
 *
 * Security invariants:
 * - Strictly scoped to the cryptographically verified Firebase UID (`req.auth.uid`).
 *   Never accepts client-supplied UIDs, roles, emails, headers, or localStorage flags.
 * - Never auto-accepts Terms, never fabricates a consent timestamp, and never treats
 *   missing or unreachable consent storage as accepted.
 * - Compatible with both `CLAIMS_AND_UID` and billing-free `UID_ALLOWLIST_ONLY` modes
 *   without requiring a Firestore `/users/{uid}` role document or custom admin claim.
 * - On Google-hosted Starter Tier projects without IAM permissions for server-side
 *   Firestore reads, returns `503 TERMS_STORE_UNAVAILABLE` honestly so the client
 *   fails closed with a clear diagnostic `requestId` instead of silently bypassing Terms.
 */
import { TERMS_VERSION } from '../src/data/policyContent';
import {
  evaluateTermsAcceptance,
  type TermsAcceptanceStatus,
} from '../src/lib/privacyEngine';
import type { ConsentRecord } from '../src/types';
import type { AdminAuthMode } from './auth';
import { getAuthorityStore, type AuthorityStore } from './authority';

export interface TermsStatusResponse {
  ok: boolean;
  statusCode: 200 | 401 | 503;
  status: TermsAcceptanceStatus | 'ERROR';
  code:
    | 'TERMS_ACCEPTED'
    | 'TERMS_REQUIRED'
    | 'TERMS_UPDATE_REQUIRED'
    | 'AUTH_REQUIRED'
    | 'TERMS_STORE_UNAVAILABLE';
  requiredVersion: string;
  authMode: AdminAuthMode;
  adminAuthorized: boolean;
  source: 'SERVER_VERIFIED_STORE' | 'AUTHORITATIVE_STORE_UNAVAILABLE';
  recordId?: string;
  noticeVersion?: string;
  recordedAt?: string;
  requestId?: string;
  message: string;
}

export async function resolveVerifiedTermsStatus(input: {
  uid: string;
  authMode: AdminAuthMode;
  adminAuthorized: boolean;
  requiredVersion?: string;
  requestId?: string;
  store?: AuthorityStore;
}): Promise<TermsStatusResponse> {
  const requiredVersion = input.requiredVersion || TERMS_VERSION;
  if (!input.uid || !/^[a-zA-Z0-9_-]{6,128}$/.test(input.uid)) {
    return {
      ok: false,
      statusCode: 401,
      status: 'ERROR',
      code: 'AUTH_REQUIRED',
      requiredVersion,
      authMode: input.authMode,
      adminAuthorized: false,
      source: 'AUTHORITATIVE_STORE_UNAVAILABLE',
      requestId: input.requestId,
      message: 'A verified account identity is required to check Terms status.',
    };
  }

  const store = input.store ?? getAuthorityStore();
  let rawRecords;
  try {
    rawRecords = await store.getConsentRecords(input.uid, 'TERMS_OF_SERVICE');
  } catch {
    return {
      ok: false,
      statusCode: 503,
      status: 'ERROR',
      code: 'TERMS_STORE_UNAVAILABLE',
      requiredVersion,
      authMode: input.authMode,
      adminAuthorized: input.adminAuthorized,
      source: 'AUTHORITATIVE_STORE_UNAVAILABLE',
      requestId: input.requestId,
      message:
        'Server-side consent storage is unavailable (likely missing IAM permissions on Starter Tier). Client Firestore rules must permit owner-scoped reads on /consentRecords.',
    };
  }

  // Defensive ownership filter — never evaluate records belonging to any other UID.
  const scopedRecords: ConsentRecord[] = rawRecords
    .filter((r) => r.userId === input.uid && r.purposeId === 'TERMS_OF_SERVICE')
    .map((r) => ({
      id: r.id,
      userId: r.userId,
      purposeId: 'TERMS_OF_SERVICE',
      granted: r.granted === true,
      noticeVersion: r.noticeVersion,
      source:
        r.source === 'SIGNUP_NOTICE' || r.source === 'BOOKING_PROMPT'
          ? r.source
          : 'PRIVACY_CENTER',
      recordedAt: r.recordedAt,
      ...(r.withdrawnAt ? { withdrawnAt: r.withdrawnAt } : {}),
    }));

  const evaluation = evaluateTermsAcceptance(scopedRecords, requiredVersion);
  if (evaluation.status === 'ACCEPTED' && evaluation.latestRecord) {
    return {
      ok: true,
      statusCode: 200,
      status: 'ACCEPTED',
      code: 'TERMS_ACCEPTED',
      requiredVersion,
      authMode: input.authMode,
      adminAuthorized: input.adminAuthorized,
      source: 'SERVER_VERIFIED_STORE',
      recordId: evaluation.latestRecord.id,
      noticeVersion: evaluation.latestRecord.noticeVersion,
      recordedAt: evaluation.latestRecord.recordedAt,
      requestId: input.requestId,
      message: 'Terms of Service acceptance verified for the current version.',
    };
  }

  if (evaluation.status === 'UPDATE_REQUIRED') {
    return {
      ok: true,
      statusCode: 200,
      status: 'UPDATE_REQUIRED',
      code: 'TERMS_UPDATE_REQUIRED',
      requiredVersion,
      authMode: input.authMode,
      adminAuthorized: input.adminAuthorized,
      source: 'SERVER_VERIFIED_STORE',
      noticeVersion: evaluation.latestRecord?.noticeVersion,
      requestId: input.requestId,
      message: `Updated Terms of Service (${requiredVersion}) require explicit acknowledgement.`,
    };
  }

  return {
    ok: true,
    statusCode: 200,
    status: 'REQUIRED',
    code: 'TERMS_REQUIRED',
    requiredVersion,
    authMode: input.authMode,
    adminAuthorized: input.adminAuthorized,
    source: 'SERVER_VERIFIED_STORE',
    requestId: input.requestId,
    message: `Explicit acceptance of Terms of Service (${requiredVersion}) is required before continuing.`,
  };
}
