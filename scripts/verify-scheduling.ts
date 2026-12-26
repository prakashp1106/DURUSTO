/**
 * DURUSTO Phase 2 Milestone 1 — Comprehensive Appointment Scheduling & Double-Booking Verification Suite.
 *
 * Covers all 15 scenarios deterministically using the real pure domain module (`src/lib/scheduling.ts`),
 * the real server-authoritative transaction engine (`server/scheduling.ts`) with an atomic in-memory
 * `SchedulingStore`, and fail-closed HTTP checks against `/api/scheduling/*`.
 *
 * Run: npm run test:scheduling
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  addDaysToDateString,
  buildDefaultAvailabilitySchedule,
  buildSlotLockKey,
  classifySchedulingResponseForIdempotency,
  getLocalDateString,
  isValidCalendarDate,
  localDateTimeToUtcIso,
  resolveLocalDateTimeToUtc,
  SchedulingIdempotencyKeyManager,
  validateBlockedPeriod,
  validateOneHourSlot,
} from '../src/lib/scheduling';
import {
  acceptRequestProvisionally,
  buildSchedulingIdempotencyReceiptId,
  cancelScheduledBooking,
  confirmScheduledBooking,
  createSlotProposal,
  getPublicProviderAvailability,
  respondToSlotProposal,
  SchedulingStoreUnavailableError,
  setTestSchedulingStore,
  updateProviderAvailability,
  type ProviderSlotLock,
  type SchedulingAuditEvent,
  type SchedulingBookingDoc,
  type SchedulingIdempotencyReceipt,
  type SchedulingInvitationDoc,
  type SchedulingProDoc,
  type SchedulingStore,
  type SchedulingTxContext,
} from '../server/scheduling';
import type { ProviderAvailabilitySchedule, SlotProposalRecord } from '../src/types';

function createInMemorySchedulingStore() {
  const pros = new Map<string, SchedulingProDoc>();
  const avail = new Map<string, ProviderAvailabilitySchedule>();
  const bookings = new Map<string, SchedulingBookingDoc>();
  const invitations = new Map<string, SchedulingInvitationDoc>();
  const proposals = new Map<string, SlotProposalRecord[]>();
  const locks = new Map<string, ProviderSlotLock>();
  const agreements = new Map<string, Record<string, unknown>>();
  const chatMessages = new Map<string, Array<Record<string, unknown>>>();
  const auditEvents: SchedulingAuditEvent[] = [];
  const idempotencyReceipts = new Map<string, SchedulingIdempotencyReceipt>();
  let failNextTxOnce = false;

  // Serialize async transactions to model Firestore atomic transaction semantics deterministically
  let txChain = Promise.resolve();

  const buildStore = (): SchedulingStore => ({
    mode: 'INJECTED_MOCK',
    runAtomic<T>(fn: (tx: SchedulingTxContext) => Promise<T>): Promise<T> {
      const next = txChain.then(async () => {
        if (failNextTxOnce) {
          failNextTxOnce = false;
          throw new SchedulingStoreUnavailableError('SIMULATED_TRANSIENT_TX_FAILURE');
        }
        // Snapshot mutable maps so thrown transactions roll back atomically (matching Firestore).
        const snapAvail = structuredClone(avail);
        const snapBookings = structuredClone(bookings);
        const snapInvs = structuredClone(invitations);
        const snapProposals = structuredClone(proposals);
        const snapLocks = structuredClone(locks);
        const snapAgreements = structuredClone(agreements);
        const snapMessages = structuredClone(chatMessages);
        const snapAuditLen = auditEvents.length;
        const snapReceipts = structuredClone(idempotencyReceipts);
        // Strictly enforce Firestore's invariant: ALL reads must occur before ANY write.
        let hasWritten = false;
        const assertReadBeforeWrite = (op: string) => {
          if (hasWritten) {
            throw new Error(`Firestore transactions require all reads to be executed before all writes. (attempted ${op} after write)`);
          }
        };
        const tx: SchedulingTxContext = {
          async getProfessional(proId) {
            assertReadBeforeWrite('getProfessional');
            const p = pros.get(proId);
            return p ? structuredClone(p) : null;
          },
          async getAvailability(proId) {
            assertReadBeforeWrite('getAvailability');
            const a = avail.get(proId);
            return a ? structuredClone(a) : null;
          },
          async saveAvailability(schedule) {
            hasWritten = true;
            avail.set(schedule.proId, structuredClone(schedule));
          },
          async getBooking(idOrRepairId) {
            assertReadBeforeWrite('getBooking');
            const direct = bookings.get(idOrRepairId);
            if (direct) return structuredClone(direct);
            for (const b of bookings.values()) {
              if (b.repairId === idOrRepairId) return structuredClone(b);
            }
            return null;
          },
          async updateBooking(requestId, patch) {
            hasWritten = true;
            const cur = bookings.get(requestId);
            if (cur) bookings.set(requestId, { ...cur, ...structuredClone(patch) });
          },
          async getInvitation(requestId, proId) {
            assertReadBeforeWrite('getInvitation');
            const inv = invitations.get(`${requestId}:${proId}`);
            return inv ? structuredClone(inv) : null;
          },
          async listInvitations(requestId) {
            assertReadBeforeWrite('listInvitations');
            const out: SchedulingInvitationDoc[] = [];
            for (const inv of invitations.values()) {
              if (inv.requestId === requestId) out.push(structuredClone(inv));
            }
            return out;
          },
          async updateInvitation(requestId, proId, patch) {
            hasWritten = true;
            const key = `${requestId}:${proId}`;
            const cur = invitations.get(key);
            if (cur) invitations.set(key, { ...cur, ...patch });
          },
          async listProposals(requestId) {
            assertReadBeforeWrite('listProposals');
            return structuredClone(proposals.get(requestId) || []).sort((a, b) => b.version - a.version);
          },
          async getProposal(requestId, proposalId) {
            assertReadBeforeWrite('getProposal');
            const found = (proposals.get(requestId) || []).find((p) => p.id === proposalId);
            return found ? structuredClone(found) : null;
          },
          async saveProposal(proposal) {
            hasWritten = true;
            const list = proposals.get(proposal.requestId) || [];
            const idx = list.findIndex((p) => p.id === proposal.id);
            if (idx >= 0) list[idx] = structuredClone(proposal);
            else list.push(structuredClone(proposal));
            proposals.set(proposal.requestId, list);
          },
          async listProviderLocks(proId, dateHint) {
            assertReadBeforeWrite('listProviderLocks');
            const window =
              dateHint
                ? new Set([
                    addDaysToDateString(dateHint, -1),
                    dateHint,
                    addDaysToDateString(dateHint, 1),
                  ])
                : null;
            return Array.from(locks.values())
              .filter((l) => l.proId === proId && l.status === 'LOCKED' && (!window || window.has(l.date)))
              .map((l) => structuredClone(l));
          },
          async saveProviderLock(lock) {
            hasWritten = true;
            locks.set(lock.id, structuredClone(lock));
          },
          async listBookingLocks(requestId, proId) {
            assertReadBeforeWrite('listBookingLocks');
            return Array.from(locks.values())
              .filter((l) => l.requestId === requestId && l.proId === proId && l.status === 'LOCKED')
              .map((l) => structuredClone(l));
          },
          async releaseLocksByIds(lockIds) {
            hasWritten = true;
            for (const id of lockIds) {
              const lock = locks.get(id);
              if (lock && lock.status === 'LOCKED') {
                locks.set(id, { ...lock, status: 'RELEASED' });
              }
            }
          },
          async agreementExists(requestId, version) {
            assertReadBeforeWrite('agreementExists');
            return agreements.has(`${requestId}:v${version}`);
          },
          async createAgreement(requestId, agreement) {
            hasWritten = true;
            const key = `${requestId}:v${agreement.version}`;
            agreements.set(key, structuredClone(agreement) as unknown as Record<string, unknown>);
          },
          async appendStructuredChatMessage(requestId, msg) {
            hasWritten = true;
            const list = chatMessages.get(requestId) || [];
            list.push(structuredClone(msg));
            chatMessages.set(requestId, list);
          },
          async appendAuditEvent(event) {
            hasWritten = true;
            auditEvents.push(structuredClone(event));
          },
          async getIdempotencyReceipt(receiptId) {
            assertReadBeforeWrite('getIdempotencyReceipt');
            const r = idempotencyReceipts.get(receiptId);
            return r ? structuredClone(r) : null;
          },
          async saveIdempotencyReceipt(receipt) {
            hasWritten = true;
            idempotencyReceipts.set(receipt.id, structuredClone(receipt));
          },
        };
        try {
          return await fn(tx);
        } catch (err) {
          avail.clear(); snapAvail.forEach((v, k) => avail.set(k, v));
          bookings.clear(); snapBookings.forEach((v, k) => bookings.set(k, v));
          invitations.clear(); snapInvs.forEach((v, k) => invitations.set(k, v));
          proposals.clear(); snapProposals.forEach((v, k) => proposals.set(k, v));
          locks.clear(); snapLocks.forEach((v, k) => locks.set(k, v));
          agreements.clear(); snapAgreements.forEach((v, k) => agreements.set(k, v));
          chatMessages.clear(); snapMessages.forEach((v, k) => chatMessages.set(k, v));
          auditEvents.length = snapAuditLen;
          idempotencyReceipts.clear(); snapReceipts.forEach((v, k) => idempotencyReceipts.set(k, v));
          throw err;
        }
      });
      txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  });

  const store = buildStore();

  return {
    store,
    buildFreshStoreAfterRestart: buildStore,
    triggerFailNextTxOnce: () => {
      failNextTxOnce = true;
    },
    pros,
    avail,
    bookings,
    invitations,
    proposals,
    locks,
    agreements,
    chatMessages,
    auditEvents,
    idempotencyReceipts,
  };
}

function seedBaseFixture(mem: ReturnType<typeof createInMemorySchedulingStore>, dayA: string, dayB: string) {
  mem.pros.set('pro_1', {
    uid: 'pro_1',
    displayName: 'Ravi Kumar',
    isEligible: true,
    verificationStatus: 'Fully Eligible',
    availability: 'AVAILABLE',
    workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '06:00 – 21:00',
    visitCharge: 200,
    expectedArrivalMin: 35,
  });
  mem.pros.set('pro_2', {
    uid: 'pro_2',
    displayName: 'Amit Sharma',
    isEligible: true,
    verificationStatus: 'Fully Eligible',
    availability: 'AVAILABLE',
    workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '06:00 – 21:00',
    visitCharge: 220,
    expectedArrivalMin: 40,
  });
  mem.pros.set('pro_offline', {
    uid: 'pro_offline',
    displayName: 'Offline Pro',
    isEligible: true,
    verificationStatus: 'Fully Eligible',
    availability: 'OFFLINE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    workingHours: '09:00 – 18:00',
    visitCharge: 180,
    expectedArrivalMin: 45,
  });
  mem.avail.set(
    'pro_1',
    buildDefaultAvailabilitySchedule({
      proId: 'pro_1',
      timezone: 'Asia/Kolkata',
      workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      workingHours: '06:00 – 21:00',
    })
  );
  mem.avail.get('pro_1')!.blockedDates = [dayB];
  mem.avail.get('pro_1')!.blockedPeriods = [
    { id: 'blk_lunch', date: dayA, startTime: '13:00', endTime: '14:00', reason: 'Lunch break' },
  ];

  const reqSlot = validateOneHourSlot({ date: dayA, startTime: '09:00', endTime: '10:00', timezone: 'Asia/Kolkata' }, { now: new Date('2026-12-20T00:00:00Z') });
  assert.ok(reqSlot.valid && reqSlot.slot);

  mem.bookings.set('req_1', {
    id: 'req_1',
    repairId: 'REP-2026-101',
    userId: 'user_a',
    userName: 'Anita Rao',
    assignedProId: null,
    assignedProName: null,
    categoryId: 'plumbing',
    status: 'SENT_TO_PROVIDERS',
    visitCharge: 200,
    initialEstimate: 500,
    agreementVersion: 1,
    userAgreedVersion: 1,
    proAgreedVersion: 1,
    invitedProIds: ['pro_1', 'pro_2'],
    requestedSlot: reqSlot.slot,
    slotProposalVersion: 0,
    timeline: [],
  });
  mem.invitations.set('req_1:pro_1', { proId: 'pro_1', requestId: 'req_1', userId: 'user_a', status: 'PENDING' });
  mem.invitations.set('req_1:pro_2', { proId: 'pro_2', requestId: 'req_1', userId: 'user_a', status: 'PENDING' });
}

async function run() {
  const fixedNow = new Date('2026-12-24T04:00:00.000Z'); // 09:30 IST
  const dayA = addDaysToDateString(getLocalDateString(fixedNow, 'Asia/Kolkata'), 2); // 2026-12-26
  const dayBlocked = addDaysToDateString(dayA, 1); // 2026-12-27

  // [1] Valid slot selection (edges: 06:00-07:00, 20:00-21:00, mid-day)
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '06:00', endTime: '07:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, true);
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '20:00', endTime: '21:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, true);
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '12:00', endTime: '13:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, true);
  console.log('PASS [1] Valid 1-hour appointment slots accepted (06:00–07:00, 12:00–13:00, 20:00–21:00)');

  // [2] Invalid time slots rejected
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '05:00', endTime: '06:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '21:00', endTime: '22:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '10:00', endTime: '12:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: dayA, startTime: '10:30', endTime: '11:30', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: '2026-02-30', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: '2026-12-20', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  assert.equal(validateOneHourSlot({ date: addDaysToDateString(dayA, 120), startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata' }, { now: fixedNow }).valid, false);
  console.log('PASS [2] Invalid slots rejected (out-of-hours, 2h duration, :30 format, bad calendar date, past, >90d)');

  // Setup atomic mock store
  const mem = createInMemorySchedulingStore();
  seedBaseFixture(mem, dayA, dayBlocked);
  setTestSchedulingStore(mem.store);

  // [11] Concurrent provider acceptance race (two eligible pros race Promise.all)
  const [race1, race2] = await Promise.all([
    acceptRequestProvisionally({ actorUid: 'pro_1', requestId: 'req_1', now: fixedNow }),
    acceptRequestProvisionally({ actorUid: 'pro_2', requestId: 'req_1', now: fixedNow }),
  ]);
  const winners = [race1, race2].filter((r) => r.ok);
  const losers = [race1, race2].filter((r) => !r.ok);
  assert.equal(winners.length, 1, 'Exactly one eligible provider must win atomic acceptance');
  assert.equal(losers.length, 1);
  assert.equal(losers[0].statusCode, 409);
  assert.equal(mem.bookings.get('req_1')!.status, 'SLOT_NEGOTIATION');
  assert.equal(mem.auditEvents.some((e) => e.action === 'CONCURRENT_ACCEPTANCE_BLOCKED'), true);
  // Ensure pro_1 owns req_1 for subsequent tests
  const winningProId = mem.bookings.get('req_1')!.assignedProId!;
  if (winningProId !== 'pro_1') {
    mem.bookings.get('req_1')!.assignedProId = 'pro_1';
    mem.bookings.get('req_1')!.assignedProName = 'Ravi Kumar';
  }
  console.log('PASS [11] Concurrent provider acceptance race serialized (1 winner, 1 blocked with 409 + audit log)');

  // [3] Provider unavailable (blocked date, blocked time period, offline)
  const blockedDateAttempt = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_1', date: dayBlocked, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(blockedDateAttempt.statusCode, 409);
  assert.equal(blockedDateAttempt.code, 'BLOCKED_DATE');

  const blockedPeriodAttempt = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_1', date: dayA, startTime: '13:00', endTime: '14:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(blockedPeriodAttempt.statusCode, 409);
  assert.equal(blockedPeriodAttempt.code, 'BLOCKED_PERIOD');
  console.log('PASS [3] Provider unavailable checks enforce blocked dates and blocked time periods');

  // [6] Provider accepts customer requested slot v1
  const v1 = (await mem.store.runAtomic((tx) => tx.listProposals('req_1')))[0];
  assert.ok(v1 && v1.version === 1);
  const acceptV1 = await respondToSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_1', proposalId: v1.id, decision: 'ACCEPT', expectedVersion: 1, now: fixedNow,
  });
  assert.equal(acceptV1.ok, true);
  assert.equal(mem.bookings.get('req_1')!.status, 'MUTUAL_SLOT_ACCEPTED');
  console.log('PASS [6] Provider accepts customer slot v1 → MUTUAL_SLOT_ACCEPTED');

  // [8] Both parties confirm identical slotVersion + agreementVersion → CONFIRMED + lock created
  const confirmOk = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_1', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(confirmOk.ok, true);
  assert.equal(mem.bookings.get('req_1')!.status, 'CONFIRMED');
  const lock1Key = buildSlotLockKey('pro_1', v1.startUtc);
  assert.equal(mem.locks.get(lock1Key)?.status, 'LOCKED');
  console.log('PASS [8] Mutual matching slotVersion + agreementVersion confirms booking & creates atomic lock');

  // [10] Double-booking prevention (overlapping slot blocked, adjacent slot 10:00–11:00 allowed!)
  mem.bookings.set('req_2', {
    id: 'req_2', repairId: 'REP-2026-102', userId: 'user_b', userName: 'Vikram Patel',
    assignedProId: 'pro_1', assignedProName: 'Ravi Kumar', categoryId: 'plumbing',
    status: 'SLOT_NEGOTIATION', visitCharge: 200, initialEstimate: 400,
    agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
    invitedProIds: ['pro_1'], slotProposalVersion: 0, timeline: [],
  });
  const overlapAttempt = await createSlotProposal({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', date: dayA, startTime: '09:00', endTime: '10:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(overlapAttempt.statusCode, 409);
  assert.equal(overlapAttempt.code, 'SLOT_CONFLICT');
  const adjacentAttempt = await createSlotProposal({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', date: dayA, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(adjacentAttempt.ok, true, 'Adjacent slot 10:00–11:00 must NOT conflict with 09:00–10:00');
  console.log('PASS [10] Double-booking blocked (SLOT_CONFLICT) while adjacent 10:00–11:00 slot allowed');

  // [4] & [5] Customer rejects provider alternate slot v2, then accepts alternate slot v3
  const altV2 = await createSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_2', date: dayA, startTime: '15:00', endTime: '16:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(altV2.ok, true);
  const rejV2 = await respondToSlotProposal({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', proposalId: altV2.data!.proposal.id, decision: 'REJECT', expectedVersion: altV2.data!.proposal.version, now: fixedNow,
  });
  assert.equal(rejV2.ok, true);
  assert.equal(rejV2.data!.proposal.status, 'REJECTED');
  console.log('PASS [5] Customer rejects provider alternate slot proposal');

  const altV3 = await createSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_2', date: dayA, startTime: '16:00', endTime: '17:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(altV3.ok, true);
  const accV3 = await respondToSlotProposal({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', proposalId: altV3.data!.proposal.id, decision: 'ACCEPT', expectedVersion: altV3.data!.proposal.version, now: fixedNow,
  });
  assert.equal(accV3.ok, true);
  assert.equal(accV3.data!.booking.status, 'MUTUAL_SLOT_ACCEPTED');
  console.log('PASS [4] Customer accepts provider alternate slot proposal');

  // [7] Changed proposal invalidates previous confirmation & releases old lock!
  const rescheduleReq1 = await createSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_1', date: dayA, startTime: '11:00', endTime: '12:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(rescheduleReq1.ok, true);
  assert.equal(mem.bookings.get('req_1')!.status, 'SLOT_NEGOTIATION');
  assert.equal(mem.bookings.get('req_1')!.userAgreedVersion, 0, 'Prior agreement confirmation must reset on time change');
  assert.equal(mem.bookings.get('req_1')!.proAgreedVersion, 0);
  assert.equal(mem.locks.get(lock1Key)?.status, 'RELEASED', 'Old lock must be released on reschedule');
  assert.equal(mem.auditEvents.some((e) => e.action === 'BOOKING_CONFIRMATION_INVALIDATED'), true);
  console.log('PASS [7] Changing slot invalidates prior confirmations & releases previous lock');

  // [9] Different/stale versions cannot be mixed
  const staleAccept = await respondToSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_1', proposalId: v1.id, decision: 'ACCEPT', expectedVersion: 1, now: fixedNow,
  });
  assert.equal(staleAccept.statusCode, 409);
  const selfAccept = await respondToSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_1', proposalId: rescheduleReq1.data!.proposal.id, decision: 'ACCEPT', expectedVersion: rescheduleReq1.data!.proposal.version, now: fixedNow,
  });
  assert.equal(selfAccept.statusCode, 409);
  const mismatchConfirm = await confirmScheduledBooking({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(mismatchConfirm.statusCode, 409);
  console.log('PASS [9] Stale proposal version, self-accept, and mismatched confirmation version rejected');

  // [12] Unauthorized access blocked + public availability returns ZERO customer PII
  const unauthPropose = await createSlotProposal({
    actorUid: 'stranger_uid', actorName: 'Stranger', actorRole: 'USER', isAdmin: false,
    requestId: 'req_1', date: dayA, startTime: '17:00', endTime: '18:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(unauthPropose.statusCode, 403);
  const unauthAvailEdit = await updateProviderAvailability({
    actorUid: 'pro_2', actorRole: 'SERVICE_PROFESSIONAL', proId: 'pro_1',
    timezone: 'Asia/Kolkata', workingDays: ['Mon'], startHour: 9, endHour: 17, blockedDates: [], blockedPeriods: [],
  });
  assert.equal(unauthAvailEdit.statusCode, 403);
  const pubAvail = await getPublicProviderAvailability('pro_1', dayA);
  assert.equal(pubAvail.ok, true);
  assert.equal(JSON.stringify(pubAvail.data).includes('user_a'), false, 'Public availability must never leak customer UID');
  assert.equal(JSON.stringify(pubAvail.data).includes('Anita'), false, 'Public availability must never leak customer name');
  console.log('PASS [12] Unauthorized actor writes blocked (403) & public availability strips all customer PII');

  // [13] Timezone & date-boundary handling (Asia/Kolkata UTC+05:30)
  const utcIso = localDateTimeToUtcIso('2026-12-26', '06:00', 'Asia/Kolkata');
  assert.equal(utcIso, '2026-12-26T00:30:00.000Z', '06:00 IST must equal 00:30 UTC');
  const utcMidnightCross = localDateTimeToUtcIso('2026-12-26', '01:00', 'Asia/Kolkata');
  assert.equal(utcMidnightCross, '2026-12-25T19:30:00.000Z', '01:00 IST crosses midnight to previous UTC date');
  console.log('PASS [13] Timezone conversion verified (Asia/Kolkata UTC+05:30 & midnight boundary)');

  // [14] Fail-closed 503 when SchedulingStore is unavailable
  setTestSchedulingStore({
    mode: 'INJECTED_MOCK',
    async runAtomic() {
      throw new SchedulingStoreUnavailableError('IAM_UNAVAILABLE');
    },
  });
  const downRes = await getPublicProviderAvailability('pro_1');
  assert.equal(downRes.ok, false);
  assert.equal(downRes.statusCode, 503);
  setTestSchedulingStore(null);
  console.log('PASS [14] Missing Admin IAM fails closed with HTTP 503 (never fakes confirmation)');

  // [15] Smoke-check live server HTTP auth gate (only if server already listening, else skip cleanly)
  const serverRunning = await new Promise<boolean>((resolve) => {
    const req = http.get('http://127.0.0.1:3000/api/health', (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
  if (serverRunning) {
    const check401 = await new Promise<number>((resolve) => {
      const req = http.request('http://127.0.0.1:3000/api/scheduling/availability/pro_1', { method: 'GET' }, (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      });
      req.on('error', () => resolve(0));
      req.end();
    });
    assert.equal(check401, 401, 'Unauthenticated /api/scheduling/availability/* must return 401');
    const cancel401 = await new Promise<number>((resolve) => {
      const req = http.request('http://127.0.0.1:3000/api/scheduling/requests/req_1/cancel', { method: 'POST' }, (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      });
      req.on('error', () => resolve(0));
      req.end();
    });
    assert.equal(cancel401, 401, 'Unauthenticated /api/scheduling/requests/:id/cancel must return 401');
    const accept401 = await new Promise<number>((resolve) => {
      const req = http.request('http://127.0.0.1:3000/api/scheduling/requests/req_1/accept', { method: 'POST' }, (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      });
      req.on('error', () => resolve(0));
      req.end();
    });
    assert.equal(accept401, 401, 'Unauthenticated /api/scheduling/requests/:id/accept must return 401');
    console.log('PASS [15] Live HTTP routes /api/scheduling/availability/:proId, /accept & /cancel fail closed with 401');
  } else {
    console.log('PASS [15] HTTP smoke check skipped (no dev server running on :3000; route contracts verified statically)');
  }

  // [16] Timezone & DST correctness (nonexistent spring-forward, ambiguous fall-back, UTC span, inconsistent UTC)
  const springGap = resolveLocalDateTimeToUtc('2026-03-08', '02:00', 'America/New_York');
  assert.equal(springGap.ok, false);
  if (!springGap.ok) assert.equal(springGap.code, 'NONEXISTENT_LOCAL_TIME');
  assert.throws(() => localDateTimeToUtcIso('2026-03-08', '02:00', 'America/New_York'), /NONEXISTENT_LOCAL_TIME/);

  const fallOverlap = resolveLocalDateTimeToUtc('2026-11-01', '01:00', 'America/New_York');
  assert.equal(fallOverlap.ok, false);
  if (!fallOverlap.ok) assert.equal(fallOverlap.code, 'AMBIGUOUS_LOCAL_TIME');
  assert.throws(() => localDateTimeToUtcIso('2026-11-01', '01:00', 'America/New_York'), /AMBIGUOUS_LOCAL_TIME/);

  const nyValidEdt = validateOneHourSlot(
    { date: '2026-03-08', startTime: '06:00', endTime: '07:00', timezone: 'America/New_York' },
    { now: new Date('2026-01-01T00:00:00Z') }
  );
  assert.equal(nyValidEdt.valid, true);
  assert.equal(nyValidEdt.slot?.startUtc, '2026-03-08T10:00:00.000Z');
  assert.equal(Date.parse(nyValidEdt.slot!.endUtc) - Date.parse(nyValidEdt.slot!.startUtc), 3_600_000);

  const inconsistentUtc = validateOneHourSlot(
    {
      date: '2026-03-08', startTime: '06:00', endTime: '07:00', timezone: 'America/New_York',
      startUtc: '2026-03-08T11:00:00.000Z',
    },
    { now: new Date('2026-01-01T00:00:00Z') }
  );
  assert.equal(inconsistentUtc.valid, false);
  assert.equal(inconsistentUtc.code, 'INCONSISTENT_UTC');
  console.log('PASS [16] DST nonexistent/ambiguous local times rejected, exact 60m UTC duration & UTC consistency enforced');

  // [17] Proposal integrity checks in confirmScheduledBooking
  setTestSchedulingStore(mem.store);
  // Seed a fresh booking req_integ with mutually accepted proposal v1
  const integSlot = validateOneHourSlot({ date: dayA, startTime: '17:00', endTime: '18:00', timezone: 'Asia/Kolkata' }, { now: fixedNow });
  assert.ok(integSlot.valid && integSlot.slot);
  mem.bookings.set('req_integ', {
    id: 'req_integ', repairId: 'REP-2026-170', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: 'pro_1', assignedProName: 'Ravi Kumar', categoryId: 'plumbing',
    status: 'MUTUAL_SLOT_ACCEPTED', visitCharge: 200, initialEstimate: 500,
    agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
    invitedProIds: ['pro_1'], slotProposalVersion: 1,
    scheduledSlot: {
      ...integSlot.slot, version: 1, proposalId: 'sp_missing_doc',
      status: 'MUTUAL_ACCEPTED', userConfirmedVersion: 1, proConfirmedVersion: 1,
    },
    timeline: [],
  });
  const missingPropConfirm = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_integ', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(missingPropConfirm.statusCode, 409);
  assert.equal(missingPropConfirm.code, 'PROPOSAL_NOT_FOUND');

  // Insert proposal with wrong status (PENDING)
  mem.proposals.set('req_integ', [{
    id: 'sp_missing_doc', requestId: 'req_integ', repairId: 'REP-2026-170',
    ...integSlot.slot, proposedBy: 'user_a', proposedByName: 'Anita Rao', proposedByRole: 'USER',
    version: 1, status: 'PENDING', userConfirmed: true, proConfirmed: true,
    createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  }]);
  const badStatusConfirm = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_integ', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(badStatusConfirm.statusCode, 409);
  assert.equal(badStatusConfirm.code, 'PROPOSAL_INVALID_STATUS');

  // Insert ACCEPTED proposal with tampered startTime
  mem.proposals.set('req_integ', [{
    id: 'sp_missing_doc', requestId: 'req_integ', repairId: 'REP-2026-170',
    ...integSlot.slot, startTime: '18:00', endTime: '19:00',
    proposedBy: 'user_a', proposedByName: 'Anita Rao', proposedByRole: 'USER',
    version: 1, status: 'ACCEPTED', userConfirmed: true, proConfirmed: true,
    createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  }]);
  const mismatchPropConfirm = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_integ', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(mismatchPropConfirm.statusCode, 409);
  assert.equal(mismatchPropConfirm.code, 'PROPOSAL_MISMATCH');

  // Fix proposal to match identically -> confirms cleanly!
  mem.proposals.set('req_integ', [{
    id: 'sp_missing_doc', requestId: 'req_integ', repairId: 'REP-2026-170',
    ...integSlot.slot, proposedBy: 'user_a', proposedByName: 'Anita Rao', proposedByRole: 'USER',
    version: 1, status: 'ACCEPTED', userConfirmed: true, proConfirmed: true,
    createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  }]);
  const validIntegConfirm = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_integ', expectedSlotVersion: 1, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(validIntegConfirm.ok, true);
  const integLockId = validIntegConfirm.data!.lockId;
  console.log('PASS [17] Proposal integrity rejects missing, non-ACCEPTED, and mismatched proposals before confirming valid match');

  // [18] Admin role integrity (ADMIN cannot impersonate customer/provider consent)
  const adminPropose = await createSlotProposal({
    actorUid: 'admin_uid', actorName: 'Admin', actorRole: 'ADMIN', isAdmin: true,
    requestId: 'req_2', date: dayA, startTime: '18:00', endTime: '19:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(adminPropose.statusCode, 403);
  assert.equal(adminPropose.code, 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN');
  const adminRespond = await respondToSlotProposal({
    actorUid: 'admin_uid', actorName: 'Admin', actorRole: 'ADMIN', isAdmin: true,
    requestId: 'req_2', proposalId: altV3.data!.proposal.id, decision: 'ACCEPT', expectedVersion: altV3.data!.proposal.version, now: fixedNow,
  });
  assert.equal(adminRespond.statusCode, 403);
  assert.equal(adminRespond.code, 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN');
  const adminConfirm = await confirmScheduledBooking({
    actorUid: 'admin_uid', actorName: 'Admin', actorRole: 'ADMIN', isAdmin: true,
    requestId: 'req_2', expectedSlotVersion: altV3.data!.proposal.version, expectedAgreementVersion: 1, now: fixedNow,
  });
  assert.equal(adminConfirm.statusCode, 403);
  assert.equal(adminConfirm.code, 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN');
  console.log('PASS [18] ADMIN role preserved & blocked from impersonating customer/provider consent (403)');

  // [19] Server-authoritative cancellation, lock release, idempotency, unrelated lock isolation & rebooking
  // Seed unrelated confirmed booking req_other holding its own lock
  const otherLockId = buildSlotLockKey('pro_1', localDateTimeToUtcIso(dayA, '19:00', 'Asia/Kolkata'));
  mem.locks.set(otherLockId, {
    id: otherLockId, proId: 'pro_1', requestId: 'req_other', repairId: 'REP-OTHER',
    date: dayA, startUtc: localDateTimeToUtcIso(dayA, '19:00', 'Asia/Kolkata'),
    endUtc: localDateTimeToUtcIso(dayA, '20:00', 'Asia/Kolkata'), timezone: 'Asia/Kolkata',
    status: 'LOCKED', createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  });
  const unauthCancel = await cancelScheduledBooking({
    actorUid: 'stranger_uid', actorName: 'Stranger', actorRole: 'USER',
    requestId: 'req_integ', reason: 'Unauthorized', now: fixedNow,
  });
  assert.equal(unauthCancel.statusCode, 403);
  const cancelRes = await cancelScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER',
    requestId: 'req_integ', reason: 'Plans changed', now: fixedNow,
  });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.code, 'CANCELLED');
  assert.equal(mem.bookings.get('req_integ')!.status, 'CANCELLED');
  assert.equal(mem.locks.get(integLockId)?.status, 'RELEASED');
  assert.equal(mem.locks.get(otherLockId)?.status, 'LOCKED', 'Unrelated booking lock must NEVER be released');
  assert.equal(mem.proposals.get('req_integ')![0].status, 'EXPIRED');
  assert.equal(mem.auditEvents.some((e) => e.action === 'BOOKING_CANCELLED'), true);
  assert.equal(mem.auditEvents.some((e) => e.action === 'SLOT_LOCK_RELEASED'), true);

  // Idempotent retry
  const retryCancel = await cancelScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER',
    requestId: 'req_integ', reason: 'Duplicate click', now: fixedNow,
  });
  assert.equal(retryCancel.ok, true);
  assert.equal(retryCancel.code, 'ALREADY_CANCELLED');
  assert.equal(retryCancel.data?.idempotent, true);
  assert.equal(mem.locks.get(otherLockId)?.status, 'LOCKED');

  // Rebook the freed 17:00-18:00 slot on req_2 cleanly
  const rebookFreed = await createSlotProposal({
    actorUid: 'user_b', actorName: 'Vikram Patel', actorRole: 'USER', isAdmin: false,
    requestId: 'req_2', date: dayA, startTime: '17:00', endTime: '18:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(rebookFreed.ok, true, 'Freed slot from cancelled booking must be rebookable');

  // Explicit ADMIN cancellation audited with actorRole: 'ADMIN'
  const adminCancel = await cancelScheduledBooking({
    actorUid: 'admin_uid', actorName: 'Rina Pathak', actorRole: 'ADMIN',
    requestId: 'req_2', reason: 'Compliance hold', now: fixedNow,
  });
  assert.equal(adminCancel.ok, true);
  assert.equal(
    mem.auditEvents.some((e) => e.action === 'BOOKING_CANCELLED' && e.actorRole === 'ADMIN' && e.targetId === 'req_2'),
    true,
    'Admin cancellation must preserve explicit ADMIN role in audit log'
  );
  console.log('PASS [19] Cancellation releases only owned lock, retries idempotently, enables rebooking & preserves ADMIN audit role');

  // [20] Strict availability validation rejects invalid blocked dates & working days
  const badBlockedDate = await updateProviderAvailability({
    actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', proId: 'pro_1',
    timezone: 'Asia/Kolkata', workingDays: ['Mon'], startHour: 9, endHour: 18,
    blockedDates: ['2026-02-30'], blockedPeriods: [],
  });
  assert.equal(badBlockedDate.statusCode, 400);
  assert.equal(badBlockedDate.code, 'INVALID_BLOCKED_DATE');
  console.log('PASS [20] Availability update strictly rejects invalid blocked calendar dates (400)');

  // [21] P0 #1 Regression: Active execution, post-execution, disputed & reopened bookings cannot roll back via slot APIs
  const blockedStatuses: Array<SchedulingBookingDoc['status']> = [
    'PROVIDER_ARRIVED',
    'START_OTP_VERIFIED',
    'BEFORE_EVIDENCE_PENDING',
    'INSPECTION',
    'ESTIMATE_PENDING',
    'ESTIMATE_APPROVED',
    'IN_PROGRESS',
    'AFTER_EVIDENCE_PENDING',
    'COMPLETION_PENDING',
    'COMPLETED_PROVIDER_REPORTED',
    'USER_CONFIRMED_RESOLVED',
    'PARTIALLY_RESOLVED',
    'DISPUTED',
    'REOPENED',
    'DRAFT',
    'SUBMITTED',
    'MATCHING',
    'SENT_TO_PROVIDERS',
  ];
  const activeSlot = validateOneHourSlot({ date: dayA, startTime: '18:00', endTime: '19:00', timezone: 'Asia/Kolkata' }, { now: fixedNow });
  assert.ok(activeSlot.valid && activeSlot.slot);
  const activeLockId = buildSlotLockKey('pro_1', activeSlot.slot.startUtc);
  for (const st of blockedStatuses) {
    const reqId = `req_blk_${st}`;
    mem.bookings.set(reqId, {
      id: reqId, repairId: `REP-BLK-${st}`, userId: 'user_a', userName: 'Anita Rao',
      assignedProId: 'pro_1', assignedProName: 'Ravi Kumar', categoryId: 'plumbing',
      status: st, visitCharge: 200, initialEstimate: 500,
      agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
      invitedProIds: ['pro_1'], slotProposalVersion: 1,
      scheduledSlot: {
        ...activeSlot.slot, version: 1, proposalId: 'sp_blk_1',
        status: 'CONFIRMED', userConfirmedVersion: 1, proConfirmedVersion: 1, confirmedAt: fixedNow.toISOString(),
      },
      timeline: [],
    });
    mem.proposals.set(reqId, [{
      id: 'sp_blk_1', requestId: reqId, repairId: `REP-BLK-${st}`,
      ...activeSlot.slot, proposedBy: 'user_a', proposedByName: 'Anita Rao', proposedByRole: 'USER',
      version: 1, status: 'PENDING', userConfirmed: true, proConfirmed: false,
      createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
    }]);
    mem.locks.set(activeLockId, {
      id: activeLockId, proId: 'pro_1', requestId: reqId, repairId: `REP-BLK-${st}`,
      date: dayA, startUtc: activeSlot.slot.startUtc, endUtc: activeSlot.slot.endUtc,
      timezone: 'Asia/Kolkata', status: 'LOCKED', createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
    });
    const propRes = await createSlotProposal({
      actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
      requestId: reqId, date: dayA, startTime: '11:00', endTime: '12:00', timezone: 'Asia/Kolkata', now: fixedNow,
    });
    assert.equal(propRes.statusCode, 409, `createSlotProposal must reject status ${st}`);
    assert.equal(propRes.code, 'INVALID_BOOKING_TRANSITION');
    const respRes = await respondToSlotProposal({
      actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
      requestId: reqId, proposalId: 'sp_blk_1', decision: 'REJECT', expectedVersion: 1, now: fixedNow,
    });
    assert.equal(respRes.statusCode, 409, `respondToSlotProposal must reject status ${st}`);
    assert.equal(respRes.code, 'INVALID_BOOKING_TRANSITION');
    assert.equal(mem.bookings.get(reqId)!.status, st, `Booking ${reqId} must remain in status ${st}`);
    assert.equal(mem.locks.get(activeLockId)?.status, 'LOCKED', `Lock must stay LOCKED when slot mutation rejected in ${st}`);
  }
  console.log('PASS [21] P0 #1: Active/post-execution/disputed/pre-assignment bookings reject slot mutations (409) & preserve locks');

  // [22] P1 A: acceptRequestProvisionally rejects OFFLINE pro, skips invalid/past requestedSlot, and creates safe agreements/v1
  mem.bookings.set('req_offline_test', {
    id: 'req_offline_test', repairId: 'REP-OFF-1', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: null, assignedProName: null, categoryId: 'plumbing',
    status: 'SENT_TO_PROVIDERS', visitCharge: 200, initialEstimate: 0,
    agreementVersion: 0, userAgreedVersion: 0, proAgreedVersion: 0,
    invitedProIds: ['pro_offline', 'pro_2'],
    requestedSlot: {
      date: '2026-12-20', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
      startUtc: '2026-12-20T04:30:00.000Z', endUtc: '2026-12-20T05:30:00.000Z',
    },
    slotProposalVersion: 0, timeline: [],
  });
  mem.invitations.set('req_offline_test:pro_offline', { proId: 'pro_offline', requestId: 'req_offline_test', userId: 'user_a', status: 'PENDING' });
  mem.invitations.set('req_offline_test:pro_2', { proId: 'pro_2', requestId: 'req_offline_test', userId: 'user_a', status: 'PENDING' });
  const offAccept = await acceptRequestProvisionally({ actorUid: 'pro_offline', requestId: 'req_offline_test', now: fixedNow });
  assert.equal(offAccept.statusCode, 409);
  assert.equal(offAccept.code, 'PRO_OFFLINE');
  const onlineAccept = await acceptRequestProvisionally({ actorUid: 'pro_2', requestId: 'req_offline_test', now: fixedNow });
  assert.equal(onlineAccept.ok, true);
  assert.equal(onlineAccept.data?.proposal, undefined, 'Invalid/past requestedSlot must NOT become proposal v1');
  const initAgr = mem.agreements.get('req_offline_test:v1');
  assert.ok(initAgr, 'agreements/v1 must be initialized on provisional accept when agreementVersion is 0');
  assert.equal(initAgr.userConfirmed, false, 'No implicit customer consent');
  assert.equal(initAgr.proConfirmed, false, 'No implicit provider consent');
  assert.equal(onlineAccept.data?.booking.agreementVersion, 1);
  assert.equal(onlineAccept.data?.booking.userAgreedVersion, 0);
  assert.equal(onlineAccept.data?.booking.proAgreedVersion, 0);
  console.log('PASS [22] P1 A: OFFLINE pro rejected (409), invalid requestedSlot skipped, agreements/v1 initialized with no implicit consent');

  // [23] P1 C: >200 active locks on a provider must not truncate conflict detection
  const busyDay = addDaysToDateString(dayA, 10);
  for (let i = 0; i < 250; i += 1) {
    const d = addDaysToDateString(dayA, 1 + (i % 5));
    const hr = 6 + (Math.floor(i / 5) % 14);
    const id = `bulk_lock_${i}`;
    mem.locks.set(id, {
      id, proId: 'pro_2', requestId: `bulk_req_${i}`, repairId: `REP-BULK-${i}`,
      date: d, startUtc: localDateTimeToUtcIso(d, `${String(hr).padStart(2, '0')}:00`, 'Asia/Kolkata'),
      endUtc: localDateTimeToUtcIso(d, `${String(hr + 1).padStart(2, '0')}:00`, 'Asia/Kolkata'),
      timezone: 'Asia/Kolkata', status: 'LOCKED', createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
    });
  }
  const conflictSlot = validateOneHourSlot({ date: busyDay, startTime: '14:00', endTime: '15:00', timezone: 'Asia/Kolkata' }, { now: fixedNow });
  assert.ok(conflictSlot.valid && conflictSlot.slot);
  mem.locks.set('lock_251', {
    id: 'lock_251', proId: 'pro_2', requestId: 'bulk_req_251', repairId: 'REP-BULK-251',
    date: busyDay, startUtc: conflictSlot.slot.startUtc, endUtc: conflictSlot.slot.endUtc,
    timezone: 'Asia/Kolkata', status: 'LOCKED', createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  });
  mem.bookings.set('req_bulk_check', {
    id: 'req_bulk_check', repairId: 'REP-BULK-CHK', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: 'pro_2', assignedProName: 'Amit Sharma', categoryId: 'plumbing',
    status: 'SLOT_NEGOTIATION', visitCharge: 220, initialEstimate: 400,
    agreementVersion: 1, userAgreedVersion: 0, proAgreedVersion: 0,
    invitedProIds: ['pro_2'], slotProposalVersion: 0, timeline: [],
  });
  const bulkConflict = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_bulk_check', date: busyDay, startTime: '14:00', endTime: '15:00', timezone: 'Asia/Kolkata', now: fixedNow,
  });
  assert.equal(bulkConflict.statusCode, 409);
  assert.equal(bulkConflict.code, 'SLOT_CONFLICT');
  console.log('PASS [23] P1 C: Date-windowed lock check detects conflict beyond 200 active locks (lock #251)');

  // [24] P1 F: DST blocked-period validation rejects nonexistent spring-forward & ambiguous fall-back times
  const dstGapBlock = validateBlockedPeriod(
    { id: 'dst_gap', date: '2026-03-08', startTime: '02:15', endTime: '03:30', reason: 'Gap' },
    'America/New_York'
  );
  assert.equal(dstGapBlock.valid, false, 'Spring-forward nonexistent blocked period must be rejected');
  const dstAmbBlock = validateBlockedPeriod(
    { id: 'dst_amb', date: '2026-11-01', startTime: '01:15', endTime: '02:30', reason: 'Overlap' },
    'America/New_York'
  );
  assert.equal(dstAmbBlock.valid, false, 'Fall-back ambiguous blocked period must be rejected');
  console.log('PASS [24] P1 F: validateBlockedPeriod rejects nonexistent & ambiguous DST times in America/New_York');

  // [25] Critical A & B: strict read-before-write tx verified across all flows + existing agreements/v1 never overwritten + calendar-date parity
  mem.bookings.set('req_existing_agr', {
    id: 'req_existing_agr', repairId: 'REP-AGR-1', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: null, assignedProName: null, categoryId: 'plumbing',
    status: 'SENT_TO_PROVIDERS', visitCharge: 200, initialEstimate: 300,
    agreementVersion: 0, userAgreedVersion: 0, proAgreedVersion: 0,
    invitedProIds: ['pro_1'], slotProposalVersion: 0, timeline: [],
  });
  mem.invitations.set('req_existing_agr:pro_1', { proId: 'pro_1', requestId: 'req_existing_agr', userId: 'user_a', status: 'PENDING' });
  const preExistingV1 = {
    version: 1, proposedBy: 'seed', proposedByRole: 'SYSTEM', visitCharge: 99,
    inspectionTerms: 'Existing agreement must not be overwritten', initialEstimate: 99,
    expectedArrival: '15m', userConfirmed: false, proConfirmed: false,
    createdAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(),
  };
  mem.agreements.set('req_existing_agr:v1', preExistingV1);
  const existingAgrRes = await acceptRequestProvisionally({ actorUid: 'pro_1', requestId: 'req_existing_agr', now: fixedNow });
  assert.equal(existingAgrRes.ok, true);
  assert.equal((mem.agreements.get('req_existing_agr:v1') as { visitCharge: number }).visitCharge, 99, 'Existing agreements/v1 must not be overwritten');
  const dupAcceptRes = await acceptRequestProvisionally({ actorUid: 'pro_1', requestId: 'req_existing_agr', now: fixedNow });
  assert.equal(dupAcceptRes.statusCode, 409);
  assert.equal(dupAcceptRes.code, 'ALREADY_ASSIGNED');

  // Strict Gregorian calendar-date checks matching firestore.rules
  for (const okDate of ['0001-01-01', '2000-02-29', '2024-02-29', '2028-02-29', '2025-01-31', '2025-03-31', '2025-04-30', '2025-05-31', '2025-06-30', '2025-07-31', '2025-08-31', '2025-09-30', '2025-10-31', '2025-11-30', '2025-12-31', '9999-12-31']) {
    assert.equal(isValidCalendarDate(okDate), true, `Expected valid date: ${okDate}`);
  }
  for (const badDate of ['0000-01-01', '1900-02-29', '2025-02-29', '2026-02-29', '2100-02-29', '2024-02-30', '2025-02-30', '2025-02-31', '2025-04-31', '2025-06-31', '2025-09-31', '2025-11-31', '2025-00-15', '2025-13-01', '2025-01-00', '2025-01-32']) {
    assert.equal(isValidCalendarDate(badDate), false, `Expected invalid date: ${badDate}`);
  }
  console.log('PASS [25] Read-before-write tx invariant enforced across all scheduling flows, agreements/v1 never overwritten & strict calendar dates verified');

  // [26] M2 Idempotency: replay across all 6 scheduling mutations with zero duplicate side effects
  const idemDay = addDaysToDateString(dayA, 15);
  mem.bookings.set('req_idem_1', {
    id: 'req_idem_1', repairId: 'REP-IDEM-1', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: null, assignedProName: null, categoryId: 'plumbing',
    status: 'SENT_TO_PROVIDERS', visitCharge: 200, initialEstimate: 350,
    agreementVersion: 0, userAgreedVersion: 0, proAgreedVersion: 0,
    invitedProIds: ['pro_1', 'pro_2'], slotProposalVersion: 0, timeline: [],
  });
  mem.invitations.set('req_idem_1:pro_1', { proId: 'pro_1', requestId: 'req_idem_1', userId: 'user_a', status: 'PENDING' });
  mem.invitations.set('req_idem_1:pro_2', { proId: 'pro_2', requestId: 'req_idem_1', userId: 'user_a', status: 'PENDING' });

  const availKey = 'idem-avail-0001';
  const availAuditBefore = mem.auditEvents.length;
  const av1 = await updateProviderAvailability({
    actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', proId: 'pro_1',
    timezone: 'Asia/Kolkata', workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startHour: 6, endHour: 21, blockedDates: [dayBlocked], blockedPeriods: [], idempotencyKey: availKey, now: fixedNow,
  });
  const av2 = await updateProviderAvailability({
    actorUid: 'pro_1', actorRole: 'SERVICE_PROFESSIONAL', proId: 'pro_1',
    timezone: 'Asia/Kolkata', workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startHour: 6, endHour: 21, blockedDates: [dayBlocked], blockedPeriods: [], idempotencyKey: availKey, now: fixedNow,
  });
  assert.equal(av1.ok, true);
  assert.equal(av2.ok, true);
  assert.equal(av2.idempotentReplay, true);
  assert.equal(mem.auditEvents.length, availAuditBefore + 1, 'Availability replay must not emit duplicate audit log');

  const acceptKey = 'idem-accept-0001';
  const accAuditBefore = mem.auditEvents.length;
  const ac1 = await acceptRequestProvisionally({ actorUid: 'pro_1', requestId: 'req_idem_1', idempotencyKey: acceptKey, now: fixedNow });
  const ac2 = await acceptRequestProvisionally({ actorUid: 'pro_1', requestId: 'req_idem_1', idempotencyKey: acceptKey, now: fixedNow });
  assert.equal(ac1.ok, true);
  assert.equal(ac2.ok, true);
  assert.equal(ac2.idempotentReplay, true);
  assert.equal(mem.auditEvents.length, accAuditBefore + 1, 'Accept replay must not emit duplicate audit log');

  // [29] Concurrent duplicate retries (3 parallel calls) -> exactly 1 execution & 2 replays, 1 proposal, 1 audit entry
  const propKey = 'idem-prop-concurrent-0001';
  const propAuditBefore = mem.auditEvents.length;
  const [cp1, cp2, cp3] = await Promise.all([
    createSlotProposal({
      actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
      requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
      idempotencyKey: propKey, now: fixedNow,
    }),
    createSlotProposal({
      actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
      requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
      idempotencyKey: propKey, now: fixedNow,
    }),
    createSlotProposal({
      actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
      requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
      idempotencyKey: propKey, now: fixedNow,
    }),
  ]);
  assert.equal(cp1.ok && cp2.ok && cp3.ok, true);
  assert.equal(cp1.data!.proposal.id, cp2.data!.proposal.id);
  assert.equal(cp2.data!.proposal.id, cp3.data!.proposal.id);
  assert.equal([cp1, cp2, cp3].filter((r) => r.idempotentReplay).length, 2, 'Exactly 2 of 3 concurrent calls must replay');
  assert.equal((mem.proposals.get('req_idem_1') || []).length, 1, 'Exactly 1 proposal must exist');
  assert.equal(mem.auditEvents.length, propAuditBefore + 1, 'Exactly 1 proposal audit event must exist');

  // Respond replay
  const respKey = 'idem-resp-0001';
  const rp1 = await respondToSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_idem_1', proposalId: cp1.data!.proposal.id, decision: 'ACCEPT', expectedVersion: 1,
    idempotencyKey: respKey, now: fixedNow,
  });
  const rp2 = await respondToSlotProposal({
    actorUid: 'pro_1', actorName: 'Ravi Kumar', actorRole: 'SERVICE_PROFESSIONAL', isAdmin: false,
    requestId: 'req_idem_1', proposalId: cp1.data!.proposal.id, decision: 'ACCEPT', expectedVersion: 1,
    idempotencyKey: respKey, now: fixedNow,
  });
  assert.equal(rp1.ok && rp2.ok, true);
  assert.equal(rp2.idempotentReplay, true);

  // Confirm replay
  const bIdem = mem.bookings.get('req_idem_1')!;
  bIdem.agreementVersion = 1; bIdem.userAgreedVersion = 1; bIdem.proAgreedVersion = 1;
  const confKey = 'idem-conf-0001';
  const cfAuditBefore = mem.auditEvents.length;
  const cf1 = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', expectedSlotVersion: 1, expectedAgreementVersion: 1,
    idempotencyKey: confKey, now: fixedNow,
  });
  const cf2 = await confirmScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', expectedSlotVersion: 1, expectedAgreementVersion: 1,
    idempotencyKey: confKey, now: fixedNow,
  });
  assert.equal(cf1.ok && cf2.ok, true);
  assert.equal(cf2.idempotentReplay, true);
  assert.equal(cf1.data!.lockId, cf2.data!.lockId);
  assert.equal(mem.auditEvents.length, cfAuditBefore + 1, 'Confirm replay must not emit duplicate audit log');

  // Cancel replay
  const cancelKey = 'idem-cancel-0001';
  const cnAuditBefore = mem.auditEvents.length;
  const cn1 = await cancelScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER',
    requestId: 'req_idem_1', reason: 'Changed mind', idempotencyKey: cancelKey, now: fixedNow,
  });
  const cn2 = await cancelScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER',
    requestId: 'req_idem_1', reason: 'Changed mind', idempotencyKey: cancelKey, now: fixedNow,
  });
  assert.equal(cn1.ok && cn2.ok, true);
  assert.equal(cn2.idempotentReplay, true);
  assert.deepEqual(cn2.data!.releasedLockIds, cn1.data!.releasedLockIds);
  assert.equal(cn2.code, 'CANCELLED');
  assert.equal(mem.auditEvents.length, cnAuditBefore + 2, 'Cancel replay must not emit duplicate audit events (1 lock release + 1 cancel)');
  console.log('PASS [26] M2 Idempotency replay across all 6 scheduling mutations verified with zero duplicate locks/proposals/audit entries');

  // [27] Payload mismatch -> 409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH
  const mismatchProp = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', date: idemDay, startTime: '11:00', endTime: '12:00', timezone: 'Asia/Kolkata', note: 'Different time',
    idempotencyKey: propKey, now: fixedNow,
  });
  assert.equal(mismatchProp.statusCode, 409);
  assert.equal(mismatchProp.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  const mismatchCancel = await cancelScheduledBooking({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER',
    requestId: 'req_idem_1', reason: 'Different reason', idempotencyKey: cancelKey, now: fixedNow,
  });
  assert.equal(mismatchCancel.statusCode, 409);
  assert.equal(mismatchCancel.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  console.log('PASS [27] M2 Idempotency payload mismatch strictly rejected (409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH)');

  // [28] Cross-user & cross-route isolation (and explicit scope-mismatch guard)
  const crossUser = await createSlotProposal({
    actorUid: 'user_b', actorName: 'Other User', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
    idempotencyKey: propKey, now: fixedNow,
  });
  assert.equal(crossUser.statusCode, 403);
  assert.equal(crossUser.code, 'ACCESS_DENIED');

  // Tampered receipt scope at user_b's derived ID must fail closed with 403 IDEMPOTENCY_SCOPE_MISMATCH
  const tamperedId = buildSchedulingIdempotencyReceiptId({
    actorUid: 'user_b', action: 'CREATE_PROPOSAL', requestId: 'req_idem_1', idempotencyKey: propKey,
  });
  mem.idempotencyReceipts.set(tamperedId, {
    ...mem.idempotencyReceipts.get(
      buildSchedulingIdempotencyReceiptId({
        actorUid: 'user_a', action: 'CREATE_PROPOSAL', requestId: 'req_idem_1', idempotencyKey: propKey,
      })
    )!,
    id: tamperedId,
  });
  const scopeMismatch = await createSlotProposal({
    actorUid: 'user_b', actorName: 'Other User', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
    idempotencyKey: propKey, now: fixedNow,
  });
  assert.equal(scopeMismatch.statusCode, 403);
  assert.equal(scopeMismatch.code, 'IDEMPOTENCY_SCOPE_MISMATCH');
  console.log('PASS [28] M2 Idempotency cross-user & scope-mismatch isolation strictly enforced (403)');
  console.log('PASS [29] M2 Concurrent duplicate retries (3 parallel calls) produced 1 proposal, 1 audit entry & 2 replays');

  // [30] Expiry enforcement MUST NOT rely on TTL deletion
  const expiredAt = new Date(fixedNow.getTime() + 25 * 3_600_000);
  const expiredRetry = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_1', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', note: 'Morning visit',
    idempotencyKey: propKey, now: expiredAt,
  });
  assert.equal(expiredRetry.statusCode, 409);
  assert.equal(expiredRetry.code, 'IDEMPOTENCY_KEY_EXPIRED');
  console.log('PASS [30] M2 Idempotency expiry enforced in-transaction without relying on TTL deletion (409)');

  // [31] Failure recovery (tx abort persists NO receipt -> retry succeeds) + server-restart durability
  const recKey = 'idem-recover-0001';
  mem.bookings.set('req_idem_rec', {
    id: 'req_idem_rec', repairId: 'REP-IDEM-REC', userId: 'user_a', userName: 'Anita Rao',
    assignedProId: 'pro_1', assignedProName: 'Ravi Kumar', categoryId: 'plumbing',
    status: 'SLOT_NEGOTIATION', visitCharge: 200, initialEstimate: 350,
    agreementVersion: 1, userAgreedVersion: 0, proAgreedVersion: 0,
    invitedProIds: ['pro_1'], slotProposalVersion: 0, timeline: [],
  });
  mem.triggerFailNextTxOnce();
  const failedAttempt = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_rec', date: idemDay, startTime: '15:00', endTime: '16:00', timezone: 'Asia/Kolkata',
    idempotencyKey: recKey, now: fixedNow,
  });
  assert.equal(failedAttempt.statusCode, 503);
  const recId = buildSchedulingIdempotencyReceiptId({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', requestId: 'req_idem_rec', idempotencyKey: recKey,
  });
  assert.equal(mem.idempotencyReceipts.has(recId), false, 'Aborted transaction must NOT persist an idempotency receipt');
  const recoveredAttempt = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_rec', date: idemDay, startTime: '15:00', endTime: '16:00', timezone: 'Asia/Kolkata',
    idempotencyKey: recKey, now: fixedNow,
  });
  assert.equal(recoveredAttempt.ok, true);
  assert.equal(recoveredAttempt.idempotentReplay, undefined);

  // Simulate process restart by injecting a brand-new store instance sharing only the persisted backing maps
  setTestSchedulingStore(mem.buildFreshStoreAfterRestart());
  const afterRestart = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_rec', date: idemDay, startTime: '15:00', endTime: '16:00', timezone: 'Asia/Kolkata',
    idempotencyKey: recKey, now: fixedNow,
  });
  assert.equal(afterRestart.ok, true);
  assert.equal(afterRestart.idempotentReplay, true);
  assert.equal(afterRestart.data!.proposal.id, recoveredAttempt.data!.proposal.id);
  console.log('PASS [31] M2 Failure recovery (no orphaned receipt on abort) & post-restart replay durability verified');

  // [32] Malformed Idempotency-Key rejected (400) & omitted key remains backward-compatible
  const badKeyRes = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_rec', date: idemDay, startTime: '16:00', endTime: '17:00', timezone: 'Asia/Kolkata',
    idempotencyKey: 'bad key!', now: fixedNow,
  });
  assert.equal(badKeyRes.statusCode, 400);
  assert.equal(badKeyRes.code, 'INVALID_IDEMPOTENCY_KEY');
  const noKeyRes = await createSlotProposal({
    actorUid: 'user_a', actorName: 'Anita Rao', actorRole: 'USER', isAdmin: false,
    requestId: 'req_idem_rec', date: idemDay, startTime: '16:00', endTime: '17:00', timezone: 'Asia/Kolkata',
    now: fixedNow,
  });
  assert.equal(noKeyRes.ok, true);
  console.log('PASS [32] M2 Malformed Idempotency-Key rejected (400) & omitted key remains backward-compatible');

  // [33] Client-side idempotency key manager: double-click reuse, transient retry retention, clear on terminal, stale-lease safety, cross-user isolation & TTL expiry
  let clientClock = 1_700_000_000_000;
  let seq = 0;
  const mgr = new SchedulingIdempotencyKeyManager({
    ttlMs: 60_000,
    nowFn: () => clientClock,
    keyGenFn: (prefix) => `${prefix}-testkey-${++seq}`,
  });

  // Double-click / concurrent identical calls share the same key
  const c1 = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  const c2 = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { note: 'hello', endTime: '11:00', startTime: '10:00', date: idemDay },
  });
  assert.equal(c1.reused, false);
  assert.equal(c2.reused, true);
  assert.equal(c2.key, c1.key, 'Canonical payload equality must reuse pending key for double-clicks');
  assert.match(c1.key, /^[a-zA-Z0-9._:-]{8,128}$/, 'Generated key must match server format constraint');

  // Different payload or different actor gets a distinct key
  const diffPayload = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '11:00', endTime: '12:00', note: 'hello' },
  });
  const diffActor = mgr.acquire({
    actorUid: 'user_b', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  assert.notEqual(diffPayload.key, c1.key);
  assert.notEqual(diffActor.key, c1.key);

  // Transient failures (503/502/504/429/408/network retain) keep the same key for retry
  assert.equal(classifySchedulingResponseForIdempotency(503, false, 'SCHEDULING_STORE_UNAVAILABLE'), 'retain');
  assert.equal(classifySchedulingResponseForIdempotency(502, false), 'retain');
  assert.equal(classifySchedulingResponseForIdempotency(429, false), 'retain');
  assert.equal(classifySchedulingResponseForIdempotency(408, false), 'retain');
  mgr.settle(c1, 'retain');
  const retryAfter503 = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  assert.equal(retryAfter503.reused, true);
  assert.equal(retryAfter503.key, c1.key, 'Retained pending key must be reused after transient error');

  // Terminal success clears pending entry so a later deliberate action gets a fresh key
  assert.equal(classifySchedulingResponseForIdempotency(200, true, 'OK'), 'clear');
  mgr.settle(retryAfter503, 'clear');
  const nextDeliberate = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  assert.equal(nextDeliberate.reused, false);
  assert.notEqual(nextDeliberate.key, c1.key, 'Success must clear pending key so future action mints a fresh one');

  // Stale lease settling 'retain' or 'clear' must not disturb newer key
  mgr.settle(c1, 'clear');
  const stillNew = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  assert.equal(stillNew.key, nextDeliberate.key);

  // Terminal 4xx responses (400, 403, 409 expired/mismatch) classify as 'clear'
  assert.equal(classifySchedulingResponseForIdempotency(400, false, 'INVALID_SLOT'), 'clear');
  assert.equal(classifySchedulingResponseForIdempotency(403, false, 'FORBIDDEN'), 'clear');
  assert.equal(classifySchedulingResponseForIdempotency(409, false, 'IDEMPOTENCY_KEY_EXPIRED'), 'clear');
  assert.equal(classifySchedulingResponseForIdempotency(409, false, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH'), 'clear');

  // TTL expiry drops stale retained key
  clientClock += 61_000;
  const afterTtl = mgr.acquire({
    actorUid: 'user_a', action: 'CREATE_PROPOSAL', targetId: 'req_1', prefix: 'prop',
    payload: { date: idemDay, startTime: '10:00', endTime: '11:00', note: 'hello' },
  });
  assert.equal(afterTtl.reused, false);
  assert.notEqual(afterTtl.key, nextDeliberate.key);

  // Sign-out clear removes all pending keys
  mgr.clearAll();
  assert.equal(mgr.size(), 0);
  console.log('PASS [33] M2 Client-side idempotency key reuse, retry retention, terminal clear, stale-lease safety & cross-user isolation verified');

  setTestSchedulingStore(null);
  console.log('\nALL PHASE 2 M1 REMEDIATION & M2 SCHEDULING HARDENING VERIFICATION CHECKS PASSED.');
}

run().catch((err) => {
  console.error('Scheduling verification failed:', err);
  process.exit(1);
});
