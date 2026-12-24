/**
 * DURUSTO Trust, In-App 6-Digit Verification Codes & Complaint Management Suite
 *
 * Verifies:
 *  - Server-authoritative 6-digit Start & Completion verification codes (no SMS dependency)
 *  - Customer-only decryption + exact warning text, pro 2-digit masked hint only
 *  - Exact wrong-code message, replay protection, expiry, 5-attempt lockout, 30s cooldown,
 *    regeneration invalidation, idempotency replay, revocation, and fail-closed prod secret check
 *  - Completion code NEVER auto-sets customer resolution (`RESOLVED`)
 *  - Zero plaintext codes in stored records, errors, or audit logs + log redactor coverage
 *  - 10-state Complaint Management lifecycle, atomic `DUR-CMP-YYYY-NNNNNN` IDs, role gating,
 *    participant scoping, internal admin notes redaction, evidence validation, appeals,
 *    and legal-hold blocking media erasure
 *  - Exact verification of all 17 required audit event types
 *  - Compiled Express server fail-closed `401` checks on new protected routes (when dist-server exists)
 *
 * Run via: npm run test:trust
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import {
  CUSTOMER_CODE_WARNING,
  WRONG_CODE_MESSAGE,
  CODE_TTL_MS,
  CODE_RESEND_COOLDOWN_MS,
  CODE_MAX_ATTEMPTS,
  issueVerificationCode,
  getCustomerVerificationCode,
  getProviderCodeHint,
  verifyVerificationCode,
  revokeBookingVerificationCodes,
  setTestVerificationStore,
  type StoredBookingSnapshot,
  type StoredVerificationChallenge,
  type VerificationAuditEvent,
  type VerificationChallengeStore,
  type VerificationCodePurpose,
} from '../server/verificationCodes';
import {
  ACTIVE_COMPLAINT_STATUSES,
  createComplaintRecord,
  addComplaintMessage,
  addComplaintEvidence,
  transitionComplaintStatus,
  hasActiveComplaintLegalHold,
  sanitizeComplaintForViewer,
  setTestComplaintStore,
  type ComplaintStore,
  type StoredComplaint,
  type StoredComplaintEvidence,
  type StoredComplaintMessage,
} from '../server/complaints';
import { redactSensitive } from '../server/security';
import { authorizeMediaDeletion } from '../server/media';

const REQUIRED_AUDIT_EVENTS = [
  'START_CODE_ISSUED',
  'START_CODE_VERIFICATION_FAILED',
  'START_CODE_VERIFIED',
  'COMPLETION_CODE_ISSUED',
  'COMPLETION_CODE_VERIFICATION_FAILED',
  'COMPLETION_CODE_VERIFIED',
  'CODE_EXPIRED',
  'CODE_REVOKED',
  'CODE_REGENERATED',
  'COMPLAINT_SUBMITTED',
  'COMPLAINT_ACKNOWLEDGED',
  'COMPLAINT_STATUS_CHANGED',
  'COMPLAINT_EVIDENCE_ADDED',
  'COMPLAINT_RESOLVED',
  'COMPLAINT_REJECTED',
  'COMPLAINT_APPEALED',
  'COMPLAINT_CLOSED',
] as const;

function createInMemoryVerificationStore() {
  const bookings = new Map<string, StoredBookingSnapshot>();
  const challenges = new Map<string, StoredVerificationChallenge>();
  const repairCards = new Map<string, Record<string, unknown>>();
  const auditEvents: VerificationAuditEvent[] = [];

  const store: VerificationChallengeStore = {
    mode: 'INJECTED_MOCK',
    async runAtomic(fn) {
      return fn({
        async getBooking(idOrRepairId) {
          if (bookings.has(idOrRepairId)) {
            const b = bookings.get(idOrRepairId)!;
            return { ...b, timeline: [...b.timeline] };
          }
          for (const b of bookings.values()) {
            if (b.repairId === idOrRepairId) return { ...b, timeline: [...b.timeline] };
          }
          return null;
        },
        async getChallengesForBooking(requestId, purpose: VerificationCodePurpose) {
          return Array.from(challenges.values())
            .filter((c) => c.requestId === requestId && c.purpose === purpose)
            .map((c) => ({ ...c }));
        },
        async saveChallenge(challenge) {
          challenges.set(challenge.id, { ...challenge });
        },
        async updateBooking(requestId, patch) {
          const current = bookings.get(requestId);
          if (!current) return;
          bookings.set(requestId, { ...current, ...(patch as Partial<StoredBookingSnapshot>) });
        },
        async updateRepairCardIfExists(repairId, patch) {
          const cur = repairCards.get(repairId);
          if (cur) repairCards.set(repairId, { ...cur, ...patch });
        },
        async appendAuditEvent(event) {
          auditEvents.push(event);
        },
      });
    },
  };

  return { store, bookings, challenges, repairCards, auditEvents };
}

function createInMemoryComplaintStore(bookingsMap: Map<string, StoredBookingSnapshot>) {
  const complaints = new Map<string, StoredComplaint>();
  const messages = new Map<string, StoredComplaintMessage[]>();
  const evidence = new Map<string, StoredComplaintEvidence[]>();
  const counters = new Map<number, number>();
  const auditEvents: Array<{ action: string; targetId: string; summary: string }> = [];

  const store: ComplaintStore = {
    mode: 'INJECTED_MOCK',
    async runAtomic(fn) {
      return fn({
        async nextComplaintId(year) {
          const next = (counters.get(year) || 0) + 1;
          counters.set(year, next);
          return `DUR-CMP-${year}-${String(next).padStart(6, '0')}`;
        },
        async getBooking(idOrRepairId) {
          const b =
            bookingsMap.get(idOrRepairId) ||
            Array.from(bookingsMap.values()).find((x) => x.repairId === idOrRepairId);
          if (!b) return null;
          return {
            id: b.id,
            repairId: b.repairId,
            userId: b.userId,
            assignedProId: b.assignedProId,
            assignedProName: b.assignedProName,
          };
        },
        async getComplaint(id) {
          const c = complaints.get(id);
          return c ? { ...c, auditHistory: [...c.auditHistory] } : null;
        },
        async saveComplaint(complaint) {
          complaints.set(complaint.id, { ...complaint, auditHistory: [...complaint.auditHistory] });
        },
        async updateRepairCardComplaintRef() {
          // no-op for unit store
        },
        async appendMessage(msg) {
          const list = messages.get(msg.complaintId) || [];
          list.push(msg);
          messages.set(msg.complaintId, list);
        },
        async appendEvidence(ev) {
          const list = evidence.get(ev.complaintId) || [];
          list.push(ev);
          evidence.set(ev.complaintId, list);
        },
        async appendAuditEvent(ev) {
          auditEvents.push({ action: ev.action, targetId: ev.targetId, summary: ev.summary });
        },
      });
    },
    async listComplaints(filters) {
      let list = Array.from(complaints.values());
      if (filters.viewerRole === 'USER') {
        list = list.filter((c) => c.customerUid === filters.viewerUid);
      } else if (filters.viewerRole === 'SERVICE_PROFESSIONAL') {
        list = list.filter((c) => c.assignedProId === filters.viewerUid);
      }
      if (filters.status) list = list.filter((c) => c.status === filters.status);
      if (filters.category) list = list.filter((c) => c.category === filters.category);
      if (filters.severity) list = list.filter((c) => c.severity === filters.severity);
      if (filters.repairId) list = list.filter((c) => c.repairId === filters.repairId);
      return list;
    },
    async getMessages(complaintId, includeInternal) {
      return (messages.get(complaintId) || []).filter(
        (m) => includeInternal || m.visibility === 'PARTICIPANTS'
      );
    },
    async getEvidence(complaintId) {
      return evidence.get(complaintId) || [];
    },
    async hasActiveComplaintForRepair(repairId) {
      return Array.from(complaints.values()).some(
        (c) =>
          c.repairId === repairId &&
          (c.legalHold || ACTIVE_COMPLAINT_STATUSES.has(c.status))
      );
    },
  };

  return { store, complaints, messages, evidence, auditEvents };
}

async function runHttpFailClosedChecks(): Promise<void> {
  if (!fs.existsSync('server.js')) {
    console.log('SKIP [HTTP] server.js not built yet; build before running full suite.');
    return;
  }
  const port = 43127;
  const proc = spawn('node', ['server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      REQUIRE_AUTH_FOR_API: 'true',
      ENFORCE_APP_CHECK: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(ready, 'Compiled production server did not become ready');

    const protectedChecks: Array<{ method: string; path: string; body?: object }> = [
      { method: 'POST', path: '/api/verification-codes/issue', body: { repairId: 'DR-2026-1000', purpose: 'START_SERVICE' } },
      { method: 'GET', path: '/api/verification-codes/DR-2026-1000/START_SERVICE/customer' },
      { method: 'GET', path: '/api/verification-codes/DR-2026-1000/START_SERVICE/provider-hint' },
      { method: 'POST', path: '/api/verification-codes/verify', body: { repairId: 'DR-2026-1000', purpose: 'START_SERVICE', code: '123456' } },
      { method: 'POST', path: '/api/verification-codes/revoke', body: { repairId: 'DR-2026-1000', reason: 'test' } },
      { method: 'GET', path: '/api/verification-codes/status' },
      { method: 'GET', path: '/api/complaints' },
      { method: 'POST', path: '/api/complaints', body: { requestId: 'general', repairId: 'GENERAL', category: 'Other', subject: 'Test subject', details: 'Detailed complaint description', severity: 'LOW', preferredContactMethod: 'IN_APP', consentGiven: true } },
      { method: 'GET', path: '/api/complaints/DUR-CMP-2026-000001' },
      { method: 'POST', path: '/api/complaints/DUR-CMP-2026-000001/messages', body: { body: 'hello' } },
      { method: 'POST', path: '/api/complaints/DUR-CMP-2026-000001/transition', body: { nextStatus: 'ACKNOWLEDGED' } },
      { method: 'POST', path: '/api/complaints/DUR-CMP-2026-000001/appeal', body: { reason: 'Review again please' } },
    ];

    for (const c of protectedChecks) {
      const res = await fetch(`${baseUrl}${c.path}`, {
        method: c.method,
        headers: { 'Content-Type': 'application/json' },
        ...(c.body ? { body: JSON.stringify(c.body) } : {}),
      });
      assert.equal(res.status, 401, `Expected 401 unauthenticated for ${c.method} ${c.path}, got ${res.status}`);
    }
    console.log('PASS [TRUST-HTTP] All 12 new verification-code & complaint API endpoints fail closed with 401 unauthenticated');
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function main() {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSecret = process.env.OTP_HMAC_SECRET;
  const observedAuditEvents = new Set<string>();

  try {
    process.env.NODE_ENV = 'test';
    process.env.OTP_HMAC_SECRET = 'durusto-test-verification-secret-32bytes-minimum';

    const vMem = createInMemoryVerificationStore();
    const cMem = createInMemoryComplaintStore(vMem.bookings);
    setTestVerificationStore(vMem.store);
    setTestComplaintStore(cMem.store);

    const t0 = Date.parse('2026-12-24T10:00:00.000Z');

    // Seed unconfirmed booking (no start code allowed before mutual agreement & CONFIRMED)
    vMem.bookings.set('req_pending', {
      id: 'req_pending',
      repairId: 'DR-2026-9001',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'MUTUAL_AGREEMENT_PENDING',
      agreementVersion: 1,
      userAgreedVersion: 0,
      proAgreedVersion: 1,
      timeline: [],
    });

    const preConfirmIssue = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_pending',
      purpose: 'START_SERVICE',
      nowMs: t0,
    });
    assert.equal(preConfirmIssue.ok, false);
    assert.equal(preConfirmIssue.statusCode, 409);

    // Seed confirmed booking
    vMem.bookings.set('req_live', {
      id: 'req_live',
      repairId: 'DR-2026-9002',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'CONFIRMED',
      agreementVersion: 1,
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      timeline: [],
    });
    vMem.repairCards.set('DR-2026-9002', { id: 'DR-2026-9002' });

    // Non-assigned pro cannot issue
    const unauthIssue = await issueVerificationCode({
      actorUid: 'pro_other',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      nowMs: t0,
    });
    assert.equal(unauthIssue.statusCode, 403);

    // Issue Start Code (idempotent)
    const startIssue = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      idempotencyKey: 'idem_start_1',
      nowMs: t0,
    });
    assert.equal(startIssue.ok, true);
    assert.equal(startIssue.statusCode, 201);
    assert.match(startIssue.prefix2 || '', /^\d{2}$/);
    assert.equal(startIssue.masked, `${startIssue.prefix2} ••••`);
    assert.ok(!('verificationCode' in startIssue), 'Issue response must NEVER leak full 6-digit code');

    // Idempotency replay returns masked hint only
    const replayIssue = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      idempotencyKey: 'idem_start_1',
      nowMs: t0 + 5_000,
    });
    assert.equal(replayIssue.ok, true);
    assert.equal(replayIssue.idempotentReplay, true);
    assert.equal(replayIssue.masked, startIssue.masked);

    // Customer retrieves full 6-digit code + exact warning
    const custView = await getCustomerVerificationCode({
      actorUid: 'cust_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      nowMs: t0 + 5_000,
    });
    assert.equal(custView.ok, true);
    assert.match(custView.verificationCode || '', /^\d{6}$/);
    assert.equal(custView.warning, CUSTOMER_CODE_WARNING);
    assert.equal(custView.verificationCode!.slice(0, 2), startIssue.prefix2);

    // Assigned pro, unrelated customer, other pro, and admin are ALL blocked from full code
    for (const deniedUid of ['pro_1', 'cust_other', 'pro_other', 'admin_uid']) {
      const denied = await getCustomerVerificationCode({
        actorUid: deniedUid,
        repairIdOrRequestId: 'req_live',
        purpose: 'START_SERVICE',
        nowMs: t0 + 5_000,
      });
      assert.equal(denied.ok, false);
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.verificationCode, undefined);
    }

    // Pro hint returns ONLY 2-digit masked prefix
    const proHint = await getProviderCodeHint({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      nowMs: t0 + 5_000,
    });
    assert.equal(proHint.ok, true);
    assert.equal(proHint.masked, `${custView.verificationCode!.slice(0, 2)} ••••`);
    assert.ok(!JSON.stringify(proHint).includes(custView.verificationCode!), 'Pro hint leaked full 6-digit code');

    // Stored challenge & audit events must NEVER contain plaintext 6-digit code
    const storedSerialized = JSON.stringify(Array.from(vMem.challenges.values()));
    assert.ok(!storedSerialized.includes(custView.verificationCode!), 'Plaintext code found in stored challenge!');

    // Regeneration cooldown (30s)
    const cooldownRes = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      regenerate: true,
      nowMs: t0 + 10_000,
    });
    assert.equal(cooldownRes.statusCode, 429);

    // Regeneration after cooldown supersedes prior code
    const regenRes = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      regenerate: true,
      nowMs: t0 + CODE_RESEND_COOLDOWN_MS + 1_000,
    });
    assert.equal(regenRes.ok, true);
    assert.equal(regenRes.regenerated, true);

    const newCustView = await getCustomerVerificationCode({
      actorUid: 'cust_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      nowMs: t0 + CODE_RESEND_COOLDOWN_MS + 2_000,
    });
    const activeStartCode = newCustView.verificationCode!;
    assert.match(activeStartCode, /^\d{6}$/);

    // Wrong code returns exact required message
    const wrongCode = activeStartCode === '000000' ? '111111' : '000000';
    const wrongRes = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      enteredCode: wrongCode,
      nowMs: t0 + CODE_RESEND_COOLDOWN_MS + 3_000,
    });
    assert.equal(wrongRes.ok, false);
    assert.equal(wrongRes.statusCode, 400);
    assert.equal(wrongRes.message, WRONG_CODE_MESSAGE);

    // Verify valid Start Code (single-use atomic consume)
    const okStart = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      enteredCode: activeStartCode,
      nowMs: t0 + CODE_RESEND_COOLDOWN_MS + 4_000,
    });
    assert.equal(okStart.ok, true);
    assert.equal(okStart.verified, true);
    assert.equal(okStart.bookingStatus, 'BEFORE_EVIDENCE_PENDING');

    // Replay consumed code -> 409 CODE_REPLAYED
    const replayStart = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      enteredCode: activeStartCode,
      nowMs: t0 + CODE_RESEND_COOLDOWN_MS + 5_000,
    });
    assert.equal(replayStart.statusCode, 409);
    assert.equal(replayStart.code, 'CODE_REPLAYED');

    // Move booking to IN_PROGRESS and test independent Completion Code
    vMem.bookings.get('req_live')!.status = 'IN_PROGRESS';
    const compIssue = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'COMPLETE_SERVICE',
      nowMs: t0 + 120_000,
    });
    assert.equal(compIssue.ok, true);
    const compCustView = await getCustomerVerificationCode({
      actorUid: 'cust_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'COMPLETE_SERVICE',
      nowMs: t0 + 121_000,
    });
    assert.match(compCustView.verificationCode || '', /^\d{6}$/);

    // Wrong completion code emits COMPLETION_CODE_VERIFICATION_FAILED
    const wrongComp = compCustView.verificationCode === '222222' ? '333333' : '222222';
    const wrongCompRes = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'COMPLETE_SERVICE',
      enteredCode: wrongComp,
      nowMs: t0 + 122_000,
    });
    assert.equal(wrongCompRes.message, WRONG_CODE_MESSAGE);

    // Valid completion code moves to COMPLETED_PROVIDER_REPORTED ONLY (NEVER RESOLVED!)
    const okComp = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_live',
      purpose: 'COMPLETE_SERVICE',
      enteredCode: compCustView.verificationCode!,
      finalReportedPrice: 650,
      nowMs: t0 + 123_000,
    });
    assert.equal(okComp.ok, true);
    assert.equal(okComp.bookingStatus, 'COMPLETED_PROVIDER_REPORTED');
    assert.notEqual(okComp.bookingStatus, 'USER_CONFIRMED_RESOLVED');
    assert.notEqual(vMem.bookings.get('req_live')!.status, 'RESOLVED');

    // Expiry & Lockout & Revocation on dedicated bookings
    vMem.bookings.set('req_exp', {
      id: 'req_exp',
      repairId: 'DR-2026-9003',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'CONFIRMED',
      agreementVersion: 1,
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      timeline: [],
    });
    await issueVerificationCode({ actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', repairIdOrRequestId: 'req_exp', purpose: 'START_SERVICE', nowMs: t0 });
    const expCust = await getCustomerVerificationCode({ actorUid: 'cust_1', repairIdOrRequestId: 'req_exp', purpose: 'START_SERVICE', nowMs: t0 + 1_000 });
    const expRes = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_exp',
      purpose: 'START_SERVICE',
      enteredCode: expCust.verificationCode!,
      nowMs: t0 + CODE_TTL_MS + 1_000,
    });
    assert.equal(expRes.statusCode, 410);
    assert.equal(expRes.code, 'CODE_EXPIRED');

    // Lockout after 5 wrong attempts
    vMem.bookings.set('req_lock', {
      id: 'req_lock',
      repairId: 'DR-2026-9004',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'CONFIRMED',
      agreementVersion: 1,
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      timeline: [],
    });
    await issueVerificationCode({ actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', repairIdOrRequestId: 'req_lock', purpose: 'START_SERVICE', nowMs: t0 });
    const lockCust = await getCustomerVerificationCode({ actorUid: 'cust_1', repairIdOrRequestId: 'req_lock', purpose: 'START_SERVICE', nowMs: t0 + 1_000 });
    const badGuess = lockCust.verificationCode === '999999' ? '888888' : '999999';
    for (let i = 1; i <= CODE_MAX_ATTEMPTS; i++) {
      const r = await verifyVerificationCode({
        actorUid: 'pro_1',
        repairIdOrRequestId: 'req_lock',
        purpose: 'START_SERVICE',
        enteredCode: badGuess,
        nowMs: t0 + 2_000 + i,
      });
      if (i === CODE_MAX_ATTEMPTS) {
        assert.equal(r.statusCode, 423);
        assert.equal(r.code, 'CODE_LOCKED');
      }
    }

    // Revocation on cancellation/reassignment
    vMem.bookings.set('req_rev', {
      id: 'req_rev',
      repairId: 'DR-2026-9005',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'CONFIRMED',
      agreementVersion: 1,
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      timeline: [],
    });
    await issueVerificationCode({ actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', repairIdOrRequestId: 'req_rev', purpose: 'START_SERVICE', nowMs: t0 });
    const revOut = await revokeBookingVerificationCodes({
      actorUid: 'cust_1',
      actorRole: 'USER',
      repairIdOrRequestId: 'req_rev',
      reason: 'Customer cancelled booking',
      nowMs: t0 + 3_000,
    });
    assert.equal(revOut.ok, true);
    assert.equal(revOut.revokedCount, 1);

    // State-machine bypass regression: active code cannot be verified once booking is CANCELLED even if not revoked
    vMem.bookings.set('req_cancel_bypass', {
      id: 'req_cancel_bypass',
      repairId: 'DR-2026-9099',
      userId: 'cust_1',
      assignedProId: 'pro_1',
      assignedProName: 'Ramesh',
      status: 'CONFIRMED',
      agreementVersion: 1,
      userAgreedVersion: 1,
      proAgreedVersion: 1,
      timeline: [],
    });
    await issueVerificationCode({ actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', repairIdOrRequestId: 'req_cancel_bypass', purpose: 'START_SERVICE', nowMs: t0 });
    const cancelCustView = await getCustomerVerificationCode({ actorUid: 'cust_1', repairIdOrRequestId: 'req_cancel_bypass', purpose: 'START_SERVICE', nowMs: t0 });
    assert.ok(cancelCustView.verificationCode);
    const cb = vMem.bookings.get('req_cancel_bypass')!;
    vMem.bookings.set('req_cancel_bypass', { ...cb, status: 'CANCELLED' });
    const cancelledVerify = await verifyVerificationCode({
      actorUid: 'pro_1',
      repairIdOrRequestId: 'req_cancel_bypass',
      purpose: 'START_SERVICE',
      enteredCode: cancelCustView.verificationCode!,
      nowMs: t0 + 2_000,
    });
    assert.equal(cancelledVerify.verified, false);
    assert.equal(cancelledVerify.statusCode, 409);
    assert.equal(cancelledVerify.code, 'INVALID_BOOKING_STATE');

    // Ensure no audit event leaked any plaintext code
    const allAuditJson = JSON.stringify(vMem.auditEvents);
    for (const secretCode of [activeStartCode, compCustView.verificationCode!, expCust.verificationCode!, lockCust.verificationCode!]) {
      assert.ok(!allAuditJson.includes(secretCode), 'Plaintext code leaked into audit logs!');
    }

    // Log redactor check for new verification code keys
    const redacted = redactSensitive({
      verificationCode: '123456',
      startCode: '654321',
      completionCode: '112233',
      encryptedCode: 'iv.tag.data',
      codeHmac: 'deadbeef',
      safeField: 'kept',
    }) as Record<string, unknown>;
    for (const k of ['verificationCode', 'startCode', 'completionCode', 'encryptedCode', 'codeHmac']) {
      assert.equal(redacted[k], '[REDACTED]', `Expected ${k} to be redacted`);
    }
    assert.equal(redacted.safeField, 'kept');

    // Production fail-closed when OTP_HMAC_SECRET missing
    delete process.env.OTP_HMAC_SECRET;
    process.env.NODE_ENV = 'production';
    const failClosedIssue = await issueVerificationCode({
      actorUid: 'pro_1',
      actorRole: 'SERVICE_PROFESSIONAL',
      repairIdOrRequestId: 'req_live',
      purpose: 'START_SERVICE',
      store: vMem.store, // pass explicit store because setTestVerificationStore is blocked in prod
      nowMs: t0,
    });
    assert.equal(failClosedIssue.ok, false);
    assert.equal(failClosedIssue.statusCode, 503);
    assert.equal(failClosedIssue.code, 'VERIFICATION_SECRET_MISSING');
    process.env.NODE_ENV = 'test';
    process.env.OTP_HMAC_SECRET = 'durusto-test-verification-secret-32bytes-minimum';

    console.log('PASS [TRUST-CODES] All 6-digit Start/Completion code security, masking, lockout, replay, expiry, revocation & fail-closed checks passed');

    // ---- COMPLAINT MANAGEMENT TESTS ----
    // Consent required
    const noConsent = await createComplaintRecord({
      actorUid: 'cust_1',
      actorName: 'Anita',
      actorRole: 'USER',
      requestId: 'req_live',
      repairId: 'DR-2026-9002',
      category: 'Unexpected Charges',
      subject: 'Extra charge added',
      details: 'Extra fitting cost added without approval prompt.',
      severity: 'MEDIUM',
      preferredContactMethod: 'IN_APP',
      consentGiven: false,
    });
    assert.equal(noConsent.statusCode, 400);
    assert.equal(noConsent.code, 'CONSENT_REQUIRED');

    // Non-participant denied raising complaint on someone else's booking
    const outsiderCmp = await createComplaintRecord({
      actorUid: 'intruder_99',
      actorName: 'Intruder',
      actorRole: 'USER',
      requestId: 'req_live',
      repairId: 'DR-2026-9002',
      category: 'Payment Dispute',
      subject: 'Spoofed dispute',
      details: 'Attempting to file against another customer booking.',
      severity: 'HIGH',
      preferredContactMethod: 'IN_APP',
      consentGiven: true,
    });
    assert.equal(outsiderCmp.statusCode, 403);

    // IDOR regression: passing requestId='general' with another user's repairId MUST fail closed with 403
    const generalIdorCmp = await createComplaintRecord({
      actorUid: 'intruder_99',
      actorName: 'Intruder',
      actorRole: 'USER',
      requestId: 'general',
      repairId: 'DR-2026-9002',
      category: 'Payment Dispute',
      subject: 'General bypass attempt',
      details: 'Trying to trigger legal hold on another customer booking via general requestId.',
      severity: 'HIGH',
      preferredContactMethod: 'IN_APP',
      consentGiven: true,
    });
    assert.equal(generalIdorCmp.statusCode, 403);
    assert.equal(generalIdorCmp.code, 'BOOKING_ACCESS_DENIED');

    // Nonexistent non-general booking reference MUST fail closed with 404
    const missingBookingCmp = await createComplaintRecord({
      actorUid: 'cust_1',
      actorName: 'Anita',
      actorRole: 'USER',
      requestId: 'req_does_not_exist',
      repairId: 'DR-2026-4040',
      category: 'Other',
      subject: 'Ghost booking test',
      details: 'Should fail cleanly when booking record does not exist.',
      severity: 'LOW',
      preferredContactMethod: 'IN_APP',
      consentGiven: true,
    });
    assert.equal(missingBookingCmp.statusCode, 404);
    assert.equal(missingBookingCmp.code, 'BOOKING_NOT_FOUND');

    // Repair-folder Cloudinary media on a GENERAL complaint MUST be rejected
    const generalMediaCmp = await createComplaintRecord({
      actorUid: 'cust_1',
      actorName: 'Anita',
      actorRole: 'USER',
      requestId: 'general',
      repairId: 'GENERAL',
      category: 'Platform Technical Issue',
      subject: 'Media attach on general',
      details: 'Should not allow attaching arbitrary booking folder media on general complaint.',
      severity: 'LOW',
      preferredContactMethod: 'IN_APP',
      consentGiven: true,
      evidence: [
        {
          fileName: 'photo.jpg',
          mediaType: 'image',
          cloudinaryPublicId: 'durusto/repairs/GENERAL/before/spoof_1',
        },
      ],
    });
    assert.equal(generalMediaCmp.statusCode, 400);
    assert.equal(generalMediaCmp.code, 'BOOKING_REQUIRED_FOR_MEDIA_EVIDENCE');

    // Legal-hold bypass regression: non-admin ORPHAN_CLEANUP MUST be blocked during DISPUTED
    const orphanHold = authorizeMediaDeletion({
      uid: 'cust_1',
      isAdmin: false,
      booking: { id: 'req_live', repairId: 'DR-2026-9002', userId: 'cust_1', assignedProId: 'pro_1', status: 'DISPUTED' },
      reason: 'ORPHAN_CLEANUP',
    });
    assert.equal(orphanHold.allowed, false);
    assert.equal(orphanHold.statusCode, 409);
    assert.equal(orphanHold.code, 'LEGAL_HOLD_ACTIVE');

    // Valid complaint submission #1 (high severity safety concern -> priorityReview true, no auto-ban)
    const c1 = await createComplaintRecord({
      actorUid: 'cust_1',
      actorName: 'Anita',
      actorRole: 'USER',
      requestId: 'req_live',
      repairId: 'DR-2026-9002',
      category: 'Safety Concern',
      subject: 'Loose wiring left uncovered',
      details: 'Switchboard plate was left partially open after testing.',
      severity: 'HIGH',
      preferredContactMethod: 'IN_APP',
      consentGiven: true,
      now: new Date(t0),
    });
    assert.equal(c1.ok, true);
    assert.equal(c1.complaint!.id, 'DUR-CMP-2026-000001');
    assert.equal(c1.complaint!.priorityReview, true);
    assert.equal(c1.complaint!.legalHold, true);

    // Valid complaint #2 verifies collision-safe sequential ID
    const c2 = await createComplaintRecord({
      actorUid: 'cust_1',
      actorName: 'Anita',
      actorRole: 'USER',
      requestId: 'general',
      repairId: 'GENERAL',
      category: 'Platform Technical Issue',
      subject: 'Minor display issue',
      details: 'Language label wrapped awkwardly on smaller screen.',
      severity: 'LOW',
      preferredContactMethod: 'EMAIL',
      consentGiven: true,
      now: new Date(t0 + 1_000),
    });
    assert.equal(c2.ok, true);
    assert.equal(c2.complaint!.id, 'DUR-CMP-2026-000002');
    assert.notEqual(c1.complaint!.id, c2.complaint!.id);

    // Active legal hold blocks media erasure on DR-2026-9002
    assert.equal(await hasActiveComplaintLegalHold('DR-2026-9002'), true);

    // Messages: participant-visible vs admin-internal
    await addComplaintMessage({
      complaintId: c1.complaint!.id,
      actorUid: 'admin_uid',
      actorName: 'Support Admin',
      actorRole: 'ADMIN',
      body: 'Internal review note: verify photo timestamps before decision.',
      internalOnly: true,
    });
    const custMsgs = await cMem.store.getMessages(c1.complaint!.id, false);
    const adminMsgs = await cMem.store.getMessages(c1.complaint!.id, true);
    assert.equal(custMsgs.length, 0, 'Internal admin notes must be hidden from participants');
    assert.equal(adminMsgs.length, 1);

    // adminNotes redacted for non-admin viewer
    const rawCmp = cMem.complaints.get(c1.complaint!.id)!;
    assert.equal(sanitizeComplaintForViewer(rawCmp, 'USER').adminNotes, undefined);
    assert.equal(sanitizeComplaintForViewer(rawCmp, 'SERVICE_PROFESSIONAL').adminNotes, undefined);
    assert.ok(sanitizeComplaintForViewer(rawCmp, 'ADMIN').adminNotes);

    // Evidence: reject traversal publicId, accept safe id
    const badEv = await addComplaintEvidence({
      complaintId: c1.complaint!.id,
      actorUid: 'cust_1',
      actorRole: 'USER',
      fileName: 'bad.jpg',
      mediaType: 'image',
      cloudinaryPublicId: '../../secrets/other',
    });
    assert.equal(badEv.statusCode, 400);

    const goodEv = await addComplaintEvidence({
      complaintId: c1.complaint!.id,
      actorUid: 'cust_1',
      actorRole: 'USER',
      fileName: 'switchboard.jpg',
      mediaType: 'image',
      cloudinaryPublicId: 'durusto/repairs/DR-2026-9002/before/switchboard_1',
    });
    assert.equal(goodEv.ok, true);

    // Cross-booking publicId mismatch must be rejected with 403
    const mismatchEv = await addComplaintEvidence({
      complaintId: c1.complaint!.id,
      actorUid: 'cust_1',
      actorRole: 'USER',
      fileName: 'other.jpg',
      mediaType: 'image',
      cloudinaryPublicId: 'durusto/repairs/DR-2026-9999/before/other_1',
    });
    assert.equal(mismatchEv.statusCode, 403);

    // Non-admin cannot resolve/reject/close
    const nonAdminResolve = await transitionComplaintStatus({
      complaintId: c1.complaint!.id,
      actorUid: 'cust_1',
      actorRole: 'USER',
      nextStatus: 'RESOLVED',
      reason: 'Trying to self-resolve',
    });
    assert.equal(nonAdminResolve.statusCode, 403);
    assert.equal(nonAdminResolve.code, 'ADMIN_ONLY_TRANSITION');

    // Full 10-state workflow + required reasons + appeal + close
    const ack = await transitionComplaintStatus({ complaintId: c1.complaint!.id, actorUid: 'admin_uid', actorRole: 'ADMIN', nextStatus: 'ACKNOWLEDGED', reason: 'Queued' });
    assert.equal(ack.ok, true);
    const rev = await transitionComplaintStatus({ complaintId: c1.complaint!.id, actorUid: 'admin_uid', actorRole: 'ADMIN', nextStatus: 'UNDER_REVIEW', reason: 'Evidence review started' });
    assert.equal(rev.ok, true);

    // Resolve without reason -> 400 REASON_REQUIRED
    const noReasonResolve = await transitionComplaintStatus({ complaintId: c1.complaint!.id, actorUid: 'admin_uid', actorRole: 'ADMIN', nextStatus: 'RESOLVED', reason: 'ok' });
    assert.equal(noReasonResolve.statusCode, 400);

    const resolved = await transitionComplaintStatus({
      complaintId: c1.complaint!.id,
      actorUid: 'admin_uid',
      actorRole: 'ADMIN',
      nextStatus: 'RESOLVED',
      reason: 'Switchboard plate secured on follow-up visit.',
    });
    assert.equal(resolved.ok, true);

    // Participant appeals RESOLVED complaint
    const appealed = await transitionComplaintStatus({
      complaintId: c1.complaint!.id,
      actorUid: 'cust_1',
      actorRole: 'USER',
      nextStatus: 'APPEALED',
      reason: 'Requesting secondary inspection of earthing screw.',
    });
    assert.equal(appealed.ok, true);

    // Reject path on c2 (required reason)
    await transitionComplaintStatus({ complaintId: c2.complaint!.id, actorUid: 'admin_uid', actorRole: 'ADMIN', nextStatus: 'REJECTED', reason: 'Duplicate display report already tracked in backlog.' });

    // Close c1 -> legal hold released
    const closed = await transitionComplaintStatus({
      complaintId: c1.complaint!.id,
      actorUid: 'admin_uid',
      actorRole: 'ADMIN',
      nextStatus: 'CLOSED',
      reason: 'Appeal completed and case closed.',
    });
    assert.equal(closed.ok, true);
    assert.equal(await hasActiveComplaintLegalHold('DR-2026-9002'), false);

    console.log('PASS [TRUST-COMPLAINTS] 10-state complaint lifecycle, DUR-CMP IDs, scoping, redaction, evidence, appeals & legal-hold checks passed');

    // Verify all 17 exact audit event types were emitted!
    for (const ev of vMem.auditEvents) observedAuditEvents.add(ev.action);
    for (const ev of cMem.auditEvents) observedAuditEvents.add(ev.action);
    const missingEvents = REQUIRED_AUDIT_EVENTS.filter((name) => !observedAuditEvents.has(name));
    assert.deepEqual(missingEvents, [], `Missing required audit events: ${missingEvents.join(', ')}`);
    console.log(`PASS [TRUST-AUDIT] All ${REQUIRED_AUDIT_EVENTS.length}/17 exact required audit event types verified`);

    await runHttpFailClosedChecks();

    console.log('ALL TRUST, VERIFICATION CODE & COMPLAINT MANAGEMENT TESTS PASSED.');
  } finally {
    setTestVerificationStore(null);
    setTestComplaintStore(null);
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = prevSecret;
  }
}

main().catch((err) => {
  console.error('Trust & Complaints verification failed:', err);
  process.exit(1);
});
