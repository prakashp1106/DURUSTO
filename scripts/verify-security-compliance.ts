/**
 * Automated Enterprise Security, Privacy & India Regulatory Compliance Verification Suite.
 *
 * Tests pure compliance/privacy logic, server-authoritative consent/OTP/account/booking
 * engines (with injected unit-test mock stores only), CERT-In log-sink redaction & delivery
 * (isolated loopback test sink), backup script guardrails, and fail-closed HTTP enforcement
 * on compiled `server.js`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  DATA_PURPOSE_REGISTRY,
  isDarkPatternFreeSelfCheck,
  LEGAL_APPLICABILITY_MATRIX,
  PRIVACY_NOTICE_VERSION,
  PROCESSOR_VENDOR_INVENTORY,
  RETENTION_SCHEDULE,
} from '../src/data/complianceRegistry';
import {
  buildProDataExportSummary,
  buildUserDataExportSummary,
  calculateDualIncidentDeadlines,
  calculateGrievanceSlaDeadlines,
  evaluateConsentState,
  evaluateErasureEligibility,
  maskEmail,
  maskPhone,
} from '../src/lib/privacyEngine';
import {
  deliverLogBatchToSink,
  getLogSinkStatus,
  getServerSecurityPosture,
  isSafeExternalUrl,
  minimizeTextForAi,
  prototypePollutionGuard,
  redactSensitive,
  sanitizeUploadFileName,
  timingSafeEqualStrings,
  toIstIso,
  validateStartupConfiguration,
} from '../server/security';
import { buildCompositeKey, isOtpReplayed, markOtpUsed, otpAbuseGuard, recordOtpResult } from '../server/rateLimit';
import {
  checkAndConsumeDailyQuota,
  getBudgetGuardConfig,
  getBudgetGuardStatus,
  resetDailyQuotasForTests,
} from '../server/budgetGuard';
import {
  classifyAppCheckError,
  getAuthSecurityStatus,
  setTestAppCheckVerifier,
  verifyAppCheck,
  type AuthedRequest,
} from '../server/auth';
import {
  AuthorityStoreUnavailableError,
  setTestAuthorityStore,
  verifyAuthoritativeAccount,
  verifyBookingParticipant,
  type AuthoritativeBookingRecord,
  type AuthoritativeConsentRecord,
  type AuthoritativeProfessionalRecord,
  type AuthoritativeUserAccount,
  type AuthorityStore,
} from '../server/authority';
import {
  clearAllConsentCaches,
  invalidateConsentCache,
  verifyAuthoritativeConsent,
} from '../server/consent';
import {
  assertNoDemoOtpInProduction,
  getOtpProviderStatus,
  getSmsProviderAdapter,
  isSmsAdapterImplemented,
  registerSmsProviderAdapter,
  ServerOtpService,
  type SmsProviderAdapter,
} from '../server/otp';
import {
  authorizeMediaDeletion,
  buildSignedPrivateDeliveryUrl,
  clearDeletedMediaTrackingForTests,
  executeCloudinaryDestroy,
  isSignedDeliveryExpired,
  setTestMediaDestroyTransport,
  validateCloudinaryPublicId,
} from '../server/media';
import type {
  ComplaintRecord,
  ProfessionalProfile,
  RepairCardRecord,
  ServiceRequestRecord,
  UserProfile,
} from '../src/types';
import type { Response } from 'express';

const PROD_DB = 'ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9';
const PROD_PROJECT = 'wise-leaf-ljp90';

function createMockStore(seed: {
  users?: Record<string, AuthoritativeUserAccount>;
  pros?: Record<string, AuthoritativeProfessionalRecord>;
  consents?: AuthoritativeConsentRecord[];
  bookings?: AuthoritativeBookingRecord[];
  throwOnRead?: boolean;
}): AuthorityStore {
  return {
    mode: 'INJECTED_MOCK',
    async getUserAccount(uid) {
      if (seed.throwOnRead) throw new AuthorityStoreUnavailableError('TEST_OUTAGE');
      return seed.users?.[uid] ?? null;
    },
    async getProfessional(uid) {
      if (seed.throwOnRead) throw new AuthorityStoreUnavailableError('TEST_OUTAGE');
      return seed.pros?.[uid] ?? null;
    },
    async getConsentRecords(uid, purposeId) {
      if (seed.throwOnRead) throw new AuthorityStoreUnavailableError('TEST_OUTAGE');
      return (seed.consents || []).filter((c) => c.userId === uid && c.purposeId === purposeId);
    },
    async getBookingByIdOrRepairId(idOrRepairId) {
      if (seed.throwOnRead) throw new AuthorityStoreUnavailableError('TEST_OUTAGE');
      return (
        (seed.bookings || []).find((b) => b.id === idOrRepairId || b.repairId === idOrRepairId) ?? null
      );
    },
  };
}

function testComplianceRegistry() {
  assert.ok(DATA_PURPOSE_REGISTRY.length >= 6, 'Purpose registry must cover core flows');
  assert.ok(PROCESSOR_VENDOR_INVENTORY.length >= 6, 'Vendor inventory must cover active & planned processors');
  assert.ok(RETENTION_SCHEDULE.length >= 6, 'Retention schedule must cover key collections');
  const dpdp = LEGAL_APPLICABILITY_MATRIX.find((i) => i.id === 'dpdp-2023-2025');
  assert.ok(dpdp?.citationAndCommencement.includes('13 Nov 2025'), 'DPDP Rules 2025 Gazette date missing');
  assert.ok(dpdp?.citationAndCommencement.includes('13 May 2027'), 'DPDP Rule 7 commencement date missing');
  const cpa = LEGAL_APPLICABILITY_MATRIX.find((i) => i.id === 'cpa-ecommerce');
  assert.ok(cpa?.citationAndCommencement.includes('1 Jan 2027'), 'E-Commerce Amendment Rules 2026 date missing');
  const darkCheck = isDarkPatternFreeSelfCheck();
  assert.equal(darkCheck.preTickedMarketingConsent, false);
  assert.equal(darkCheck.hiddenDripCharges, false);
  assert.equal(darkCheck.unbundledPurposeConsent, true);
  console.log('PASS [1] Registry completeness, verified Gazette dates & dark-pattern self-check');
}

function testConsentErasureAndExports() {
  // Strict opt-in defaults: ALL consentRequired purposes default OFF
  const defaultState = evaluateConsentState([]);
  const marketing = defaultState.find((s) => s.purposeId === 'MARKETING_COMMUNICATIONS');
  const aiConsent = defaultState.find((s) => s.purposeId === 'AI_PROBLEM_CLASSIFICATION');
  assert.equal(marketing?.granted, false, 'Marketing consent must default OFF');
  assert.equal(aiConsent?.granted, false, 'AI consent must default OFF (deny-by-default)');

  // Equal timestamp tie-breaker: withdrawal beats grant
  const tieState = evaluateConsentState([
    { id: 'c1', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-02T00:00:00Z' },
    { id: 'c2', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: false, withdrawnAt: '2026-12-02T00:00:00Z', noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-02T00:00:00Z' },
  ]);
  assert.equal(tieState.find((s) => s.purposeId === 'AI_PROBLEM_CLASSIFICATION')?.granted, false);

  // Stale notice version denies
  const staleState = evaluateConsentState([
    { id: 'c3', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: '0.1.0-old', source: 'PRIVACY_CENTER', recordedAt: '2026-12-05T00:00:00Z' },
  ]);
  assert.equal(staleState.find((s) => s.purposeId === 'AI_PROBLEM_CLASSIFICATION')?.granted, false);

  const activeReq = {
    id: 'r1',
    repairId: 'REP-1',
    userId: 'u1',
    assignedProId: 'p1',
    status: 'CONFIRMED',
    privateAddress: 'SECRET_FLAT_404_INDIRANAGAR',
  } as unknown as ServiceRequestRecord;
  const openCmp = { raisedBy: 'u1', againstProId: 'p1', status: 'OPEN' } as ComplaintRecord;
  const card = { userId: 'u1', proId: 'p1' } as RepairCardRecord;

  assert.equal(
    evaluateErasureEligibility({ userId: 'u1', requests: [activeReq], complaints: [], repairCards: [] }).recommendedAction,
    'BLOCKED_ACTIVE_OBLIGATIONS'
  );
  assert.equal(
    evaluateErasureEligibility({ userId: 'u1', requests: [], complaints: [openCmp], repairCards: [] }).recommendedAction,
    'BLOCKED_ACTIVE_OBLIGATIONS'
  );
  assert.equal(
    evaluateErasureEligibility({ userId: 'u1', requests: [], complaints: [], repairCards: [card] }).recommendedAction,
    'HOLD_AND_ANONYMISE_ONLY'
  );
  assert.equal(
    evaluateErasureEligibility({ userId: 'u1', requests: [], complaints: [], repairCards: [] }).canHardDeleteProfile,
    true
  );

  // Customer export scoping (excludes other user's data and adminNotes)
  const profile: UserProfile = {
    uid: 'u1', role: 'USER', displayName: 'Test User', email: 'u1@example.com', mobile: '+919999999999',
    preferredLanguage: 'en', preferredLocality: 'Bengaluru', verificationStatus: 'Email Verified',
    savedAddresses: [], termsAcceptedAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  };
  const exp = buildUserDataExportSummary({
    profile,
    requests: [
      activeReq,
      { ...activeReq, id: 'r2', repairId: 'REP-2', userId: 'other_user' } as ServiceRequestRecord,
    ],
    repairCards: [],
    complaints: [{ id: 'c1', repairId: 'REP-1', raisedBy: 'u1', status: 'OPEN', reason: 'Late', details: 'Late', adminNotes: 'SECRET_ADMIN_NOTE' } as ComplaintRecord],
    consents: [],
  });
  const expJson = JSON.stringify(exp);
  assert.ok(!expJson.includes('other_user'), 'Export leaked another user data');
  assert.ok(!expJson.includes('SECRET_ADMIN_NOTE'), 'Export leaked internal adminNotes');

  // Professional export scoping (excludes customer privateAddress, other pros' jobs & adminNotes)
  const proRecord = { uid: 'p1', displayName: 'Pro One', primaryCategory: 'plumbing', secondaryCategories: [], locality: 'Indiranagar', visitCharge: 150, availability: 'AVAILABLE', verificationStatus: 'Fully Eligible', isEligible: true, completedJobs: 5, confirmedResolutions: 5, documents: [] } as unknown as ProfessionalProfile;
  const proExp = buildProDataExportSummary({
    profile: proRecord,
    requests: [
      activeReq,
      { ...activeReq, id: 'r_other', repairId: 'REP-9', assignedProId: 'p_other', privateAddress: 'OTHER_ADDR' } as unknown as ServiceRequestRecord,
    ],
    repairCards: [],
    complaints: [{ id: 'c2', repairId: 'REP-1', againstProId: 'p1', status: 'OPEN', reason: 'Delay', details: 'Delay', adminNotes: 'INTERNAL_MOD_NOTE' } as ComplaintRecord],
    consents: [],
  });
  const proExpJson = JSON.stringify(proExp);
  assert.ok(!proExpJson.includes('SECRET_FLAT_404_INDIRANAGAR'), 'Pro export leaked customer privateAddress');
  assert.ok(!proExpJson.includes('p_other'), 'Pro export leaked another professional job');
  assert.ok(!proExpJson.includes('INTERNAL_MOD_NOTE'), 'Pro export leaked adminNotes');

  assert.equal(maskEmail('anita.rao@example.com').includes('anita.rao'), false);
  assert.equal(maskPhone('+91 98450 11223').endsWith('1223'), true);
  console.log('PASS [2] Strict opt-in consent defaults, tie-breaking, erasure holds & user/pro export scoping');
}

async function testAuthoritativeConsentEngine() {
  clearAllConsentCaches();
  // 1. Missing record -> 403 CONSENT_REQUIRED
  const emptyStore = createMockStore({ consents: [] });
  const rMissing = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: emptyStore });
  assert.equal(rMissing.allowed, false);
  assert.equal(rMissing.statusCode, 403);
  assert.equal(rMissing.code, 'CONSENT_REQUIRED');

  // 2. Wrong UID record ignored -> 403 CONSENT_REQUIRED
  const wrongUidStore = createMockStore({
    consents: [{ id: 'c1', userId: 'u_other', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T00:00:00Z' }],
  });
  const rWrongUid = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: wrongUidStore });
  assert.equal(rWrongUid.allowed, false);
  assert.equal(rWrongUid.code, 'CONSENT_REQUIRED');

  // 3. Explicit active grant -> 200 CONSENT_GRANTED
  const grantedStore = createMockStore({
    consents: [{ id: 'c2', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T00:00:00Z' }],
  });
  const rGrant = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: grantedStore });
  assert.equal(rGrant.allowed, true);
  assert.equal(rGrant.statusCode, 200);
  assert.equal(rGrant.code, 'CONSENT_GRANTED');

  // 4. Withdrawn record -> 403 CONSENT_WITHDRAWN
  const withdrawnStore = createMockStore({
    consents: [
      { id: 'c2', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T00:00:00Z' },
      { id: 'c3', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: false, withdrawnAt: '2026-12-10T01:00:00Z', noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T01:00:00Z' },
    ],
  });
  const rWithdrawn = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: withdrawnStore });
  assert.equal(rWithdrawn.allowed, false);
  assert.equal(rWithdrawn.statusCode, 403);
  assert.equal(rWithdrawn.code, 'CONSENT_WITHDRAWN');

  // 5. Concurrent same-timestamp tie-break -> withdrawal wins
  const tieStore = createMockStore({
    consents: [
      { id: 'c_grant', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T02:00:00Z' },
      { id: 'c_deny', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: false, withdrawnAt: '2026-12-10T02:00:00Z', noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T02:00:00Z' },
    ],
  });
  const rTie = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: tieStore });
  assert.equal(rTie.allowed, false);
  assert.equal(rTie.code, 'CONSENT_WITHDRAWN');

  // 6. Outdated notice version -> 403 CONSENT_NOTICE_OUTDATED
  const staleStore = createMockStore({
    consents: [{ id: 'c4', userId: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: '1.0.0-legacy', source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T00:00:00Z' }],
  });
  const rStale = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: staleStore });
  assert.equal(rStale.allowed, false);
  assert.equal(rStale.code, 'CONSENT_NOTICE_OUTDATED');

  // 7. Store/IAM outage -> 503 CONSENT_STORE_UNAVAILABLE (fail-closed)
  const outageStore = createMockStore({ throwOnRead: true });
  const rOutage = await verifyAuthoritativeConsent({ uid: 'u1', purposeId: 'AI_PROBLEM_CLASSIFICATION', store: outageStore });
  assert.equal(rOutage.allowed, false);
  assert.equal(rOutage.statusCode, 503);
  assert.equal(rOutage.code, 'CONSENT_STORE_UNAVAILABLE');

  // 8. Cache invalidation after withdrawal (uses setTestAuthorityStore path)
  try {
    setTestAuthorityStore(grantedStore);
    const cachedOk = await verifyAuthoritativeConsent({ uid: 'u_cache', purposeId: 'AI_PROBLEM_CLASSIFICATION' });
    assert.equal(cachedOk.allowed, false); // u_cache has no grant
    setTestAuthorityStore(
      createMockStore({
        consents: [{ id: 'c_ok', userId: 'u_cache', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true, noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T00:00:00Z' }],
      })
    );
    const grantedNow = await verifyAuthoritativeConsent({ uid: 'u_cache', purposeId: 'AI_PROBLEM_CLASSIFICATION' });
    assert.equal(grantedNow.allowed, true);
    setTestAuthorityStore(
      createMockStore({
        consents: [{ id: 'c_w', userId: 'u_cache', purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: false, withdrawnAt: '2026-12-10T01:00:00Z', noticeVersion: PRIVACY_NOTICE_VERSION, source: 'PRIVACY_CENTER', recordedAt: '2026-12-10T01:00:00Z' }],
      })
    );
    invalidateConsentCache('u_cache', 'AI_PROBLEM_CLASSIFICATION');
    const afterInvalidate = await verifyAuthoritativeConsent({ uid: 'u_cache', purposeId: 'AI_PROBLEM_CLASSIFICATION' });
    assert.equal(afterInvalidate.allowed, false);
    assert.equal(afterInvalidate.code, 'CONSENT_WITHDRAWN');
  } finally {
    setTestAuthorityStore(null);
    clearAllConsentCaches();
  }

  console.log('PASS [3] Server-authoritative consent (MOCK-STORE): default deny, grant, withdraw, tie-break, stale, 503 outage & cache invalidation');
}

function testServerOtpEngine() {
  // Production demo OTP must be hard-rejected
  const prevDemo = process.env.ALLOW_DEMO_OTP;
  const prevMode = process.env.OTP_MODE;
  try {
    process.env.ALLOW_DEMO_OTP = 'true';
    assert.throws(() => assertNoDemoOtpInProduction(true), /DEMO_OTP_FORBIDDEN_IN_PRODUCTION/);
    delete process.env.ALLOW_DEMO_OTP;
    process.env.OTP_MODE = 'demo';
    assert.throws(() => assertNoDemoOtpInProduction(true), /DEMO_OTP_FORBIDDEN_IN_PRODUCTION/);
  } finally {
    if (prevDemo === undefined) delete process.env.ALLOW_DEMO_OTP; else process.env.ALLOW_DEMO_OTP = prevDemo;
    if (prevMode === undefined) delete process.env.OTP_MODE; else process.env.OTP_MODE = prevMode;
  }

  // Without SMS provider creds, real service fails closed with 503
  const savedSms = { p: process.env.SMS_PROVIDER, k: process.env.SMS_API_KEY, s: process.env.SMS_SENDER_ID };
  try {
    delete process.env.SMS_PROVIDER;
    delete process.env.SMS_API_KEY;
    delete process.env.SMS_SENDER_ID;
    const unconf = new ServerOtpService();
    const unconfRes = unconf.issueChallenge({ uid: 'u1', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-1' });
    assert.equal(unconfRes.ok, false);
    assert.equal(unconfRes.statusCode, 503);
    assert.equal(unconfRes.code, 'SMS_PROVIDER_NOT_CONFIGURED');
  } finally {
    if (savedSms.p === undefined) delete process.env.SMS_PROVIDER; else process.env.SMS_PROVIDER = savedSms.p;
    if (savedSms.k === undefined) delete process.env.SMS_API_KEY; else process.env.SMS_API_KEY = savedSms.k;
    if (savedSms.s === undefined) delete process.env.SMS_SENDER_ID; else process.env.SMS_SENDER_ID = savedSms.s;
  }

  // Full OTP lifecycle with controlled clock & test-only sender capture
  let nowMs = Date.parse('2026-12-23T10:00:00Z');
  const otp = new ServerOtpService(() => nowMs);
  let capturedCode = '';
  const issued = otp.issueChallenge({
    uid: 'u1',
    phone: '+919845011223',
    purpose: 'START_SERVICE',
    repairId: 'REP-100',
    allowDevBypassForTest: true,
    smsSender: (_p, code) => { capturedCode = code; },
  });
  assert.equal(issued.ok, true);
  assert.equal(issued.statusCode, 201);
  assert.ok(issued.challengeId && /^chl_[a-f0-9]+$/.test(issued.challengeId));
  assert.ok(/^\d{6}$/.test(capturedCode));
  assert.ok(!JSON.stringify(issued).includes(capturedCode), 'API response must NEVER return plaintext OTP');

  // Resend cooldown within 30s
  const resend = otp.issueChallenge({
    uid: 'u1',
    phone: '+919845011223',
    purpose: 'START_SERVICE',
    repairId: 'REP-100',
    allowDevBypassForTest: true,
  });
  assert.equal(resend.statusCode, 429);
  assert.equal(resend.code, 'RESEND_COOLDOWN');

  // Binding mismatches (wrong uid, phone, purpose, repairId)
  assert.equal(otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u_other', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-100', enteredCode: capturedCode, allowDevBypassForTest: true }).code, 'CHALLENGE_BINDING_MISMATCH');
  assert.equal(otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919999999999', purpose: 'START_SERVICE', repairId: 'REP-100', enteredCode: capturedCode, allowDevBypassForTest: true }).code, 'CHALLENGE_BINDING_MISMATCH');
  assert.equal(otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919845011223', purpose: 'COMPLETE_SERVICE', repairId: 'REP-100', enteredCode: capturedCode, allowDevBypassForTest: true }).code, 'CHALLENGE_BINDING_MISMATCH');
  assert.equal(otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-999', enteredCode: capturedCode, allowDevBypassForTest: true }).code, 'CHALLENGE_BINDING_MISMATCH');

  // Invalid code decrements attempts
  const wrong = otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-100', enteredCode: capturedCode === '000000' ? '111111' : '000000', allowDevBypassForTest: true });
  assert.equal(wrong.verified, false);
  assert.equal(wrong.statusCode, 400);
  assert.equal(wrong.code, 'OTP_INVALID');
  assert.equal(wrong.attemptsRemaining, 4);

  // Valid verify succeeds & marks single-use; replay blocked with 409
  const ok = otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-100', enteredCode: capturedCode, allowDevBypassForTest: true });
  assert.equal(ok.verified, true);
  assert.equal(ok.statusCode, 200);
  const replay = otp.verifyChallenge({ challengeId: issued.challengeId!, uid: 'u1', phone: '+919845011223', purpose: 'START_SERVICE', repairId: 'REP-100', enteredCode: capturedCode, allowDevBypassForTest: true });
  assert.equal(replay.verified, false);
  assert.equal(replay.statusCode, 409);
  assert.equal(replay.code, 'OTP_REPLAYED');

  // Expiry check (advance clock > 5m)
  nowMs += 60_000;
  let expCode = '';
  const expIssue = otp.issueChallenge({ uid: 'u2', phone: '+919845022334', purpose: 'PHONE_VERIFY', allowDevBypassForTest: true, smsSender: (_p, c) => { expCode = c; } });
  nowMs += 6 * 60_000;
  const expired = otp.verifyChallenge({ challengeId: expIssue.challengeId!, uid: 'u2', phone: '+919845022334', purpose: 'PHONE_VERIFY', enteredCode: expCode, allowDevBypassForTest: true });
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.code, 'OTP_EXPIRED');

  // Max attempt lockout (5 wrong tries -> 423)
  nowMs += 60_000;
  const lockIssue = otp.issueChallenge({ uid: 'u3', phone: '+919845033445', purpose: 'PHONE_VERIFY', allowDevBypassForTest: true, smsSender: () => undefined });
  let lastStatus = 0;
  for (let i = 0; i < 5; i += 1) {
    lastStatus = otp.verifyChallenge({ challengeId: lockIssue.challengeId!, uid: 'u3', phone: '+919845033445', purpose: 'PHONE_VERIFY', enteredCode: '123456', allowDevBypassForTest: true }).statusCode;
  }
  assert.equal(lastStatus, 423);

  console.log('PASS [4] Server-authoritative OTP (UNIT/MOCK): no-SMS 503, prod demo block, binding, cooldown, replay, expiry & lockout');
}

async function testAccountEligibilityAndBookingOwnership() {
  const store = createMockStore({
    users: {
      u_active: { uid: 'u_active', role: 'USER' },
      u_susp: { uid: 'u_susp', role: 'USER', suspended: true },
      u_deact: { uid: 'u_deact', role: 'USER', deactivated: true },
      u_del: { uid: 'u_del', role: 'USER', deletedAt: '2026-12-01T00:00:00Z' },
      p_ok: { uid: 'p_ok', role: 'SERVICE_PROFESSIONAL' },
      p_inelig: { uid: 'p_inelig', role: 'SERVICE_PROFESSIONAL' },
      p_susp: { uid: 'p_susp', role: 'SERVICE_PROFESSIONAL' },
      p_deact: { uid: 'p_deact', role: 'SERVICE_PROFESSIONAL' },
    },
    pros: {
      p_ok: { uid: 'p_ok', isEligible: true, verificationStatus: 'Fully Eligible', primaryCategory: 'plumbing', secondaryCategories: ['electrical'] },
      p_inelig: { uid: 'p_inelig', isEligible: false, verificationStatus: 'Documents Pending', primaryCategory: 'plumbing' },
      p_susp: { uid: 'p_susp', isEligible: true, verificationStatus: 'Temporarily Suspended', suspended: true, primaryCategory: 'plumbing' },
      p_deact: { uid: 'p_deact', isEligible: false, verificationStatus: 'Deactivated', deactivated: true, primaryCategory: 'plumbing' },
    },
    bookings: [
      { id: 'doc_1', repairId: 'REP-2026-01', userId: 'u_active', assignedProId: 'p_ok', status: 'CONFIRMED', categoryId: 'plumbing' },
    ],
  });

  assert.equal((await verifyAuthoritativeAccount('u_active', { store })).allowed, true);
  assert.equal((await verifyAuthoritativeAccount('u_missing', { store })).code, 'ACCOUNT_NOT_FOUND');
  assert.equal((await verifyAuthoritativeAccount('u_susp', { store })).code, 'ACCOUNT_SUSPENDED');
  assert.equal((await verifyAuthoritativeAccount('u_deact', { store })).code, 'ACCOUNT_DEACTIVATED');
  assert.equal((await verifyAuthoritativeAccount('u_del', { store })).code, 'ACCOUNT_DELETED');
  assert.equal((await verifyAuthoritativeAccount('p_ok', { store, requireEligibleProfessional: true, requiredCategoryId: 'plumbing' })).allowed, true);
  assert.equal((await verifyAuthoritativeAccount('p_ok', { store, requireEligibleProfessional: true, requiredCategoryId: 'painting' })).code, 'PRO_CATEGORY_UNAUTHORIZED');
  assert.equal((await verifyAuthoritativeAccount('p_inelig', { store, requireEligibleProfessional: true })).code, 'PRO_NOT_ELIGIBLE');
  assert.equal((await verifyAuthoritativeAccount('p_susp', { store, requireEligibleProfessional: true })).code, 'PRO_SUSPENDED');
  assert.equal((await verifyAuthoritativeAccount('p_deact', { store, requireEligibleProfessional: true })).code, 'PRO_DEACTIVATED');

  // Booking ownership
  assert.equal((await verifyBookingParticipant({ uid: 'u_active', repairIdOrRequestId: 'REP-2026-01', store })).allowed, true);
  assert.equal((await verifyBookingParticipant({ uid: 'p_ok', repairIdOrRequestId: 'doc_1', store })).allowed, true);
  assert.equal((await verifyBookingParticipant({ uid: 'u_intruder', repairIdOrRequestId: 'REP-2026-01', store })).code, 'BOOKING_ACCESS_DENIED');
  assert.equal((await verifyBookingParticipant({ uid: 'u_active', repairIdOrRequestId: 'REP-NOPE', store })).code, 'BOOKING_NOT_FOUND');
  assert.equal((await verifyBookingParticipant({ uid: 'u_admin', isAdmin: true, repairIdOrRequestId: 'REP-2026-01', store })).allowed, true);

  // Store outage fails closed with 503
  const outage = createMockStore({ throwOnRead: true });
  assert.equal((await verifyAuthoritativeAccount('u_active', { store: outage })).statusCode, 503);
  assert.equal((await verifyBookingParticipant({ uid: 'u_active', repairIdOrRequestId: 'REP-2026-01', store: outage })).statusCode, 503);

  console.log('PASS [5] Authoritative account status, pro eligibility, category & booking ownership (MOCK-STORE) + 503 outage');
}

function testDualIncidentDeadlines() {
  const detected = '2026-12-23T06:00:00.000Z';
  const both = calculateDualIncidentDeadlines(detected, { certInRequired: true, dpdpBreachRequired: true });
  assert.equal(both.certInDueAt, '2026-12-23T12:00:00.000Z', 'CERT-In must be strictly +6 hours');
  assert.equal(both.dpdpDetailedDueAt, '2026-12-26T06:00:00.000Z', 'DPDP Rule 7 must be strictly +72 hours');
  assert.ok(both.certInDueIst?.includes('IST'), 'CERT-In deadline must display IST');

  const certOnly = calculateDualIncidentDeadlines(detected, { certInRequired: true, dpdpBreachRequired: false });
  assert.equal(certOnly.dpdpDetailedDueAt, null);

  const sla = calculateGrievanceSlaDeadlines(detected);
  assert.equal(sla.acknowledgementDueAt, '2026-12-25T06:00:00.000Z', 'Grievance ack must be +48h');
  assert.equal(sla.resolutionDueAt, '2027-01-22T06:00:00.000Z', 'Grievance resolution must be +30d');
  console.log('PASS [6] Separate CERT-In (6h) vs DPDP Rule 7 (72h) & Grievance SLAs (48h / 30d)');
}

function testSecurityHelpersAndRateLimitKeys() {
  assert.equal(isSafeExternalUrl('https://apis.mappls.com/advancedmaps/v1/styles', ['mappls.com']), true);
  assert.equal(isSafeExternalUrl('http://apis.mappls.com/foo', ['mappls.com']), false);
  assert.equal(isSafeExternalUrl('https://127.0.0.1/secret', ['127.0.0.1']), false);
  assert.equal(isSafeExternalUrl('https://169.254.169.254/latest/meta-data', ['169.254.169.254']), false);
  assert.equal(isSafeExternalUrl('https://10.0.0.1/internal', ['10.0.0.1']), false);
  assert.equal(isSafeExternalUrl('https://192.168.1.1/admin', ['192.168.1.1']), false);
  assert.equal(isSafeExternalUrl('https://user:pass@apis.mappls.com/x', ['mappls.com']), false);
  assert.equal(isSafeExternalUrl('file:///etc/passwd', ['mappls.com']), false);
  assert.equal(isSafeExternalUrl('https://evil.example.com', ['mappls.com']), false);

  assert.ok(!sanitizeUploadFileName('../../etc/passwd').includes('..'));
  assert.ok(!sanitizeUploadFileName('foo/bar\\baz.mp4').includes('/'));
  assert.ok(!sanitizeUploadFileName('foo/bar\\baz.mp4').includes('\\'));

  const redacted = JSON.stringify(
    redactSensitive({
      apiKey: 'AIzaSyFakeKey12345678901234567890',
      entered: '482911',
      enteredCode: '654321',
      expected: '482911',
      expectedOtp: '654321',
      phoneHash: 'abcdefhashvalue',
      challengeId: 'chl_deadbeef012345',
      problemText: 'Private home issue',
      signature: 'abcd1234',
      note: 'Contact user@example.com or +91 9876543210 with Bearer abcdef123456',
    })
  );
  for (const leak of ['AIzaSyFakeKey', 'user@example.com', '9876543210', 'abcdef123456', '482911', '654321', 'abcdefhashvalue', 'chl_deadbeef', 'Private home issue', 'abcd1234']) {
    assert.ok(!redacted.includes(leak), `Redactor leaked sensitive fragment: ${leak}`);
  }

  assert.equal(timingSafeEqualStrings('4829', '4829'), true);
  assert.equal(timingSafeEqualStrings('4829', '4820'), false);
  assert.equal(timingSafeEqualStrings('4829', '482'), false);

  const keyA = buildCompositeKey(
    { ip: '::ffff:203.0.113.10', baseUrl: '/api/ai', path: '/classify', query: { nonce: '1' }, auth: { uid: 'uid_1' } } as unknown as AuthedRequest,
    'ai'
  );
  const keyB = buildCompositeKey(
    { ip: '203.0.113.10', baseUrl: '/api/ai', path: '/classify', query: { nonce: '999' }, auth: { uid: 'uid_1' } } as unknown as AuthedRequest,
    'ai'
  );
  assert.equal(keyA, keyB, 'Rate limit key must not change when query params mutate');

  const fakeReq = {
    ip: '203.0.113.99',
    socket: { remoteAddress: '203.0.113.99' },
    auth: { uid: 'otp_test_uid' },
    body: { purpose: 'START_SERVICE' },
  } as unknown as AuthedRequest;
  recordOtpResult(fakeReq, false);
  recordOtpResult(fakeReq, false);
  recordOtpResult(fakeReq, false);
  let blockedStatus = 0;
  let blockedBody = '';
  const fakeRes = {
    setHeader: () => undefined,
    status: (code: number) => {
      blockedStatus = code;
      return { json: (obj: unknown) => { blockedBody = JSON.stringify(obj); } };
    },
  } as unknown as Response;
  let nextCalled = false;
  otpAbuseGuard(fakeReq, fakeRes, () => { nextCalled = true; });
  assert.equal(blockedStatus, 429);
  assert.equal(nextCalled, false);
  assert.ok(!blockedBody.includes('expected'));

  assert.equal(isOtpReplayed('uid_replay', 'START_SERVICE', '7319', 'REP-900'), false);
  markOtpUsed('uid_replay', 'START_SERVICE', '7319', 'REP-900');
  assert.equal(isOtpReplayed('uid_replay', 'START_SERVICE', '7319', 'REP-900'), true);
  assert.equal(isOtpReplayed('uid_replay', 'START_SERVICE', '7319', 'REP-901'), false);

  let ppStatus = 0;
  let ppNext = false;
  prototypePollutionGuard(
    { body: JSON.parse('{"ok":true,"__proto__":{"polluted":true}}'), method: 'POST', path: '/api/test' } as unknown as AuthedRequest,
    { status: (c: number) => { ppStatus = c; return { json: () => undefined }; } } as unknown as Response,
    () => { ppNext = true; }
  );
  assert.equal(ppStatus, 400);
  assert.equal(ppNext, false);

  const prevStrict = process.env.STRICT_PROD_STARTUP;
  const prevReqRedis = process.env.REQUIRE_REDIS_RATE_LIMIT;
  const prevRedisUrl = process.env.REDIS_URL;
  try {
    process.env.STRICT_PROD_STARTUP = 'true';
    process.env.REQUIRE_REDIS_RATE_LIMIT = 'true';
    process.env.REDIS_URL = '';
    assert.throws(() => validateStartupConfiguration(true, false), /Strict production startup validation failed/);
  } finally {
    if (prevStrict === undefined) delete process.env.STRICT_PROD_STARTUP; else process.env.STRICT_PROD_STARTUP = prevStrict;
    if (prevReqRedis === undefined) delete process.env.REQUIRE_REDIS_RATE_LIMIT; else process.env.REQUIRE_REDIS_RATE_LIMIT = prevReqRedis;
    if (prevRedisUrl === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = prevRedisUrl;
  }

  const authStatus = getAuthSecurityStatus();
  assert.equal(authStatus.debugTokensShipped, false);
  assert.equal(authStatus.devAuthBypassAllowed, false);
  const posture = getServerSecurityPosture({
    isProd: true,
    geminiConfigured: false,
    cloudinaryConfigured: false,
    mapplsConfigured: false,
    mapplsAuthMode: 'NOT_CONFIGURED',
    authStatus,
    rateLimitStatus: { rateLimitingMode: 'IN_MEMORY_SINGLE_INSTANCE' },
  });
  assert.equal(posture.authenticationAndIntegrity.aiConsentEnforcement, 'SERVER_AUTHORITATIVE_OPT_IN_FAIL_CLOSED');
  assert.equal(posture.authenticationAndIntegrity.clientConsentHeaderIgnored, true);
  assert.equal(posture.transportAndHeaders.preParseIpLimiterBeforeJson, true);
  assert.equal(posture.indiaComplianceReadiness.backupAndRestoreVerified, false);
  assert.equal(posture.indiaComplianceReadiness.legalReviewComplete, false);
  assert.equal(posture.indiaComplianceReadiness.certInLogSink.indian180DayRetentionVerified, false);

  console.log('PASS [7] SSRF allowlist, expanded redactor, composite rate-limit keys, OTP lockout & honest posture defaults');
}

function testBackupScriptGuards() {
  const scriptPath = path.resolve(process.cwd(), 'scripts/backup-firestore.sh');
  const run = (args: string[]) => spawnSync('bash', [scriptPath, ...args], { encoding: 'utf8' });

  const expDry = run(['--bucket', 'gs://durusto-test-backups']);
  assert.equal(expDry.status, 0, `Export dry-run failed: ${expDry.stderr}`);
  assert.ok(expDry.stdout.includes('DRY-RUN ONLY') && expDry.stdout.includes(`--database=${PROD_DB}`));

  // Unknown flag rejected (exit 2)
  assert.equal(run(['--bogus-flag']).status, 2);
  // Ambiguous bucket + restore-from rejected (exit 2)
  assert.equal(run(['--bucket', 'gs://a', '--restore-from', 'gs://a/b', '--target-db', 'staging-db']).status, 2);
  // Invalid project rejected (exit 2)
  assert.equal(run(['--project', 'wrong-project', '--bucket', 'gs://a']).status, 2);
  // Restore missing target-db rejected (exit 2)
  assert.equal(run(['--restore-from', 'gs://a/b']).status, 2);
  // Placeholder bucket blocked with --execute (exit 2)
  assert.equal(run(['--execute']).status, 2);
  // Staging restore dry-run OK (exit 0)
  const stgDry = run(['--restore-from', 'gs://durusto-test/snap', '--target-db', 'durusto-staging-db']);
  assert.equal(stgDry.status, 0);
  assert.ok(stgDry.stdout.includes('DRY-RUN ONLY'));
  // Production restore blocked with no flags (exit 3)
  assert.equal(run(['--restore-from', 'gs://durusto-test/snap', '--target-db', PROD_DB]).status, 3);
  // Production restore blocked with only --allow-production-restore (exit 3)
  assert.equal(run(['--restore-from', 'gs://durusto-test/snap', '--target-db', PROD_DB, '--allow-production-restore']).status, 3);
  // Production restore dry-run allowed ONLY with BOTH flags
  const prodDry = run(['--restore-from', 'gs://durusto-test/snap', '--target-db', PROD_DB, '--allow-production-restore', '--confirm-production-db', PROD_DB]);
  assert.equal(prodDry.status, 0);
  assert.ok(prodDry.stdout.includes('DRY-RUN ONLY'));
  // Syntax check
  const syntaxCheck = execFileSync('bash', ['-n', scriptPath], { encoding: 'utf8' });
  assert.equal(syntaxCheck, '');
  assert.ok(PROD_PROJECT === 'wise-leaf-ljp90');

  console.log('PASS [8] Backup/restore script guardrails (dry-run export, ambiguous/placeholder flags, prod restore hard block)');
}

async function testCertInLogSinkDelivery() {
  const badSink = await deliverLogBatchToSink(
    [{ tsUtc: new Date().toISOString(), tsIst: toIstIso(), service: 'durusto-api', level: 'INFO', code: 'TEST' }],
    { sinkUrl: 'http://127.0.0.1:9999/logs' }
  );
  assert.equal(badSink.ok, false);
  assert.equal(badSink.errorCode, 'INVALID_OR_UNSAFE_SINK_URL');

  let receivedPayload = '';
  let receivedAuth = '';
  const server = http.createServer((req, res) => {
    receivedAuth = String(req.headers.authorization || '');
    req.on('data', (chunk) => { receivedPayload += String(chunk); });
    req.on('end', () => {
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accepted: true }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    const res = await deliverLogBatchToSink(
      [
        {
          tsUtc: '2026-12-23T06:00:00.000Z',
          tsIst: '2026-12-23T11:30:00+05:30',
          service: 'durusto-api',
          level: 'WARN',
          code: 'PROBE_EVENT',
          meta: { email: 'secret@example.com', phone: '9876543210', detail: 'Bearer secret_token_value' },
        },
      ],
      {
        sinkUrl: `http://127.0.0.1:${addr.port}/ingest`,
        sinkToken: 'test-sink-bearer',
        allowTestLoopback: true,
      }
    );
    assert.equal(res.ok, true);
    assert.equal(res.status, 202);
    assert.equal(receivedAuth, 'Bearer test-sink-bearer');
    assert.ok(!receivedPayload.includes('secret@example.com'));
    assert.ok(!receivedPayload.includes('9876543210'));
    assert.ok(!receivedPayload.includes('secret_token_value'));
    assert.ok(receivedPayload.includes('+05:30'));
    assert.equal(getLogSinkStatus().indian180DayRetentionVerified, false);
    console.log('PASS [9] CERT-In log sink SSRF guard, redaction, IST/UTC timestamps & loopback mock delivery');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function waitReady(base: string) {
  for (let i = 0; i < 35; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function testProductionServerSecurityEnforcement() {
  const port = 3457;
  const child = spawn('node', ['server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      GEMINI_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      MAPPLS_CLIENT_ID: '',
      MAPPLS_CLIENT_SECRET: '',
      MAPPLS_REST_KEY: '',
      ALLOW_DEMO_OTP: 'false',
      SMS_PROVIDER: '',
      SMS_API_KEY: '',
      SMS_SENDER_ID: '',
      FIREBASE_APP_CHECK_ENFORCED: 'false',
      REQUIRE_REDIS_RATE_LIMIT: 'false',
      REDIS_URL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    assert.ok(await waitReady(base), 'Production server.js did not become ready');

    // Minimal /api/health + headers + separate health limiter
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('permissions-policy'));
    assert.ok(healthRes.headers.get('strict-transport-security')?.includes('max-age='));
    assert.ok(healthRes.headers.get('content-security-policy'));
    assert.ok(healthRes.headers.get('x-request-id'));
    assert.ok(healthRes.headers.get('ratelimit-limit'));
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.ok, true);
    assert.equal('integrations' in healthBody, false);
    assert.equal('authenticationAndIntegrity' in healthBody, false);

    // X-Consent-AI must NOT appear in CORS allowed headers
    const corsPre = await fetch(`${base}/api/ai/classify`, {
      method: 'OPTIONS',
      headers: { Origin: base, 'Access-Control-Request-Method': 'POST' },
    });
    const allowHeaders = (corsPre.headers.get('access-control-allow-headers') || '').toLowerCase();
    assert.ok(!allowHeaders.includes('x-consent-ai'), 'X-Consent-AI must be removed from CORS allowed headers');

    // Admin-only /api/security/status MUST return 401 (unauth & forged JWT)
    assert.equal((await fetch(`${base}/api/security/status`)).status, 401);
    const forgedJwt = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmYWtlIiwiZW1haWwiOiJyaW5hcGF0aGFrNDcwQGdtYWlsLmNvbSIsImVtYWlsX3ZlcmlmaWVkIjp0cnVlfQ.ZmFrZV9zaWduYXR1cmU';
    assert.equal((await fetch(`${base}/api/security/status`, { headers: { Authorization: `Bearer ${forgedJwt}` } })).status, 401);

    // Public privacy notice remains accessible
    const noticeRes = await fetch(`${base}/api/compliance/notice`);
    assert.equal(noticeRes.status, 200);
    const noticeBody = (await noticeRes.json()) as { noticeVersion: string; agePolicy: { minimumAgeYears: number } };
    assert.equal(noticeBody.noticeVersion, PRIVACY_NOTICE_VERSION);
    assert.equal(noticeBody.agePolicy.minimumAgeYears, 18);

    // Sensitive routes fail closed with 401 (even with spoofed X-Consent-AI: granted)
    assert.equal((await fetch(`${base}/api/compliance/dual-deadline`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ detectedAt: '2026-12-23T06:00:00Z', certInRequired: true, dpdpBreachRequired: true }) })).status, 401);
    assert.equal((await fetch(`${base}/api/security/log-sink-test`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/api/ai/classify`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Consent-AI': 'granted' }, body: JSON.stringify({ problemText: 'Water leaking under sink' }) })).status, 401);
    assert.equal((await fetch(`${base}/api/media/upload-signature`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repairId: 'REP-1', stage: 'BEFORE', fileName: 'a.mp4', mimeType: 'video/mp4', sizeBytes: 1000 }) })).status, 401);
    assert.equal((await fetch(`${base}/api/otp/issue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '+919845011223', purpose: 'START_SERVICE' }) })).status, 401);
    assert.equal((await fetch(`${base}/api/otp/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entered: '1234', expected: '1234', purpose: 'START_SERVICE' }) })).status, 401);

    // Pre-parse IP limiter & HPP & malformed JSON & oversized >100kb payload (413) & prototype pollution (400)
    const hppRes = await fetch(`${base}/api/mappls/autosuggest?query=abc&query=def`);
    assert.equal(hppRes.status, 400);
    assert.ok(hppRes.headers.get('ratelimit-limit'), 'preParseIpLimiter must run before JSON parsing');

    const badJsonRes = await fetch(`${base}/api/compliance/dual-deadline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonText = await badJsonRes.text();
    assert.ok(!badJsonText.includes('at ') && !badJsonText.includes('SyntaxError'));

    const bigBody = JSON.stringify({ pad: 'A'.repeat(120_000) });
    const bigRes = await fetch(`${base}/api/compliance/dual-deadline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigBody,
    });
    assert.equal(bigRes.status, 413, 'Oversized standard JSON body (>100kb) must return 413');

    const ppHttpRes = await fetch(`${base}/api/compliance/dual-deadline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"detectedAt":"2026-12-23T06:00:00Z","constructor":{"prototype":{"admin":true}}}',
    });
    assert.equal(ppHttpRes.status, 400, 'HTTP prototype pollution payload must return 400');

    console.log('PASS [10] Compiled server.js enforcement: 401 fail-closed, CORS X-Consent-AI removed, 413 oversized, 400 malformed/HPP/PP');
  } finally {
    child.kill('SIGTERM');
  }
}

async function testRequireRedisAndDemoOtpStartupBlocks() {
  // 1. ALLOW_DEMO_OTP=true in production MUST exit non-zero
  const demoCheck = spawnSync('node', ['server.js'], {
    env: { ...process.env, NODE_ENV: 'production', PORT: '3459', ALLOW_DEMO_OTP: 'true' },
    encoding: 'utf8',
    timeout: 6000,
  });
  assert.notEqual(demoCheck.status, 0, 'Production server must refuse to boot with ALLOW_DEMO_OTP=true');

  // 2. REQUIRE_REDIS_RATE_LIMIT=true without REDIS_URL fails closed with 503
  const port = 3458;
  const child = spawn('node', ['server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      REQUIRE_REDIS_RATE_LIMIT: 'true',
      REDIS_URL: '',
      ALLOW_DEMO_OTP: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    assert.ok(await waitReady(base), 'Server with REQUIRE_REDIS_RATE_LIMIT=true did not become ready');
    const res = await fetch(`${base}/api/ai/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemText: 'Leaky pipe' }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, 'RATE_LIMIT_STORE_UNAVAILABLE');
    console.log('PASS [11] Prod startup blocks ALLOW_DEMO_OTP=true & REQUIRE_REDIS_RATE_LIMIT=true fails safely (503)');
  } finally {
    child.kill('SIGTERM');
  }
}

async function testAiMinimizationAndAppCheck() {
  // 1. Deterministic PII minimization before outbound Gemini calls
  const raw = 'Tap leaking near sink. Call 9845011223 or email anita@example.com, Aadhaar 1234 5678 9012, PAN ABCDE1234F, Bearer tok_secret123';
  const minimized = minimizeTextForAi(raw);
  assert.ok(minimized.redactedCount >= 5, `Expected >=5 PII redactions, got ${minimized.redactedCount}`);
  for (const leak of ['9845011223', 'anita@example.com', '1234 5678 9012', 'ABCDE1234F', 'tok_secret123']) {
    assert.ok(!minimized.text.includes(leak), `minimizeTextForAi leaked: ${leak}`);
  }
  assert.ok(minimized.text.includes('Tap leaking near sink.'), 'Must preserve non-PII service description');

  // 2. Mappls SSRF allowlist rejects attacker host overrides
  assert.equal(isSafeExternalUrl('https://outpost.mappls.com/api/security/oauth/token', ['mappls.com', 'mapmyindia.com']), true);
  assert.equal(isSafeExternalUrl('https://evil.example.com/api/security/oauth/token', ['mappls.com', 'mapmyindia.com']), false);
  assert.equal(isSafeExternalUrl('http://atlas.mappls.com/api/places/search/json', ['mappls.com', 'mapmyindia.com']), false);

  // 3. App Check fail-closed when FIREBASE_APP_CHECK_ENFORCED=true
  const prevEnf = process.env.FIREBASE_APP_CHECK_ENFORCED;
  try {
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
    let acStatus = 0;
    let acCode = '';
    let acNext = false;
    await verifyAppCheck(
      { headers: { 'x-appcheck-bypass': 'true' }, method: 'POST', path: '/api/ai/classify' } as unknown as AuthedRequest,
      { status: (c: number) => { acStatus = c; return { json: (o: { code?: string }) => { acCode = o.code || ''; } }; } } as unknown as Response,
      () => { acNext = true; }
    );
    assert.equal(acStatus, 401);
    assert.equal(acCode, 'APP_CHECK_REQUIRED');
    assert.equal(acNext, false);

    acStatus = 0;
    acCode = '';
    await verifyAppCheck(
      { headers: { 'x-firebase-appcheck': 'not.a.valid.token' }, method: 'POST', path: '/api/ai/classify' } as unknown as AuthedRequest,
      { status: (c: number) => { acStatus = c; return { json: (o: { code?: string }) => { acCode = o.code || ''; } }; } } as unknown as Response,
      () => { acNext = true; }
    );
    assert.equal(acStatus, 401);
    assert.equal(acCode, 'APP_CHECK_INVALID');
    assert.equal(acNext, false);
  } finally {
    if (prevEnf === undefined) delete process.env.FIREBASE_APP_CHECK_ENFORCED;
    else process.env.FIREBASE_APP_CHECK_ENFORCED = prevEnf;
  }

  console.log('PASS [12] AI PII minimization, Mappls SSRF host allowlist & fail-closed App Check enforcement');
}

function testAutonomousAuditRemediations() {
  // 1. PHONE_VERIFY OTP purpose is tracked distinctly and triggers progressive lockout after 3 failures
  const reqPhone = {
    ip: '198.51.100.77',
    auth: { uid: 'u_otp_pv' },
    body: { purpose: 'PHONE_VERIFY' },
  } as unknown as AuthedRequest;
  const reqStart = {
    ip: '198.51.100.77',
    auth: { uid: 'u_otp_pv' },
    body: { purpose: 'START_SERVICE' },
  } as unknown as AuthedRequest;
  for (let i = 0; i < 3; i += 1) recordOtpResult(reqPhone, false);

  let phoneBlockedStatus = 0;
  let phoneBlockedNext = false;
  otpAbuseGuard(
    reqPhone,
    {
      setHeader: () => undefined,
      status: (c: number) => {
        phoneBlockedStatus = c;
        return { json: () => undefined };
      },
    } as unknown as Response,
    () => { phoneBlockedNext = true; }
  );
  assert.equal(phoneBlockedStatus, 429, 'PHONE_VERIFY must enter lockout after 3 failed verifications');
  assert.equal(phoneBlockedNext, false);

  // Separate purpose bucket (START_SERVICE) must not be conflated with PHONE_VERIFY
  let startNext = false;
  otpAbuseGuard(
    reqStart,
    { setHeader: () => undefined, status: () => ({ json: () => undefined }) } as unknown as Response,
    () => { startNext = true; }
  );
  assert.equal(startNext, true, 'START_SERVICE OTP bucket must remain independent of PHONE_VERIFY');
  recordOtpResult(reqPhone, true);

  // 2. Verify server.ts actively invokes recordOtpResult on /api/otp/verify
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.ok(serverSrc.includes('recordOtpResult(req, result.verified)'), 'server.ts must call recordOtpResult(req, result.verified)');

  // 3. Verify firestore.rules locks counterparty agreement fields, role binding, integer version & HTTPS evidence URLs
  const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  assert.ok(rulesSrc.includes("request.resource.data.get('proAgreedVersion', 0) == resource.data.get('proAgreedVersion', 0)"));
  assert.ok(rulesSrc.includes("request.resource.data.get('userAgreedVersion', 0) == resource.data.get('userAgreedVersion', 0)"));
  assert.ok(rulesSrc.includes("version == 'v' + string(incoming().version)"));
  assert.ok(rulesSrc.includes("data.version is int"));
  assert.ok(rulesSrc.includes("incoming().url.matches('^https://.+')"));

  // 4. Verify SafeImage, Mappls /styles URL sanitization & firestoreService consent/eligibility fixes
  const safeImgSrc = fs.readFileSync(path.resolve('src/components/SafeImage.tsx'), 'utf8');
  assert.ok(safeImgSrc.includes('isSafeImageSrc') && safeImgSrc.includes("parsed.protocol === 'https:'"));
  const mapplsSrc = fs.readFileSync(path.resolve('server/mappls.ts'), 'utf8');
  assert.ok(mapplsSrc.includes('isSafeExternalUrl(s.imageUrl, ALLOWED_MAPPLS_HOSTS)'));
  const fsSvcSrc = fs.readFileSync(path.resolve('src/lib/firestoreService.ts'), 'utf8');
  assert.ok(fsSvcSrc.includes('withdrawnAt: toIso(data.withdrawnAt)'));
  assert.ok(!fsSvcSrc.includes('export async function acceptInvitationTx'), 'Legacy client acceptInvitationTx must stay removed');
  const schedSrc = fs.readFileSync(path.resolve('server/scheduling.ts'), 'utf8');
  assert.ok(schedSrc.includes('RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)'));

  console.log('PASS [13] PHONE_VERIFY OTP lockout wiring, rule anti-spoof invariants & URL/consent/eligibility regressions');
}

async function testRootLevelArchitectureRemediations() {
  // 1. Setting SMS_PROVIDER env vars WITHOUT a wired outbound adapter MUST fail closed (never fake 201!)
  const savedSms = { p: process.env.SMS_PROVIDER, k: process.env.SMS_API_KEY, s: process.env.SMS_SENDER_ID };
  try {
    process.env.SMS_PROVIDER = 'msg91';
    process.env.SMS_API_KEY = 'fake-test-key-not-live';
    process.env.SMS_SENDER_ID = 'DURUST';
    const adapterSvc = new ServerOtpService();
    const issueRes = adapterSvc.issueChallenge({
      uid: 'u_adp',
      phone: '+919845011223',
      purpose: 'START_SERVICE',
      repairId: 'REP-200',
      assignedProId: 'pro_a',
    });
    assert.equal(issueRes.ok, false);
    assert.equal(issueRes.statusCode, 503);
    assert.equal(issueRes.code, 'SMS_ADAPTER_NOT_IMPLEMENTED');
    const verifyRes = adapterSvc.verifyChallenge({
      challengeId: 'chl_0123456789abcdef01234567',
      uid: 'u_adp',
      phone: '+919845011223',
      purpose: 'START_SERVICE',
      repairId: 'REP-200',
      assignedProId: 'pro_a',
      enteredCode: '123456',
    });
    assert.equal(verifyRes.verified, false);
    assert.equal(verifyRes.statusCode, 503);
    assert.equal(verifyRes.code, 'SMS_ADAPTER_NOT_IMPLEMENTED');
  } finally {
    if (savedSms.p === undefined) delete process.env.SMS_PROVIDER; else process.env.SMS_PROVIDER = savedSms.p;
    if (savedSms.k === undefined) delete process.env.SMS_API_KEY; else process.env.SMS_API_KEY = savedSms.k;
    if (savedSms.s === undefined) delete process.env.SMS_SENDER_ID; else process.env.SMS_SENDER_ID = savedSms.s;
  }

  // 2. assignedProId binding & idempotency key deduplication & concurrent verification single-use
  const nowMs = Date.parse('2026-12-24T09:00:00Z');
  const otp = new ServerOtpService(() => nowMs);
  let sentCode = '';
  const first = otp.issueChallenge({
    uid: 'u_bind',
    phone: '+919845099887',
    purpose: 'START_SERVICE',
    repairId: 'REP-BIND-1',
    assignedProId: 'pro_original',
    idempotencyKey: 'idem_key_123456',
    allowDevBypassForTest: true,
    smsSender: (_p, c) => { sentCode = c; },
  });
  assert.equal(first.ok, true);
  // Same idempotencyKey returns exact same challengeId instead of hitting resend cooldown
  const retry = otp.issueChallenge({
    uid: 'u_bind',
    phone: '+919845099887',
    purpose: 'START_SERVICE',
    repairId: 'REP-BIND-1',
    assignedProId: 'pro_original',
    idempotencyKey: 'idem_key_123456',
    allowDevBypassForTest: true,
  });
  assert.equal(retry.ok, true);
  assert.equal(retry.challengeId, first.challengeId);

  // Reassigned professional mismatch MUST fail
  const wrongPro = otp.verifyChallenge({
    challengeId: first.challengeId!,
    uid: 'u_bind',
    phone: '+919845099887',
    purpose: 'START_SERVICE',
    repairId: 'REP-BIND-1',
    assignedProId: 'pro_reassigned',
    enteredCode: sentCode,
    allowDevBypassForTest: true,
  });
  assert.equal(wrongPro.verified, false);
  assert.equal(wrongPro.code, 'CHALLENGE_BINDING_MISMATCH');

  // Concurrent verification allows strictly 1 success and rejects replay
  const [v1, v2] = await Promise.all([
    Promise.resolve(otp.verifyChallenge({
      challengeId: first.challengeId!,
      uid: 'u_bind',
      phone: '+919845099887',
      purpose: 'START_SERVICE',
      repairId: 'REP-BIND-1',
      assignedProId: 'pro_original',
      enteredCode: sentCode,
      allowDevBypassForTest: true,
    })),
    Promise.resolve(otp.verifyChallenge({
      challengeId: first.challengeId!,
      uid: 'u_bind',
      phone: '+919845099887',
      purpose: 'START_SERVICE',
      repairId: 'REP-BIND-1',
      assignedProId: 'pro_original',
      enteredCode: sentCode,
      allowDevBypassForTest: true,
    })),
  ]);
  const wins = [v1, v2].filter((r) => r.verified);
  assert.equal(wins.length, 1, 'Exactly one concurrent OTP verification must succeed');
  assert.ok([v1, v2].some((r) => r.code === 'OTP_REPLAYED'), 'Second concurrent attempt must hit OTP_REPLAYED');

  // 3. Static-contract verification for root-level backend & frontend fixes
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.ok(serverSrc.includes('hasValidImageMagicBytes'), 'AI route must validate image magic bytes');
  assert.ok(serverSrc.includes('<user_issue_data>'), 'AI route must delimit untrusted user input');
  assert.ok(serverSrc.includes("const deliveryType = 'authenticated'") && serverSrc.includes("createHash('sha256')"), 'Cloudinary signing must enforce type=authenticated and sha256');
  assert.ok(serverSrc.includes('BOOKING_REQUIRED_FOR_OTP') && serverSrc.includes('verifyBookingParticipant'), 'OTP routes must bind to verified booking participants');
  assert.ok(serverSrc.includes('isProd\n    ? allowedOrigins.has(origin)'), 'Prod CORS must require explicit allowlist without trusting Host header');

  const mapplsSrc = fs.readFileSync(path.resolve('server/mappls.ts'), 'utf8');
  assert.equal((mapplsSrc.match(/redirect:\s*'error'/g) || []).length, 2, 'Mappls OAuth & JSON fetches must block redirects');
  const secSrc = fs.readFileSync(path.resolve('server/security.ts'), 'utf8');
  assert.ok(secSrc.includes("redirect: 'error'"), 'CERT-In log sink fetch must block redirects');

  const fsSvcSrc = fs.readFileSync(path.resolve('src/lib/firestoreService.ts'), 'utf8');
  assert.ok(!fsSvcSrc.includes('patch.startOtp'), 'confirmAgreementTx must never write client-generated startOtp');
  const ctxSrc = fs.readFileSync(path.resolve('src/context/DurustoContext.tsx'), 'utf8');
  assert.ok(!ctxSrc.includes('if (isLive && firebaseUser && !req.isDemo)'), 'Live OTP verify must not exempt spoofable req.isDemo');
  assert.ok(ctxSrc.includes("Live SMS start-OTP verification is disabled"), 'Live start-OTP verify must fail closed unconditionally');
  assert.ok(ctxSrc.includes("Live SMS completion-OTP verification is disabled"), 'Live completion-OTP verify must fail closed unconditionally');

  const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  assert.ok(rulesSrc.includes("againstProId == get(/databases/$(database)/documents/serviceRequests/$(incoming().requestId)).data.assignedProId"), 'Complaints must validate againstProId against booking');
  assert.ok(rulesSrc.includes("let changed = reqData.diff(resData).affectedKeys();"), 'serviceRequests update must compute affectedKeys() once');
  assert.ok(rulesSrc.includes("!changed.hasAny(['startOtp', 'completionOtp'])"), 'Non-demo bookings must block client OTP writes');
  assert.ok(rulesSrc.includes("'ESTIMATE_APPROVED'"), 'Pro updates must block self-approving ESTIMATE_APPROVED');

  console.log('PASS [14] Root-level OTP adapter honesty, assignedProId/idempotency/concurrency, AI/media/CORS/redirect & complaint/OTP rule invariants');
}

function testMission01ClosureGuards() {
  // 1. SmsProviderAdapter contract & honest default-unregistered state
  assert.equal(getSmsProviderAdapter(), null, 'No SMS adapter may be pre-registered by default');
  assert.equal(isSmsAdapterImplemented(), false, 'isSmsAdapterImplemented must be false until a real adapter is registered');
  assert.equal(getOtpProviderStatus().smsAdapterId, 'NONE');

  const fakeAdapter: SmsProviderAdapter = {
    id: 'mock_dlt_test_only',
    supportsDlt: true,
    async sendOtp() {
      return { accepted: false, errorCode: 'UNIT_TEST_ONLY' };
    },
  };
  registerSmsProviderAdapter(fakeAdapter);
  try {
    assert.equal(isSmsAdapterImplemented(), true);
    assert.equal(getOtpProviderStatus().smsAdapterId, 'mock_dlt_test_only');
    assert.equal(getOtpProviderStatus().smsAdapterSupportsDlt, true);
  } finally {
    registerSmsProviderAdapter(null);
  }
  assert.equal(isSmsAdapterImplemented(), false, 'Clearing SMS adapter must restore fail-closed state');

  // 2. setTestAuthorityStore must refuse mock injection when NODE_ENV === 'production'
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(
      () =>
        setTestAuthorityStore({
          mode: 'INJECTED_MOCK',
          async getUserAccount() {
            return null;
          },
          async getProfessional() {
            return null;
          },
          async getConsentRecords() {
            return [];
          },
          async getBookingByIdOrRepairId() {
            return null;
          },
        }),
      /TEST_AUTHORITY_STORE_FORBIDDEN_IN_PRODUCTION/
    );
    // Clearing to null remains allowed for teardown safety
    setTestAuthorityStore(null);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }

  // 3. AI Zod output validation & Cloudinary direct-upload contract invariants
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.ok(serverSrc.includes('AiOutputSchema.safeParse'), 'AI route must validate model JSON output with Zod');
  assert.ok(serverSrc.includes('stripCtrl'), 'AI route must strip control characters from returned text');
  assert.ok(serverSrc.includes("https://api.cloudinary.com/v1_1/"), 'Cloudinary signature route must emit pinned uploadUrl');

  const bwSrc = fs.readFileSync(path.resolve('src/components/BookingWorkspace.tsx'), 'utf8');
  assert.ok(bwSrc.includes("const expectedPrefix = 'https://api.cloudinary.com/v1_1/'"), 'Client must validate Cloudinary upload endpoint prefix');
  assert.ok(bwSrc.includes("secureUrl.startsWith('https://res.cloudinary.com/')"), 'Client must validate returned Cloudinary secure_url host');
  assert.ok(!bwSrc.includes('api_secret') && !bwSrc.includes('CLOUDINARY_API_SECRET'), 'Client must never reference Cloudinary API secret');

  // 4. Hardened Firestore rules static invariants
  const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
  assert.ok(rulesSrc.includes("(!('isDemo' in incoming()) || incoming().isDemo == false)"), 'serviceRequests create must block client isDemo: true');
  assert.ok(rulesSrc.includes("incoming().mediaType in ['video', 'image', 'photo', 'skipped']"), 'evidence create must allowlist mediaType');
  assert.ok(rulesSrc.includes("incoming().storageProvider in ['CLOUDINARY', 'LOCAL_PREVIEW_ONLY', 'EXCEPTION_LOGGED']"), 'evidence create must allowlist storageProvider');
  assert.ok(rulesSrc.includes("!isTerminalRequestStatus(get(/databases/$(database)/documents/serviceRequests/$(requestId)).data.status)"), 'evidence/agreement writes must block terminal statuses');
  assert.ok(rulesSrc.includes("!isTerminalRequestStatus(getAfter(/databases/$(database)/documents/serviceRequests/$(requestId)).data.status)"), 'message/agreement creates must block terminal statuses');
  assert.ok(rulesSrc.includes("data.photoUrl.matches('^https://.+')"), 'photoUrl must enforce HTTPS scheme');
  assert.ok(rulesSrc.includes("data.category is string && data.category.size() >= 1 && data.category.size() <= 120"), 'incidentRegisters category must be bounded');
  assert.ok(rulesSrc.includes("data.assignedProId == null"), 'complaints create must reject null againstProId when a pro is assigned');

  console.log('PASS [15] Mission 01 SmsProviderAdapter contract, prod mock-store guard, AI Zod output validation, Cloudinary direct upload & Firestore rule closures');
}

async function testCloudinaryPrivateMediaAndBackupAutomation() {
  const testConfig = {
    cloudName: 'durusto-unit-test',
    apiKey: 'test_key_public',
    apiSecret: 'unit_test_secret_never_real',
  };
  const booking = {
    id: 'req_media_1',
    repairId: 'REP-MEDIA-1',
    userId: 'user_owner_1',
    assignedProId: 'pro_assigned_1',
    status: 'CONFIRMED',
    categoryId: 'plumbing',
  };
  const disputedBooking = { ...booking, status: 'DISPUTED' };
  const validPublicId = 'durusto/repairs/REP-MEDIA-1/before/REP-MEDIA-1_abcd1234';
  const otherBookingPublicId = 'durusto/repairs/REP-OTHER-9/before/REP-OTHER-9_abcd1234';

  // 1. Public ID & cross-booking validation
  assert.equal(validateCloudinaryPublicId(validPublicId, 'REP-MEDIA-1').valid, true);
  assert.equal(validateCloudinaryPublicId(otherBookingPublicId, 'REP-MEDIA-1').statusCode, 403);
  assert.equal(validateCloudinaryPublicId(otherBookingPublicId, 'REP-MEDIA-1').code, 'MEDIA_BOOKING_MISMATCH');
  assert.equal(validateCloudinaryPublicId('../etc/passwd', 'REP-MEDIA-1').statusCode, 400);
  assert.equal(validateCloudinaryPublicId('durusto/kyc/user_owner_1/aadhaar', 'REP-MEDIA-1').statusCode, 400);
  assert.equal(validateCloudinaryPublicId('durusto/repairs/REP-MEDIA-1/before/x%2e%2e', 'REP-MEDIA-1').statusCode, 400);

  // 2. Signed private delivery URL generation, clamping, secret omission & expiry check
  const nowSec = 1_766_000_000;
  const signed = buildSignedPrivateDeliveryUrl({
    config: testConfig,
    resourceType: 'video',
    publicId: validPublicId,
    expiresInSec: 99999, // clamped to max 900s
    nowSec,
  });
  assert.ok(signed.deliveryUrl.startsWith('https://api.cloudinary.com/v1_1/durusto-unit-test/video/download?'));
  assert.equal(signed.ttlSec, 900);
  assert.equal(signed.type, 'authenticated');
  assert.equal(signed.signatureAlgorithm, 'sha256');
  assert.ok(!signed.deliveryUrl.includes(testConfig.apiSecret), 'Signed delivery URL must never expose apiSecret');
  assert.equal(isSignedDeliveryExpired(signed.expiresAtUnix, nowSec + 899), false);
  assert.equal(isSignedDeliveryExpired(signed.expiresAtUnix, nowSec + 900), true);

  // 3. Deletion authorization (RBAC + dispute legal hold)
  assert.equal(authorizeMediaDeletion({ uid: 'user_owner_1', isAdmin: false, booking, reason: 'ADMIN_TAKEDOWN' }).statusCode, 403);
  assert.equal(authorizeMediaDeletion({ uid: 'admin_1', isAdmin: true, booking, reason: 'ADMIN_TAKEDOWN' }).allowed, true);
  assert.equal(authorizeMediaDeletion({ uid: 'pro_assigned_1', isAdmin: false, booking, reason: 'CUSTOMER_ERASURE' }).statusCode, 403);
  assert.equal(authorizeMediaDeletion({ uid: 'outsider_1', isAdmin: false, booking, reason: 'ORPHAN_CLEANUP' }).statusCode, 403);
  assert.equal(authorizeMediaDeletion({ uid: 'user_owner_1', isAdmin: false, booking: disputedBooking, reason: 'CUSTOMER_ERASURE' }).statusCode, 409);
  assert.equal(authorizeMediaDeletion({ uid: 'admin_1', isAdmin: true, booking: disputedBooking, reason: 'CUSTOMER_ERASURE' }).allowed, true);

  // 4. Missing credentials, destroy success, duplicate deletion & prod mock-transport guard
  clearDeletedMediaTrackingForTests();
  const unconfiguredDelete = await executeCloudinaryDestroy({
    config: null,
    resourceType: 'video',
    publicId: validPublicId,
    nowSec,
  });
  assert.equal(unconfiguredDelete.statusCode, 503);
  assert.equal(unconfiguredDelete.code, 'CLOUDINARY_NOT_CONFIGURED');

  let destroyCalls = 0;
  setTestMediaDestroyTransport(async (req) => {
    destroyCalls += 1;
    assert.ok(req.url.startsWith('https://api.cloudinary.com/v1_1/durusto-unit-test/video/destroy'));
    assert.equal(req.body.get('type'), 'authenticated');
    assert.ok(!req.body.toString().includes(testConfig.apiSecret));
    return { ok: true, status: 200, json: { result: 'ok' } };
  });
  try {
    const firstDel = await executeCloudinaryDestroy({
      config: testConfig,
      resourceType: 'video',
      publicId: validPublicId,
      nowSec,
    });
    assert.equal(firstDel.deleted, true);
    assert.equal(firstDel.statusCode, 200);
    assert.equal(destroyCalls, 1);

    const dupDel = await executeCloudinaryDestroy({
      config: testConfig,
      resourceType: 'video',
      publicId: validPublicId,
      nowSec,
    });
    assert.equal(dupDel.deleted, false);
    assert.equal(dupDel.alreadyDeleted, true);
    assert.equal(dupDel.statusCode, 409);
    assert.equal(dupDel.code, 'MEDIA_ALREADY_DELETED');
    assert.equal(destroyCalls, 1, 'Duplicate delete must not call upstream twice');

    // Upstream not-found returns 404 MEDIA_NOT_FOUND
    const notFoundId = 'durusto/repairs/REP-MEDIA-1/after/REP-MEDIA-1_nf01';
    setTestMediaDestroyTransport(async () => ({ ok: true, status: 200, json: { result: 'not found' } }));
    const nfRes = await executeCloudinaryDestroy({ config: testConfig, resourceType: 'image', publicId: notFoundId, nowSec });
    assert.equal(nfRes.deleted, false);
    assert.equal(nfRes.statusCode, 404);
    assert.equal(nfRes.code, 'MEDIA_NOT_FOUND');

    // Upstream non-OK HTTP status returns 502 MEDIA_DELETE_FAILED
    const httpErrId = 'durusto/repairs/REP-MEDIA-1/after/REP-MEDIA-1_err01';
    setTestMediaDestroyTransport(async () => ({ ok: false, status: 500, json: { error: { message: 'upstream' } } }));
    const httpErrRes = await executeCloudinaryDestroy({ config: testConfig, resourceType: 'video', publicId: httpErrId, nowSec });
    assert.equal(httpErrRes.deleted, false);
    assert.equal(httpErrRes.statusCode, 502);
    assert.equal(httpErrRes.code, 'MEDIA_DELETE_FAILED');

    // Upstream unexpected result string returns 502 MEDIA_DELETE_FAILED
    const badResultId = 'durusto/repairs/REP-MEDIA-1/after/REP-MEDIA-1_bad01';
    setTestMediaDestroyTransport(async () => ({ ok: true, status: 200, json: { result: 'pending' } }));
    const badRes = await executeCloudinaryDestroy({ config: testConfig, resourceType: 'video', publicId: badResultId, nowSec });
    assert.equal(badRes.deleted, false);
    assert.equal(badRes.statusCode, 502);
    assert.equal(badRes.code, 'MEDIA_DELETE_FAILED');

    // Network/timeout throw returns 502 MEDIA_DELETE_FAILED without leaking secrets
    const netErrId = 'durusto/repairs/REP-MEDIA-1/after/REP-MEDIA-1_net01';
    setTestMediaDestroyTransport(async () => { throw new Error('AbortError: timeout'); });
    const netRes = await executeCloudinaryDestroy({ config: testConfig, resourceType: 'video', publicId: netErrId, nowSec });
    assert.equal(netRes.deleted, false);
    assert.equal(netRes.statusCode, 502);
    assert.equal(netRes.code, 'MEDIA_DELETE_FAILED');
    assert.equal(netRes.message.includes(testConfig.apiSecret), false);
  } finally {
    setTestMediaDestroyTransport(null);
    clearDeletedMediaTrackingForTests();
  }

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(
      () =>
        setTestMediaDestroyTransport(async () => ({ ok: true, status: 200, json: { result: 'ok' } })),
      /TEST_MEDIA_TRANSPORT_FORBIDDEN_IN_PRODUCTION/
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }

  // 5. Unauthenticated live server.js checks on new media delivery/delete endpoints
  const child = spawn('node', ['server.js'], {
    env: { ...process.env, NODE_ENV: 'production', PORT: '3461', ALLOW_DEMO_OTP: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('server.js startup timeout')), 10_000);
      const onData = (buf: Buffer) => {
        const text = buf.toString();
        if (text.includes('SERVER_STARTUP_READY') || text.includes('listening on')) {
          clearTimeout(timeout);
          resolve();
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.once('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });

    const unauthDelivery = await fetch('http://127.0.0.1:3461/api/media/delivery-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repairId: 'REP-1', publicId: validPublicId, resourceType: 'video' }),
    });
    assert.equal(unauthDelivery.status, 401);

    const unauthDeletePost = await fetch('http://127.0.0.1:3461/api/media/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repairId: 'REP-1', publicId: validPublicId, resourceType: 'video', reason: 'CUSTOMER_ERASURE' }),
    });
    assert.equal(unauthDeletePost.status, 401);

    const unauthDeleteVerb = await fetch('http://127.0.0.1:3461/api/media/evidence', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repairId: 'REP-1', publicId: validPublicId, resourceType: 'video', reason: 'CUSTOMER_ERASURE' }),
    });
    assert.equal(unauthDeleteVerb.status, 401);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }

  // 6. Backup script --validate-only, retention check & manifest output + CI workflow invariants
  const tmpManifest = path.resolve('/tmp/durusto-backup-manifest-test.json');
  const validateRun = spawnSync(
    'bash',
    ['scripts/backup-firestore.sh', '--validate-only', '--retention-days', '180', '--manifest-out', tmpManifest],
    { encoding: 'utf8' }
  );
  assert.equal(validateRun.status, 0, validateRun.stderr);
  assert.ok(validateRun.stdout.includes('VALIDATION PASSED'));
  const manifest = JSON.parse(fs.readFileSync(tmpManifest, 'utf8'));
  assert.equal(manifest.projectId, 'wise-leaf-ljp90');
  assert.equal(manifest.databaseId, 'ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9');
  assert.equal(manifest.backupAndRestoreVerified, false);
  fs.unlinkSync(tmpManifest);

  const lowRetention = spawnSync('bash', ['scripts/backup-firestore.sh', '--validate-only', '--retention-days', '7'], {
    encoding: 'utf8',
  });
  assert.equal(lowRetention.status, 2);
  const badWebhook = spawnSync(
    'bash',
    ['scripts/backup-firestore.sh', '--validate-only', '--alert-webhook-url', 'http://insecure.example.com/hook'],
    { encoding: 'utf8' }
  );
  assert.equal(badWebhook.status, 2);

  const ciYml = fs.readFileSync(path.resolve('.github/workflows/firestore-rules-ci.yml'), 'utf8');
  assert.ok(ciYml.includes('contents: read'), 'CI must declare minimal contents: read permission');
  assert.ok(ciYml.includes('java-version: "25"'), 'CI must install JDK 25 for Firestore Emulator v1.23+');
  assert.ok(ciYml.includes('durusto-rules-test'), 'CI must run emulator against isolated test project');
  assert.ok(!ciYml.includes('firebase deploy'), 'CI must never deploy production rules');

  console.log('PASS [16] Cloudinary private delivery, deletion RBAC/legal-hold/idempotency, unauth 401s, backup automation & CI invariants');
}

async function testPhase2FirebaseAppCheckAndStartupGates() {
  const prevEnf = process.env.FIREBASE_APP_CHECK_ENFORCED;
  const prevNodeEnv = process.env.NODE_ENV;
  const savedEnvKeys = [
    'STRICT_PROD_STARTUP',
    'FIREBASE_APP_CHECK_DEBUG_TOKEN',
    'FIREBASE_PROJECT_ID',
    'FIRESTORE_DATABASE_ID',
    'APP_URL',
    'RENDER_EXTERNAL_URL',
    'CORS_ALLOWED_ORIGINS',
    'OTP_HMAC_SECRET',
    'REDIS_URL',
    'REQUIRE_REDIS_RATE_LIMIT',
    'SMS_PROVIDER',
    'SMS_API_KEY',
    'CERTIN_LOG_SINK_URL',
    'GEMINI_API_KEY',
    'CLOUDINARY_CLOUD_NAME',
    'MAPPLS_CLIENT_ID',
    'MAPPLS_REST_KEY',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of savedEnvKeys) saved[k] = process.env[k];

  try {
    // 1. Unenforced mode: passes without X-Firebase-AppCheck and does NOT set appCheckVerified=true
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'false';
    const unenfReq = {
      headers: {},
      method: 'POST',
      path: '/api/ai/classify',
      auth: { uid: 'u_1', appCheckVerified: false },
    } as unknown as AuthedRequest;
    let unenfNext = false;
    let unenfStatus = 0;
    await verifyAppCheck(
      unenfReq,
      { status: (c: number) => { unenfStatus = c; return { json: () => undefined }; } } as unknown as Response,
      () => { unenfNext = true; }
    );
    assert.equal(unenfNext, true);
    assert.equal(unenfStatus, 0);
    assert.equal(unenfReq.auth?.appCheckVerified, false);

    // 2. Enforced mode: valid, expired (401 APP_CHECK_EXPIRED), invalid (401 APP_CHECK_INVALID), infra (503)
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
    setTestAppCheckVerifier(async () => undefined);
    const validReq = {
      headers: { 'x-firebase-appcheck': 'valid.app.check.token' },
      method: 'POST',
      path: '/api/ai/classify',
      auth: { uid: 'u_1', appCheckVerified: false },
    } as unknown as AuthedRequest;
    let validNext = false;
    await verifyAppCheck(
      validReq,
      { status: () => ({ json: () => undefined }) } as unknown as Response,
      () => { validNext = true; }
    );
    assert.equal(validNext, true);
    assert.equal(validReq.auth?.appCheckVerified, true);

    setTestAppCheckVerifier(async () => {
      const e = new Error('Decoding App Check token failed: token expired');
      (e as { code?: string }).code = 'app-check/invalid-argument';
      throw e;
    });
    let expStatus = 0;
    let expCode = '';
    await verifyAppCheck(
      { headers: { 'x-firebase-appcheck': 'expired.token' }, method: 'POST', path: '/api/ai/classify' } as unknown as AuthedRequest,
      { status: (c: number) => { expStatus = c; return { json: (o: { code?: string }) => { expCode = o.code || ''; } }; } } as unknown as Response,
      () => { assert.fail('Expired App Check token must not call next()'); }
    );
    assert.equal(expStatus, 401);
    assert.equal(expCode, 'APP_CHECK_EXPIRED');

    setTestAppCheckVerifier(async () => {
      const e = new Error('Failed to fetch JWKS certificate');
      (e as { code?: string }).code = 'app-check/internal-error';
      throw e;
    });
    let infStatus = 0;
    let infCode = '';
    await verifyAppCheck(
      { headers: { 'x-firebase-appcheck': 'any.token' }, method: 'POST', path: '/api/ai/classify' } as unknown as AuthedRequest,
      { status: (c: number) => { infStatus = c; return { json: (o: { code?: string }) => { infCode = o.code || ''; } }; } } as unknown as Response,
      () => { assert.fail('App Check infra failure must fail closed with 503'); }
    );
    assert.equal(infStatus, 503);
    assert.equal(infCode, 'APP_CHECK_INFRA_UNAVAILABLE');

    assert.equal(classifyAppCheckError({ code: 'app-check/invalid-argument' }).code, 'APP_CHECK_INVALID');

    // 3. Prod guard on setTestAppCheckVerifier
    process.env.NODE_ENV = 'production';
    assert.throws(
      () => setTestAppCheckVerifier(async () => undefined),
      /TEST_APP_CHECK_VERIFIER_FORBIDDEN_IN_PRODUCTION/
    );
    setTestAppCheckVerifier(null);
    process.env.NODE_ENV = prevNodeEnv;

    // 4. STRICT_PROD_STARTUP gates: debug token hard block, missing critical vars block, optional vars allowed
    process.env.STRICT_PROD_STARTUP = 'false';
    process.env.FIREBASE_APP_CHECK_DEBUG_TOKEN = 'debug-token-never-in-prod';
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: PROD_DB }),
      /APP_CHECK_DEBUG_TOKEN_FORBIDDEN_IN_PRODUCTION/
    );
    delete process.env.FIREBASE_APP_CHECK_DEBUG_TOKEN;

    process.env.STRICT_PROD_STARTUP = 'true';
    process.env.FIREBASE_PROJECT_ID = 'wise-leaf-ljp90';
    process.env.FIRESTORE_DATABASE_ID = PROD_DB;
    process.env.APP_URL = 'https://durusto.onrender.com';
    process.env.CORS_ALLOWED_ORIGINS = 'https://durusto.onrender.com';
    process.env.OTP_HMAC_SECRET = '9f2c8b4e6a1d7f3c0b5e8a2d4f6c9e1b3a5d7f9c2e4b6a8d';
    process.env.REQUIRE_REDIS_RATE_LIMIT = 'false';
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'false';
    delete process.env.REDIS_URL;
    delete process.env.SMS_PROVIDER;
    delete process.env.SMS_API_KEY;
    delete process.env.CERTIN_LOG_SINK_URL;
    delete process.env.GEMINI_API_KEY;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.MAPPLS_CLIENT_ID;
    delete process.env.MAPPLS_REST_KEY;

    // Minimal required config MUST pass even with all optional integrations unset
    assert.doesNotThrow(() =>
      validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: PROD_DB })
    );

    // Missing projectId, (default) DB, missing HTTPS origin, weak secret, and enforced App Check without key MUST fail
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: '', databaseId: PROD_DB }),
      /FIREBASE_PROJECT_ID/
    );
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: '(default)' }),
      /FIRESTORE_DATABASE_ID/
    );
    process.env.APP_URL = '';
    process.env.RENDER_EXTERNAL_URL = '';
    process.env.CORS_ALLOWED_ORIGINS = '';
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: PROD_DB }),
      /No valid HTTPS origin/
    );
    process.env.APP_URL = 'https://durusto.onrender.com';
    process.env.OTP_HMAC_SECRET = 'changeme-weak-placeholder-123456';
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: PROD_DB }),
      /weak placeholder/
    );
    process.env.OTP_HMAC_SECRET = '9f2c8b4e6a1d7f3c0b5e8a2d4f6c9e1b3a5d7f9c2e4b6a8d';
    process.env.FIREBASE_APP_CHECK_ENFORCED = 'true';
    assert.throws(
      () => validateStartupConfiguration(true, false, { projectId: 'wise-leaf-ljp90', databaseId: PROD_DB }),
      /VITE_FIREBASE_APP_CHECK_SITE_KEY/
    );

    // 5. CSP & apiClient refresh-retry contracts
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.ok(serverSrc.includes("'https://www.google.com'") && serverSrc.includes("'https://www.recaptcha.net'"), 'Prod CSP must allow reCAPTCHA v3 hosts');
    const apiClientSrc = fs.readFileSync(path.resolve('src/lib/apiClient.ts'), 'utf8');
    assert.ok(apiClientSrc.includes("body?.code === 'APP_CHECK_EXPIRED' || body?.code === 'APP_CHECK_INVALID'"), 'apiClient must handle expired/invalid App Check tokens');
    assert.ok(apiClientSrc.includes('getAppCheckTokenString(true)'), 'apiClient must force-refresh App Check token once on expiry');

    console.log('PASS [17] Phase 2 App Check enforced/unenforced/expired/503, debug-token block, STRICT_PROD_STARTUP gates, CSP & retry contracts');
  } finally {
    setTestAppCheckVerifier(null);
    if (prevEnf === undefined) delete process.env.FIREBASE_APP_CHECK_ENFORCED;
    else process.env.FIREBASE_APP_CHECK_ENFORCED = prevEnf;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    for (const k of savedEnvKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

function testZeroCostBudgetGuardsAndFallbacks() {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    ZERO_COST_MODE: process.env.ZERO_COST_MODE,
    AI_DAILY_USER_LIMIT: process.env.AI_DAILY_USER_LIMIT,
    AI_DAILY_GLOBAL_LIMIT: process.env.AI_DAILY_GLOBAL_LIMIT,
    MAPPLS_DAILY_GLOBAL_LIMIT: process.env.MAPPLS_DAILY_GLOBAL_LIMIT,
    CLOUDINARY_DAILY_GLOBAL_LIMIT: process.env.CLOUDINARY_DAILY_GLOBAL_LIMIT,
  };
  try {
    delete process.env.NODE_ENV;
    delete process.env.ZERO_COST_MODE;
    delete process.env.AI_DAILY_USER_LIMIT;
    delete process.env.AI_DAILY_GLOBAL_LIMIT;
    delete process.env.MAPPLS_DAILY_GLOBAL_LIMIT;
    delete process.env.CLOUDINARY_DAILY_GLOBAL_LIMIT;
    resetDailyQuotasForTests();

    // 1. Default zero-cost caps are conservative
    const cfg = getBudgetGuardConfig();
    assert.equal(cfg.zeroCostMode, true);
    assert.equal(cfg.aiDailyUserLimit, 5);
    assert.equal(cfg.aiDailyGlobalLimit, 50);
    assert.equal(cfg.mapplsDailyGlobalLimit, 500);
    assert.equal(cfg.cloudinaryDailyGlobalLimit, 30);
    assert.equal(cfg.cloudinaryMaxImageBytes, 5_000_000);
    assert.equal(cfg.cloudinaryMaxVideoBytes, 25_000_000);

    // 2. Per-user daily limit & global daily limit fail closed without inflating counts
    const day1 = Date.UTC(2026, 5, 1, 12, 0, 0);
    assert.equal(
      checkAndConsumeDailyQuota({ scope: 'ai_classify', globalLimit: 3, userLimit: 2, uid: 'u_a', nowMs: day1 }).allowed,
      true
    );
    assert.equal(
      checkAndConsumeDailyQuota({ scope: 'ai_classify', globalLimit: 3, userLimit: 2, uid: 'u_a', nowMs: day1 }).allowed,
      true
    );
    const userBlocked = checkAndConsumeDailyQuota({
      scope: 'ai_classify',
      globalLimit: 3,
      userLimit: 2,
      uid: 'u_a',
      nowMs: day1,
    });
    assert.equal(userBlocked.allowed, false);
    assert.equal(userBlocked.reason, 'USER_DAILY_LIMIT');
    assert.equal(userBlocked.globalUsed, 2, 'Blocked call must not consume global quota');
    assert.ok(userBlocked.retryAfterSec >= 60);

    // Second user can still use remaining global slot
    assert.equal(
      checkAndConsumeDailyQuota({ scope: 'ai_classify', globalLimit: 3, userLimit: 2, uid: 'u_b', nowMs: day1 }).allowed,
      true
    );
    const globalBlocked = checkAndConsumeDailyQuota({
      scope: 'ai_classify',
      globalLimit: 3,
      userLimit: 2,
      uid: 'u_c',
      nowMs: day1,
    });
    assert.equal(globalBlocked.allowed, false);
    assert.equal(globalBlocked.reason, 'GLOBAL_DAILY_LIMIT');
    assert.equal(globalBlocked.globalUsed, 3);

    // 3. Auto-reset at next UTC day
    const day2 = Date.UTC(2026, 5, 2, 0, 1, 0);
    assert.equal(
      checkAndConsumeDailyQuota({ scope: 'ai_classify', globalLimit: 3, userLimit: 2, uid: 'u_a', nowMs: day2 }).allowed,
      true
    );

    // 4. Limit 0 disables scope fail-closed
    const disabled = checkAndConsumeDailyQuota({ scope: 'mappls_outbound', globalLimit: 0, nowMs: day2 });
    assert.equal(disabled.allowed, false);
    assert.equal(disabled.reason, 'SCOPE_DISABLED');

    // 5. Status snapshot exposes aggregate counts only (no UIDs)
    const statusJson = JSON.stringify(getBudgetGuardStatus(day2));
    assert.equal(statusJson.includes('u_a'), false, 'Status must never leak UIDs');
    assert.equal(statusJson.includes('IN_MEMORY_UTC_DAILY_BOUNDED'), true);

    // 6. Test reset helper refuses execution in production
    process.env.NODE_ENV = 'production';
    assert.throws(() => resetDailyQuotasForTests(), /TEST_QUOTA_RESET_FORBIDDEN_IN_PRODUCTION/);
    delete process.env.NODE_ENV;
    resetDailyQuotasForTests();

    // 7. Static billing-safety checks across render.yaml, server.ts, server/mappls.ts, backup-firestore.sh
    const renderYaml = fs.readFileSync(path.resolve('render.yaml'), 'utf8');
    assert.ok(/^\s*plan:\s*free\s*$/m.test(renderYaml), 'render.yaml must use free plan (not paid starter)');
    assert.equal(/^\s*plan:\s*starter\s*$/m.test(renderYaml), false, 'render.yaml must NOT specify paid starter plan');
    assert.ok(renderYaml.includes('ZERO_COST_MODE'), 'render.yaml must declare ZERO_COST_MODE');

    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const consentIdx = serverSrc.indexOf("purposeId: 'AI_PROBLEM_CLASSIFICATION'");
    const aiCacheIdx = serverSrc.indexOf('getCachedAiResult(aiCacheKey)');
    const aiQuotaIdx = serverSrc.indexOf("scope: 'ai_classify'");
    const geminiCallIdx = serverSrc.indexOf('ai.interactions.create(');
    assert.ok(consentIdx > 0 && aiCacheIdx > consentIdx, 'DPDP consent must be checked BEFORE AI cache lookup');
    assert.ok(aiQuotaIdx > aiCacheIdx && geminiCallIdx > aiQuotaIdx, 'Daily AI quota must be enforced BEFORE calling Gemini');
    assert.ok(serverSrc.includes("scope: 'cloudinary_upload_sig'"), 'Cloudinary upload signature route must enforce daily quota');
    assert.ok(serverSrc.includes('budgetCfg.cloudinaryMaxVideoBytes'), 'Video uploads must honor zero-cost size cap');

    const mapplsSrc = fs.readFileSync(path.resolve('server/mappls.ts'), 'utf8');
    for (const prefix of ['text:', 'nearby:', 'dm:', 'route:', 'poi:']) {
      assert.ok(mapplsSrc.includes(`\`${prefix}`), `Mappls endpoint missing cache key prefix ${prefix}`);
    }
    assert.ok(mapplsSrc.includes('enforceMapplsDailyQuota(res)'), 'Mappls routes must enforce daily outbound quota');

    const backupSrc = fs.readFileSync(path.resolve('scripts/backup-firestore.sh'), 'utf8');
    assert.ok(backupSrc.includes('--execute'), 'Firestore backup script must remain dry-run by default');

    console.log('PASS [18] Zero-cost guardrails: Render free plan, daily UTC user/global quotas, AI consent-first cache, Mappls 5-route caching & Cloudinary caps');
  } finally {
    if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.ZERO_COST_MODE === undefined) delete process.env.ZERO_COST_MODE;
    else process.env.ZERO_COST_MODE = prevEnv.ZERO_COST_MODE;
    if (prevEnv.AI_DAILY_USER_LIMIT === undefined) delete process.env.AI_DAILY_USER_LIMIT;
    else process.env.AI_DAILY_USER_LIMIT = prevEnv.AI_DAILY_USER_LIMIT;
    if (prevEnv.AI_DAILY_GLOBAL_LIMIT === undefined) delete process.env.AI_DAILY_GLOBAL_LIMIT;
    else process.env.AI_DAILY_GLOBAL_LIMIT = prevEnv.AI_DAILY_GLOBAL_LIMIT;
    if (prevEnv.MAPPLS_DAILY_GLOBAL_LIMIT === undefined) delete process.env.MAPPLS_DAILY_GLOBAL_LIMIT;
    else process.env.MAPPLS_DAILY_GLOBAL_LIMIT = prevEnv.MAPPLS_DAILY_GLOBAL_LIMIT;
    if (prevEnv.CLOUDINARY_DAILY_GLOBAL_LIMIT === undefined) delete process.env.CLOUDINARY_DAILY_GLOBAL_LIMIT;
    else process.env.CLOUDINARY_DAILY_GLOBAL_LIMIT = prevEnv.CLOUDINARY_DAILY_GLOBAL_LIMIT;
  }
}

function testProductCompletionPhase1Guards() {
  const fsSvcSrc = fs.readFileSync(path.resolve('src/lib/firestoreService.ts'), 'utf8');
  assert.ok(fsSvcSrc.includes('export async function loadProVerificationPrivateFs'), 'Must expose on-demand private verification loader');
  const subProsStart = fsSvcSrc.indexOf('export function subscribeProfessionals');
  const subProsEnd = fsSvcSrc.indexOf('export function subscribeUserRequests');
  const subProsBlock = fsSvcSrc.slice(subProsStart, subProsEnd);
  assert.equal(subProsBlock.includes('private'), false, 'Public subscribeProfessionals listener must NEVER bulk-read private verification docs');
  assert.ok(fsSvcSrc.includes('...(cmp.customerUid ? { customerUid: cmp.customerUid } : {})'), 'createComplaintFs must persist customerUid when available');
  assert.ok(fsSvcSrc.includes('...(cmp.assignedProId ? { assignedProId: cmp.assignedProId } : {})'), 'createComplaintFs must persist assignedProId when available');

  const ctxSrc = fs.readFileSync(path.resolve('src/context/DurustoContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('saveRepairCardFs(card)\n        .then('), 'confirmCustomerResolution must sequence repairCard write before booking transition');
  assert.ok(ctxSrc.includes('addEvidenceMetadataFs(requestId, ev)\n        .then('), 'addEvidenceRecord must sequence evidence write before booking transition');
  assert.ok(ctxSrc.includes('createComplaintFs(cmp)\n        .then('), 'raiseComplaint must sequence complaint write before repair card link');

  const entrySrc = fs.readFileSync(path.resolve('src/components/EntryScreen.tsx'), 'utf8');
  assert.equal(entrySrc.includes('Demo fallback'), false, 'EntryScreen must not hardcode misleading Demo fallback status');
  assert.equal(entrySrc.includes('Local preview'), false, 'EntryScreen must not hardcode misleading Local preview status');

  const bwSrc = fs.readFileSync(path.resolve('src/components/BookingWorkspace.tsx'), 'utf8');
  assert.ok(bwSrc.includes('if (file.size > 25_000_000)'), 'BookingWorkspace must enforce zero-cost 25 MB client video check');
  assert.ok(bwSrc.includes('res.status === 413') && bwSrc.includes('res.status === 429'), 'BookingWorkspace must handle HTTP 413 and 429 distinctly');
  assert.ok(bwSrc.includes('if (editTermsOpen) return;'), 'BookingWorkspace must resync agreement terms when newer version arrives while editor is closed');
  assert.ok(bwSrc.includes('codeStatusNote'), 'BookingWorkspace must surface honest verification-code server status instead of silent failure');
  assert.ok(bwSrc.includes('Local preview only — NOT uploaded to cloud'), 'BookingWorkspace must label local-only evidence honestly');

  const helpSrc = fs.readFileSync(path.resolve('src/components/HelpSupportPanel.tsx'), 'utf8');
  assert.ok(helpSrc.includes('filename reference') && helpSrc.includes('not uploaded to cloud storage'), 'HelpSupportPanel must clarify attachments are filename metadata only');
  assert.ok(helpSrc.includes('res.status === 503'), 'HelpSupportPanel reply action must surface honest HTTP 503 status');

  const proDashSrc = fs.readFileSync(path.resolve('src/components/ProfessionalDashboard.tsx'), 'utf8');
  assert.ok(proDashSrc.includes('myActiveBookings.length > 1'), 'ProfessionalDashboard must offer multi-booking switcher');
  assert.ok(proDashSrc.includes("id: 'alerts'") && proDashSrc.includes('markNotificationRead'), 'ProfessionalDashboard must display in-app notifications');
  assert.ok(proDashSrc.includes('Primary Service Category') && proDashSrc.includes('Add skill'), 'ProfessionalDashboard must allow editing category, subcategories, and skills');

  const adminDashSrc = fs.readFileSync(path.resolve('src/components/AdminDashboard.tsx'), 'utf8');
  assert.ok(adminDashSrc.includes('loadProVerificationPrivateFs(proId)'), 'AdminDashboard must load private verification docs on demand');
  assert.ok(adminDashSrc.includes('docsErrorByPro'), 'AdminDashboard must surface inline error if private doc read fails');
  assert.ok(adminDashSrc.includes('expandedBookingId'), 'AdminDashboard must provide expandable read-only booking detail view');

  const adminCompSrc = fs.readFileSync(path.resolve('src/components/AdminCompliancePanel.tsx'), 'utf8');
  assert.ok(adminCompSrc.includes('zeroCostGuardrails'), 'AdminCompliancePanel must expose zero-cost quota guardrails when returned by server');

  console.log('PASS [19] Product Completion Phase 1: on-demand private doc review, sequenced Firestore writes, honest status/evidence/attachment copy, 25 MB/413/429 handling, pro onboarding editor & alerts');
}

async function main() {
  testComplianceRegistry();
  testConsentErasureAndExports();
  await testAuthoritativeConsentEngine();
  testServerOtpEngine();
  await testAccountEligibilityAndBookingOwnership();
  testDualIncidentDeadlines();
  testSecurityHelpersAndRateLimitKeys();
  testBackupScriptGuards();
  await testCertInLogSinkDelivery();
  await testProductionServerSecurityEnforcement();
  await testRequireRedisAndDemoOtpStartupBlocks();
  await testAiMinimizationAndAppCheck();
  testAutonomousAuditRemediations();
  await testRootLevelArchitectureRemediations();
  testMission01ClosureGuards();
  await testCloudinaryPrivateMediaAndBackupAutomation();
  await testPhase2FirebaseAppCheckAndStartupGates();
  testZeroCostBudgetGuardsAndFallbacks();
  testProductCompletionPhase1Guards();
  console.log('ALL ENTERPRISE SECURITY, DPDP & INDIA COMPLIANCE VERIFICATION TESTS PASSED.');
}

main().catch((err) => {
  console.error('Security & Compliance verification failed:', err);
  process.exit(1);
});
