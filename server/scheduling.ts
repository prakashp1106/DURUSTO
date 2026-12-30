/**
 * DURUSTO Phase 2 Milestone 1 — Server-Authoritative Appointment Scheduling & Double-Booking Engine.
 *
 * Security & Concurrency Guarantees:
 * - Targets the named Firestore database via `getAdminFirestore()` (never `(default)`).
 * - Fails closed (`503 SCHEDULING_STORE_UNAVAILABLE`) when Admin IAM / credentials are unavailable.
 * - Uses atomic Firestore transactions for:
 *   1. First-eligible-provider provisional acceptance (prevents simultaneous acceptance races)
 *   2. Versioned slot proposal creation (prevents replay/stale mix-ups, invalidates prior confirmations)
 *   3. Slot proposal acceptance/rejection (prevents self-accept, stale version replay, double-booking)
 *   4. Final booking confirmation (requires matching mutual slotVersion + matching mutual agreementVersion,
 *      re-validates live provider availability & zero overlapping locks, writes server-only lock doc)
 * - Private customer address is NEVER returned by scheduling endpoints.
 * - Zero paid services, zero Redis requirement, zero billing upgrades.
 */
import crypto from 'node:crypto';
import { getAdminFirestore } from './authority';
import { logSecurityEvent } from './security';
import {
  buildInvalidatedConsentPatch,
  type AddressShareAuthorizationRecord,
} from './addressPrivacy';
import { canTransition } from '../src/lib/bookingStateMachine';
import {
  addDaysToDateString,
  buildDefaultAvailabilitySchedule,
  buildSlotLockKey,
  canAcceptSlotProposal,
  checkSlotAgainstAvailability,
  DEFAULT_APP_TIMEZONE,
  formatSlotSummary,
  isSchedulingEligibleStatus,
  isValidCalendarDate,
  isValidTimeZone,
  SLOT_MAX_END_HOUR,
  SLOT_MIN_START_HOUR,
  validateBlockedPeriod,
  validateOneHourSlot,
  WEEKDAYS_SHORT,
} from '../src/lib/scheduling';
import type {
  BlockedTimePeriod,
  BookingStatus,
  ProviderAvailabilitySchedule,
  SlotProposalRecord,
  TimeSlotWindow,
  WeekdayShort,
} from '../src/types';

export interface ProviderSlotLock {
  id: string;
  proId: string;
  requestId: string;
  repairId: string;
  date: string;
  startUtc: string;
  endUtc: string;
  timezone: string;
  status: 'LOCKED' | 'RELEASED';
  createdAt: string;
  updatedAt: string;
}

export interface SchedulingBookingDoc {
  id: string;
  repairId: string;
  userId: string;
  userName: string;
  assignedProId: string | null;
  assignedProName: string | null;
  categoryId: string;
  status: BookingStatus;
  visitCharge: number;
  initialEstimate: number;
  agreementVersion: number;
  userAgreedVersion: number;
  proAgreedVersion: number;
  invitedProIds: string[];
  requestedSlot?: TimeSlotWindow;
  scheduledSlot?: {
    date: string;
    startTime: string;
    endTime: string;
    timezone: string;
    startUtc: string;
    endUtc: string;
    version: number;
    proposalId: string;
    status: 'PENDING' | 'MUTUAL_ACCEPTED' | 'CONFIRMED';
    userConfirmedVersion: number;
    proConfirmedVersion: number;
    confirmedAt?: string;
  };
  slotProposalVersion: number;
  timeline: Array<{ at: string; actor: string; label: string; status: BookingStatus }>;
  isDemo?: boolean;
}

export interface SchedulingProDoc {
  uid: string;
  displayName: string;
  isEligible: boolean;
  verificationStatus: string;
  availability: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  workingDays: string[];
  workingHours: string;
  visitCharge: number;
  expectedArrivalMin: number;
}

export interface SchedulingInvitationDoc {
  proId: string;
  requestId: string;
  userId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CLOSED_OTHER_ACCEPTED' | 'CANCELLED';
}

export interface SchedulingAuditEvent {
  id: string;
  actorId: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  action:
    | 'PROVIDER_AVAILABILITY_UPDATED'
    | 'PROVISIONAL_ACCEPTANCE_ATOMIC'
    | 'CONCURRENT_ACCEPTANCE_BLOCKED'
    | 'SLOT_PROPOSAL_CREATED'
    | 'SLOT_PROPOSAL_ACCEPTED'
    | 'SLOT_PROPOSAL_REJECTED'
    | 'BOOKING_SLOT_CONFIRMED'
    | 'BOOKING_CONFIRMATION_INVALIDATED'
    | 'DOUBLE_BOOKING_BLOCKED'
    | 'BOOKING_CANCELLED'
    | 'SLOT_LOCK_RELEASED';
  targetType: 'BOOKING' | 'AVAILABILITY' | 'SLOT_PROPOSAL';
  targetId: string;
  summary: string;
  createdAt: string;
}

export type SchedulingMutationAction =
  | 'UPDATE_AVAILABILITY'
  | 'ACCEPT_REQUEST'
  | 'CREATE_PROPOSAL'
  | 'RESPOND_PROPOSAL'
  | 'CONFIRM_BOOKING'
  | 'CANCEL_BOOKING';

export const SCHEDULING_IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._-]{8,64}$/;
export const SCHEDULING_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface SchedulingIdempotencyReceipt {
  id: string;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  action: SchedulingMutationAction;
  requestId: string;
  proposalId: string | null;
  keyHash: string;
  payloadHash: string;
  statusCode: SchedulingResult['statusCode'];
  responseCode: string;
  responseOk: boolean;
  responseMessage: string | null;
  responseData: Record<string, unknown> | null;
  createdAt: string;
  expiresAt: string;
}

interface IdempotencySpec {
  id: string;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  action: SchedulingMutationAction;
  requestId: string;
  proposalId: string | null;
  keyHash: string;
  payloadHash: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = canonicalizeValue(v);
      }
    }
    return out;
  }
  return value;
}

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function buildSchedulingIdempotencyReceiptId(params: {
  actorUid: string;
  action: SchedulingMutationAction;
  requestId: string;
  proposalId?: string | null;
  idempotencyKey: string;
}): string {
  const scope = `${params.actorUid}|${params.action}|${params.requestId}|${params.proposalId || ''}|${params.idempotencyKey}`;
  return `schidem_${sha256Hex(scope).slice(0, 48)}`;
}

function prepareIdempotencySpec(params: {
  idempotencyKey?: string;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  action: SchedulingMutationAction;
  requestId: string;
  proposalId?: string | null;
  payload: unknown;
}): { ok: true; spec: IdempotencySpec | null } | { ok: false; result: SchedulingResult<never> } {
  if (params.idempotencyKey === undefined) {
    return { ok: true, spec: null };
  }
  const trimmed = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';
  if (!SCHEDULING_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    return {
      ok: false,
      result: {
        ok: false,
        statusCode: 400,
        code: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key must be 8-64 characters using letters, digits, dot, underscore, or hyphen.',
      },
    };
  }
  const proposalId = params.proposalId ?? null;
  return {
    ok: true,
    spec: {
      id: buildSchedulingIdempotencyReceiptId({
        actorUid: params.actorUid,
        action: params.action,
        requestId: params.requestId,
        proposalId,
        idempotencyKey: trimmed,
      }),
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: params.action,
      requestId: params.requestId,
      proposalId,
      keyHash: sha256Hex(trimmed),
      payloadHash: sha256Hex(JSON.stringify(canonicalizeValue(params.payload))),
    },
  };
}

function evaluateExistingReceipt<T>(
  receipt: SchedulingIdempotencyReceipt,
  spec: IdempotencySpec,
  now: Date
): SchedulingResult<T> {
  if (
    receipt.actorUid !== spec.actorUid ||
    receipt.action !== spec.action ||
    receipt.requestId !== spec.requestId ||
    (receipt.proposalId ?? null) !== spec.proposalId ||
    receipt.keyHash !== spec.keyHash
  ) {
    return {
      ok: false,
      statusCode: 403,
      code: 'IDEMPOTENCY_SCOPE_MISMATCH',
      message: 'Idempotency key cannot be reused across different users, routes, or booking requests.',
    };
  }
  const expiresMs = Date.parse(receipt.expiresAt);
  if (!Number.isFinite(expiresMs) || now.getTime() >= expiresMs) {
    return {
      ok: false,
      statusCode: 409,
      code: 'IDEMPOTENCY_KEY_EXPIRED',
      message: 'This idempotency key has expired. Refresh booking state and retry with a new key.',
    };
  }
  if (receipt.payloadHash !== spec.payloadHash) {
    return {
      ok: false,
      statusCode: 409,
      code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
      message: 'This idempotency key was already used with a different request payload.',
    };
  }
  return {
    ok: receipt.responseOk,
    statusCode: receipt.statusCode,
    code: receipt.responseCode,
    ...(receipt.responseMessage ? { message: receipt.responseMessage } : {}),
    ...(receipt.responseData ? { data: structuredClone(receipt.responseData) as T } : {}),
    idempotentReplay: true,
  };
}

async function persistReceiptIfOk<T>(
  tx: SchedulingTxContext,
  spec: IdempotencySpec | null,
  result: SchedulingResult<T>,
  now: Date
): Promise<SchedulingResult<T>> {
  if (spec && result.ok) {
    const receipt: SchedulingIdempotencyReceipt = {
      id: spec.id,
      actorUid: spec.actorUid,
      actorRole: spec.actorRole,
      action: spec.action,
      requestId: spec.requestId,
      proposalId: spec.proposalId,
      keyHash: spec.keyHash,
      payloadHash: spec.payloadHash,
      statusCode: result.statusCode,
      responseCode: result.code,
      responseOk: result.ok,
      responseMessage: result.message ?? null,
      responseData: result.data !== undefined ? stripUndefined(result.data as Record<string, unknown>) : null,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SCHEDULING_IDEMPOTENCY_TTL_MS).toISOString(),
    };
    await tx.saveIdempotencyReceipt(receipt);
  }
  return result;
}

export interface SchedulingTxContext {
  getProfessional(proId: string): Promise<SchedulingProDoc | null>;
  getAvailability(proId: string): Promise<ProviderAvailabilitySchedule | null>;
  saveAvailability(schedule: ProviderAvailabilitySchedule): Promise<void>;
  getBooking(requestIdOrRepairId: string): Promise<SchedulingBookingDoc | null>;
  updateBooking(requestId: string, patch: Partial<SchedulingBookingDoc>): Promise<void>;
  getInvitation(requestId: string, proId: string): Promise<SchedulingInvitationDoc | null>;
  listInvitations(requestId: string): Promise<SchedulingInvitationDoc[]>;
  updateInvitation(requestId: string, proId: string, patch: Partial<SchedulingInvitationDoc>): Promise<void>;
  listProposals(requestId: string): Promise<SlotProposalRecord[]>;
  getProposal(requestId: string, proposalId: string): Promise<SlotProposalRecord | null>;
  saveProposal(proposal: SlotProposalRecord): Promise<void>;
  listProviderLocks(proId: string, dateHint?: string): Promise<ProviderSlotLock[]>;
  saveProviderLock(lock: ProviderSlotLock): Promise<void>;
  listBookingLocks(requestId: string, proId: string): Promise<ProviderSlotLock[]>;
  releaseLocksByIds(lockIds: string[]): Promise<void>;
  agreementExists(requestId: string, version: number): Promise<boolean>;
  createAgreement(
    requestId: string,
    agreement: {
      version: number;
      proposedBy: string;
      proposedByRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
      visitCharge: number;
      inspectionTerms: string;
      initialEstimate: number;
      expectedArrival: string;
      userConfirmed: boolean;
      proConfirmed: boolean;
      createdAt: string;
      updatedAt: string;
    }
  ): Promise<void>;
  appendStructuredChatMessage(
    requestId: string,
    msg: {
      id: string;
      senderId: string;
      senderName: string;
      senderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'SYSTEM';
      body: string;
      messageType: 'TEXT' | 'SLOT_PROPOSAL';
      slotProposal?: {
        proposalId: string;
        requestId: string;
        date: string;
        startTime: string;
        endTime: string;
        timezone: string;
        startUtc: string;
        endUtc: string;
        proposedBy: string;
        proposedByName: string;
        proposedByRole: 'USER' | 'SERVICE_PROFESSIONAL';
        version: number;
        status: SlotProposalRecord['status'];
        note?: string;
      };
      createdAt: string;
    }
  ): Promise<void>;
  appendAuditEvent(event: SchedulingAuditEvent): Promise<void>;
  getIdempotencyReceipt(receiptId: string): Promise<SchedulingIdempotencyReceipt | null>;
  saveIdempotencyReceipt(receipt: SchedulingIdempotencyReceipt): Promise<void>;
  getAddressShareAuth?(requestId: string): Promise<AddressShareAuthorizationRecord | null>;
  saveAddressShareAuth?(record: AddressShareAuthorizationRecord): Promise<void>;
}

export interface SchedulingStore {
  readonly mode: 'FIRESTORE_ADMIN' | 'INJECTED_MOCK';
  runAtomic<T>(fn: (tx: SchedulingTxContext) => Promise<T>): Promise<T>;
}

export class SchedulingStoreUnavailableError extends Error {
  constructor(reason = 'SCHEDULING_STORE_UNAVAILABLE') {
    super(`SCHEDULING_STORE_UNAVAILABLE:${reason}`);
    this.name = 'SchedulingStoreUnavailableError';
  }
}

let testSchedulingStore: SchedulingStore | null = null;

export function setTestSchedulingStore(store: SchedulingStore | null): void {
  if (store !== null && process.env.NODE_ENV === 'production') {
    throw new Error('TEST_SCHEDULING_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  testSchedulingStore = store;
}

function newAuditId(): string {
  return `aud_sch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function toIso(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function mapProData(uid: string, d: Record<string, unknown>): SchedulingProDoc {
  return {
    uid: String(d.uid || uid),
    displayName: String(d.displayName || 'Professional'),
    isEligible: d.isEligible === true,
    verificationStatus: String(d.verificationStatus || ''),
    availability:
      d.availability === 'AVAILABLE' || d.availability === 'BUSY' || d.availability === 'OFFLINE'
        ? d.availability
        : 'OFFLINE',
    workingDays: Array.isArray(d.workingDays)
      ? d.workingDays.filter((x): x is string => typeof x === 'string')
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: String(d.workingHours || '09:00 – 19:00'),
    visitCharge: Number(d.visitCharge || 150),
    expectedArrivalMin: Number(d.expectedArrivalMin || 40),
  };
}

function mapBookingData(id: string, d: Record<string, unknown>): SchedulingBookingDoc {
  return {
    id,
    repairId: String(d.repairId || id),
    userId: String(d.userId || ''),
    userName: String(d.userName || 'Customer'),
    assignedProId: typeof d.assignedProId === 'string' && d.assignedProId ? d.assignedProId : null,
    assignedProName: typeof d.assignedProName === 'string' && d.assignedProName ? d.assignedProName : null,
    categoryId: String(d.categoryId || 'plumbing'),
    status: (d.status as BookingStatus) || 'DRAFT',
    visitCharge: Number(d.visitCharge || 0),
    initialEstimate: Number(d.initialEstimate || 0),
    agreementVersion: Number(d.agreementVersion || 0),
    userAgreedVersion: Number(d.userAgreedVersion || 0),
    proAgreedVersion: Number(d.proAgreedVersion || 0),
    invitedProIds: Array.isArray(d.invitedProIds)
      ? d.invitedProIds.filter((x): x is string => typeof x === 'string')
      : [],
    requestedSlot: d.requestedSlot as TimeSlotWindow | undefined,
    scheduledSlot: d.scheduledSlot as SchedulingBookingDoc['scheduledSlot'],
    slotProposalVersion: Number(d.slotProposalVersion || 0),
    timeline: Array.isArray(d.timeline) ? (d.timeline as SchedulingBookingDoc['timeline']) : [],
    isDemo: d.isDemo === true,
  };
}

export function createFirestoreSchedulingStore(
  getDb: () => ReturnType<typeof getAdminFirestore> = getAdminFirestore
): SchedulingStore {
  return {
    mode: 'FIRESTORE_ADMIN',
    async runAtomic<T>(fn: (tx: SchedulingTxContext) => Promise<T>): Promise<T> {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getDb();
      } catch (err) {
        throw new SchedulingStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }

      try {
        return await db.runTransaction(async (fTx) => {
          const ctx: SchedulingTxContext = {
            async getProfessional(proId: string) {
              const snap = await fTx.get(db.collection('professionals').doc(proId));
              if (!snap.exists) return null;
              return mapProData(snap.id, snap.data() || {});
            },
            async getAvailability(proId: string) {
              const snap = await fTx.get(db.collection('providerAvailability').doc(proId));
              if (!snap.exists) return null;
              const d = snap.data() || {};
              return {
                proId: String(d.proId || proId),
                timezone: String(d.timezone || DEFAULT_APP_TIMEZONE),
                workingDays: Array.isArray(d.workingDays)
                  ? d.workingDays.filter((x): x is WeekdayShort => WEEKDAYS_SHORT.includes(x as WeekdayShort))
                  : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
                startHour: Number(d.startHour ?? 9),
                endHour: Number(d.endHour ?? 19),
                blockedDates: Array.isArray(d.blockedDates)
                  ? d.blockedDates.filter((x): x is string => typeof x === 'string')
                  : [],
                blockedPeriods: Array.isArray(d.blockedPeriods)
                  ? (d.blockedPeriods as BlockedTimePeriod[])
                  : [],
                updatedAt: toIso(d.updatedAt),
              };
            },
            async saveAvailability(schedule: ProviderAvailabilitySchedule) {
              fTx.set(db.collection('providerAvailability').doc(schedule.proId), {
                ...schedule,
                updatedAt: new Date(),
              });
            },
            async getBooking(requestIdOrRepairId: string) {
              const directRef = db.collection('serviceRequests').doc(requestIdOrRepairId);
              const direct = await fTx.get(directRef);
              if (direct.exists) return mapBookingData(direct.id, direct.data() || {});
              const q = db.collection('serviceRequests').where('repairId', '==', requestIdOrRepairId).limit(1);
              const snap = await fTx.get(q);
              if (snap.empty) return null;
              return mapBookingData(snap.docs[0].id, snap.docs[0].data() || {});
            },
            async updateBooking(requestId: string, patch: Partial<SchedulingBookingDoc>) {
              fTx.update(db.collection('serviceRequests').doc(requestId), {
                ...patch,
                updatedAt: new Date(),
              });
            },
            async getInvitation(requestId: string, proId: string) {
              const snap = await fTx.get(
                db.collection('serviceRequests').doc(requestId).collection('invitations').doc(proId)
              );
              if (!snap.exists) return null;
              const d = snap.data() || {};
              return {
                proId: String(d.proId || proId),
                requestId: String(d.requestId || requestId),
                userId: String(d.userId || ''),
                status: (d.status as SchedulingInvitationDoc['status']) || 'PENDING',
              };
            },
            async listInvitations(requestId: string) {
              const snap = await fTx.get(
                db.collection('serviceRequests').doc(requestId).collection('invitations').limit(20)
              );
              return snap.docs.map((doc) => {
                const d = doc.data() || {};
                return {
                  proId: String(d.proId || doc.id),
                  requestId: String(d.requestId || requestId),
                  userId: String(d.userId || ''),
                  status: (d.status as SchedulingInvitationDoc['status']) || 'PENDING',
                };
              });
            },
            async updateInvitation(requestId: string, proId: string, patch: Partial<SchedulingInvitationDoc>) {
              fTx.update(
                db.collection('serviceRequests').doc(requestId).collection('invitations').doc(proId),
                { ...patch, respondedAt: new Date().toISOString(), updatedAt: new Date() }
              );
            },
            async listProposals(requestId: string) {
              const snap = await fTx.get(
                db.collection('serviceRequests').doc(requestId).collection('slotProposals').limit(50)
              );
              return snap.docs
                .map((doc) => {
                  const d = doc.data() || {};
                  return {
                    ...(d as unknown as SlotProposalRecord),
                    id: doc.id,
                    requestId,
                    createdAt: toIso(d.createdAt),
                    updatedAt: toIso(d.updatedAt),
                  };
                })
                .sort((a, b) => b.version - a.version);
            },
            async getProposal(requestId: string, proposalId: string) {
              const snap = await fTx.get(
                db.collection('serviceRequests').doc(requestId).collection('slotProposals').doc(proposalId)
              );
              if (!snap.exists) return null;
              const d = snap.data() || {};
              return {
                ...(d as unknown as SlotProposalRecord),
                id: snap.id,
                requestId,
                createdAt: toIso(d.createdAt),
                updatedAt: toIso(d.updatedAt),
              };
            },
            async saveProposal(proposal: SlotProposalRecord) {
              fTx.set(
                db.collection('serviceRequests').doc(proposal.requestId).collection('slotProposals').doc(proposal.id),
                { ...proposal, updatedAt: new Date() }
              );
            },
            async listProviderLocks(proId: string, dateHint?: string) {
              const PAGE_SIZE = 200;
              const MAX_PAGES = 25; // Safe upper bound: 5,000 active locks per query window
              const locks: ProviderSlotLock[] = [];
              const dateWindow =
                dateHint && isValidCalendarDate(dateHint)
                  ? [
                      addDaysToDateString(dateHint, -1),
                      dateHint,
                      addDaysToDateString(dateHint, 1),
                    ]
                  : null;

              let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
              for (let page = 0; page < MAX_PAGES; page += 1) {
                let q: FirebaseFirestore.Query = db
                  .collection('providerSlotLocks')
                  .where('proId', '==', proId)
                  .where('status', '==', 'LOCKED');
                if (dateWindow) {
                  q = q.where('date', 'in', dateWindow);
                }
                q = q.limit(PAGE_SIZE);
                if (lastDoc) {
                  q = q.startAfter(lastDoc);
                }
                const snap = await fTx.get(q);
                if (snap.empty) break;
                for (const doc of snap.docs) {
                  const d = doc.data() || {};
                  locks.push({
                    id: doc.id,
                    proId: String(d.proId || proId),
                    requestId: String(d.requestId || ''),
                    repairId: String(d.repairId || ''),
                    date: String(d.date || ''),
                    startUtc: String(d.startUtc || ''),
                    endUtc: String(d.endUtc || ''),
                    timezone: String(d.timezone || DEFAULT_APP_TIMEZONE),
                    status: (d.status as ProviderSlotLock['status']) || 'LOCKED',
                    createdAt: toIso(d.createdAt),
                    updatedAt: toIso(d.updatedAt),
                  });
                }
                if (snap.docs.length < PAGE_SIZE) break;
                lastDoc = snap.docs[snap.docs.length - 1];
              }
              return locks;
            },
            async saveProviderLock(lock: ProviderSlotLock) {
              fTx.set(db.collection('providerSlotLocks').doc(lock.id), {
                ...lock,
                updatedAt: new Date(),
              });
            },
            async listBookingLocks(requestId: string, proId: string): Promise<ProviderSlotLock[]> {
              const PAGE_SIZE = 20;
              const MAX_PAGES = 10;
              const matched: ProviderSlotLock[] = [];
              let lastDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
              for (let page = 0; page < MAX_PAGES; page += 1) {
                let q: FirebaseFirestore.Query = db
                  .collection('providerSlotLocks')
                  .where('proId', '==', proId)
                  .where('requestId', '==', requestId)
                  .where('status', '==', 'LOCKED')
                  .limit(PAGE_SIZE);
                if (lastDoc) {
                  q = q.startAfter(lastDoc);
                }
                const snap = await fTx.get(q);
                if (snap.empty) break;
                for (const doc of snap.docs) {
                  const d = doc.data() || {};
                  // Strict ownership guard: only include active locks owned by this exact booking & provider.
                  if (d.requestId === requestId && d.proId === proId && d.status === 'LOCKED') {
                    matched.push({
                      id: doc.id,
                      proId: String(d.proId),
                      requestId: String(d.requestId),
                      repairId: String(d.repairId || ''),
                      date: String(d.date || ''),
                      startUtc: String(d.startUtc || ''),
                      endUtc: String(d.endUtc || ''),
                      timezone: String(d.timezone || DEFAULT_APP_TIMEZONE),
                      status: 'LOCKED',
                      createdAt: toIso(d.createdAt),
                      updatedAt: toIso(d.updatedAt),
                    });
                  }
                }
                if (snap.docs.length < PAGE_SIZE) break;
                lastDoc = snap.docs[snap.docs.length - 1];
              }
              return matched;
            },
            async releaseLocksByIds(lockIds: string[]): Promise<void> {
              for (const lockId of lockIds) {
                fTx.update(db.collection('providerSlotLocks').doc(lockId), {
                  status: 'RELEASED',
                  updatedAt: new Date(),
                });
              }
            },
            async agreementExists(requestId: string, version: number): Promise<boolean> {
              const snap = await fTx.get(
                db
                  .collection('serviceRequests')
                  .doc(requestId)
                  .collection('agreements')
                  .doc(`v${version}`)
              );
              return snap.exists;
            },
            async createAgreement(requestId, agreement): Promise<void> {
              const ref = db
                .collection('serviceRequests')
                .doc(requestId)
                .collection('agreements')
                .doc(`v${agreement.version}`);
              fTx.set(ref, {
                ...agreement,
                createdAt: new Date(),
                updatedAt: new Date(),
              });
            },
            async appendStructuredChatMessage(requestId, msg) {
              fTx.set(db.collection('serviceRequests').doc(requestId).collection('messages').doc(msg.id), {
                ...msg,
                createdAt: new Date(),
              });
            },
            async appendAuditEvent(event: SchedulingAuditEvent) {
              fTx.set(db.collection('auditLogs').doc(event.id), {
                ...event,
                createdAt: new Date(),
              });
              logSecurityEvent({
                level: event.action.includes('BLOCKED') ? 'WARN' : 'INFO',
                code: event.action,
                meta: {
                  targetType: event.targetType,
                  targetId: event.targetId,
                  actorId: event.actorId,
                  actorRole: event.actorRole,
                },
              });
            },
            async getIdempotencyReceipt(receiptId: string): Promise<SchedulingIdempotencyReceipt | null> {
              const snap = await fTx.get(db.collection('schedulingIdempotency').doc(receiptId));
              if (!snap.exists) return null;
              const d = snap.data() || {};
              return {
                id: snap.id,
                actorUid: String(d.actorUid || ''),
                actorRole: (d.actorRole as SchedulingIdempotencyReceipt['actorRole']) || 'USER',
                action: d.action as SchedulingMutationAction,
                requestId: String(d.requestId || ''),
                proposalId: typeof d.proposalId === 'string' && d.proposalId ? d.proposalId : null,
                keyHash: String(d.keyHash || ''),
                payloadHash: String(d.payloadHash || ''),
                statusCode: Number(d.statusCode || 200) as SchedulingResult['statusCode'],
                responseCode: String(d.responseCode || 'OK'),
                responseOk: d.responseOk === true,
                responseMessage: typeof d.responseMessage === 'string' ? d.responseMessage : null,
                responseData:
                  d.responseData && typeof d.responseData === 'object'
                    ? (d.responseData as Record<string, unknown>)
                    : null,
                createdAt: toIso(d.createdAt),
                expiresAt: toIso(d.expiresAt),
              };
            },
            async saveIdempotencyReceipt(receipt: SchedulingIdempotencyReceipt): Promise<void> {
              fTx.set(db.collection('schedulingIdempotency').doc(receipt.id), receipt);
            },
            async getAddressShareAuth(requestId: string): Promise<AddressShareAuthorizationRecord | null> {
              const snap = await fTx.get(db.collection('addressShareAuthorizations').doc(requestId));
              if (!snap.exists) return null;
              return snap.data() as AddressShareAuthorizationRecord;
            },
            async saveAddressShareAuth(record: AddressShareAuthorizationRecord): Promise<void> {
              fTx.set(db.collection('addressShareAuthorizations').doc(record.requestId), record, {
                merge: false,
              });
            },
          };
          return fn(ctx);
        });
      } catch (err) {
        if (err instanceof SchedulingStoreUnavailableError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        throw new SchedulingStoreUnavailableError(
          msg.includes('PERMISSION_DENIED') || msg.includes('default credentials')
            ? 'IAM_OR_CREDENTIALS_UNAVAILABLE'
            : 'TRANSACTION_FAILED'
        );
      }
    },
  };
}

export function getActiveSchedulingStore(): SchedulingStore {
  return testSchedulingStore || createFirestoreSchedulingStore();
}

export interface SchedulingResult<T = Record<string, unknown>> {
  ok: boolean;
  statusCode: 200 | 201 | 400 | 403 | 404 | 409 | 503;
  code: string;
  message?: string;
  data?: T;
  idempotentReplay?: boolean;
}

const RESTRICTED_PRO_STATUSES = new Set([
  'Temporarily Suspended',
  'Deactivated',
  'Verification Rejected',
]);

function isTerminalStatus(status: BookingStatus): boolean {
  return status === 'CLOSED' || status === 'CANCELLED';
}

function isBookingParticipant(booking: SchedulingBookingDoc, uid: string, isAdmin: boolean): boolean {
  return isAdmin || booking.userId === uid || (Boolean(booking.assignedProId) && booking.assignedProId === uid);
}

export async function getPublicProviderAvailability(
  proId: string,
  date?: string
): Promise<SchedulingResult<{ schedule: ProviderAvailabilitySchedule; bookedSlots: Array<{ date: string; startUtc: string; endUtc: string; timezone: string }> }>> {
  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      const pro = await tx.getProfessional(proId);
      if (!pro) {
        return { ok: false, statusCode: 404, code: 'PRO_NOT_FOUND', message: 'Professional not found.' };
      }
      const existing = await tx.getAvailability(proId);
      const schedule =
        existing ||
        buildDefaultAvailabilitySchedule({
          proId,
          workingDays: pro.workingDays,
          workingHours: pro.workingHours,
        });
      const locks = await tx.listProviderLocks(proId, date);
      // Privacy rule: expose ONLY anonymized busy time windows — never customer UIDs, request IDs, or addresses
      const bookedSlots = locks
        .filter((l) => l.status === 'LOCKED' && (!date || l.date === date))
        .map((l) => ({ date: l.date, startUtc: l.startUtc, endUtc: l.endUtc, timezone: l.timezone }));
      return { ok: true, statusCode: 200, code: 'OK', data: { schedule, bookedSlots } };
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SCHEDULING_STORE_UNAVAILABLE',
        message: 'Scheduling service is temporarily unavailable while server Admin IAM is unconfigured.',
      };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not load availability.' };
  }
}

export async function updateProviderAvailability(input: {
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  proId: string;
  timezone: string;
  workingDays: WeekdayShort[];
  startHour: number;
  endHour: number;
  blockedDates: string[];
  blockedPeriods: BlockedTimePeriod[];
  idempotencyKey?: string;
  now?: Date;
}): Promise<SchedulingResult<{ schedule: ProviderAvailabilitySchedule }>> {
  const now = input.now ?? new Date();
  if (input.actorRole !== 'ADMIN' && input.actorUid !== input.proId) {
    return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'You can only manage your own availability.' };
  }
  if (!isValidTimeZone(input.timezone)) {
    return { ok: false, statusCode: 400, code: 'INVALID_TIMEZONE', message: 'Invalid IANA timezone.' };
  }
  if (input.startHour < SLOT_MIN_START_HOUR || input.endHour > SLOT_MAX_END_HOUR || input.endHour <= input.startHour) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_WORKING_HOURS',
      message: 'Working hours must be within 6:00 AM – 9:00 PM with end hour after start hour.',
    };
  }
  const invalidDay = input.workingDays.find((d) => !WEEKDAYS_SHORT.includes(d));
  if (invalidDay || input.workingDays.length === 0) {
    return { ok: false, statusCode: 400, code: 'INVALID_WORKING_DAYS', message: 'Select at least one valid working day (Sun–Sat).' };
  }
  const cleanDays = Array.from(new Set(input.workingDays));
  const invalidBlockedDate = input.blockedDates.find((d) => !isValidCalendarDate(d));
  if (invalidBlockedDate) {
    return { ok: false, statusCode: 400, code: 'INVALID_BLOCKED_DATE', message: `Invalid blocked calendar date: ${invalidBlockedDate}.` };
  }
  const cleanBlockedDates = Array.from(new Set(input.blockedDates)).slice(0, 90);
  const cleanPeriods: BlockedTimePeriod[] = [];
  for (const p of input.blockedPeriods.slice(0, 60)) {
    const check = validateBlockedPeriod(p, input.timezone);
    if (!check.valid) {
      return { ok: false, statusCode: 400, code: 'INVALID_BLOCKED_PERIOD', message: check.message };
    }
    cleanPeriods.push({
      id: p.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `blk_${crypto.randomBytes(4).toString('hex')}`,
      date: p.date,
      startTime: p.startTime,
      endTime: p.endTime,
      reason: p.reason?.trim().slice(0, 120),
    });
  }

  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: 'UPDATE_AVAILABILITY',
    requestId: input.proId,
    payload: {
      proId: input.proId,
      timezone: input.timezone,
      workingDays: cleanDays,
      startHour: input.startHour,
      endHour: input.endHour,
      blockedDates: cleanBlockedDates,
      blockedPeriods: cleanPeriods,
    },
  });
  if (!idem.ok) return idem.result;

  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      if (idem.spec) {
        const existingReceipt = await tx.getIdempotencyReceipt(idem.spec.id);
        if (existingReceipt) return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      const pro = await tx.getProfessional(input.proId);
      if (!pro) {
        return { ok: false, statusCode: 404, code: 'PRO_NOT_FOUND', message: 'Professional profile not found.' };
      }
      const nowIso = now.toISOString();
      const schedule: ProviderAvailabilitySchedule = {
        proId: input.proId,
        timezone: input.timezone,
        workingDays: cleanDays,
        startHour: input.startHour,
        endHour: input.endHour,
        blockedDates: cleanBlockedDates,
        blockedPeriods: cleanPeriods,
        updatedAt: nowIso,
      };
      await tx.saveAvailability(schedule);
      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: input.actorRole,
        action: 'PROVIDER_AVAILABILITY_UPDATED',
        targetType: 'AVAILABILITY',
        targetId: input.proId,
        summary: `Updated availability (${input.timezone}, ${input.startHour}:00-${input.endHour}:00, ${cleanDays.length} days, ${cleanBlockedDates.length} blocked dates, ${cleanPeriods.length} blocked periods).`,
        createdAt: nowIso,
      });
      return persistReceiptIfOk(
        tx,
        idem.spec,
        { ok: true, statusCode: 200, code: 'AVAILABILITY_UPDATED', data: { schedule } },
        now
      );
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SCHEDULING_STORE_UNAVAILABLE',
        message: 'Scheduling service is temporarily unavailable while server Admin IAM is unconfigured.',
      };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not update availability.' };
  }
}

/**
 * Atomic first-eligible-provider provisional acceptance into SLOT_NEGOTIATION.
 * Rejects concurrent second acceptances, unverified/suspended pros, and offline pros.
 */
export async function acceptRequestProvisionally(input: {
  actorUid: string;
  requestId: string;
  idempotencyKey?: string;
  now?: Date;
}): Promise<SchedulingResult<{ booking: SchedulingBookingDoc; proposal?: SlotProposalRecord }>> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: 'SERVICE_PROFESSIONAL',
    action: 'ACCEPT_REQUEST',
    requestId: input.requestId,
    payload: { requestId: input.requestId },
  });
  if (!idem.ok) return idem.result;

  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      const [existingReceipt, booking, pro, inv] = await Promise.all([
        idem.spec ? tx.getIdempotencyReceipt(idem.spec.id) : Promise.resolve(null),
        tx.getBooking(input.requestId),
        tx.getProfessional(input.actorUid),
        tx.getInvitation(input.requestId, input.actorUid),
      ]);
      if (idem.spec && existingReceipt) {
        return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      if (!pro || !pro.isEligible || RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)) {
        return {
          ok: false,
          statusCode: 403,
          code: 'PRO_NOT_ELIGIBLE',
          message: 'Only verified, eligible professionals can accept requests.',
        };
      }
      if (pro.availability === 'OFFLINE') {
        return {
          ok: false,
          statusCode: 409,
          code: 'PRO_OFFLINE',
          message: 'You are currently offline. Set your status to Available before accepting new requests.',
        };
      }
      if (!inv) {
        return { ok: false, statusCode: 403, code: 'INVITATION_NOT_FOUND', message: 'You were not invited to this request.' };
      }
      if (booking.assignedProId !== null || booking.status !== 'SENT_TO_PROVIDERS') {
        await tx.appendAuditEvent({
          id: newAuditId(),
          actorId: input.actorUid,
          actorRole: 'SERVICE_PROFESSIONAL',
          action: 'CONCURRENT_ACCEPTANCE_BLOCKED',
          targetType: 'BOOKING',
          targetId: booking.id,
          summary: `Blocked concurrent acceptance by ${input.actorUid} (already assigned or status=${booking.status}).`,
          createdAt: nowIso,
        });
        return {
          ok: false,
          statusCode: 409,
          code: 'ALREADY_ASSIGNED',
          message: 'Another eligible professional already accepted this request first.',
        };
      }
      if (inv.status !== 'PENDING') {
        return { ok: false, statusCode: 409, code: 'INVITATION_CLOSED', message: 'This invitation is no longer open.' };
      }

      // READ PHASE — complete EVERY Firestore read before queuing ANY transaction write.
      const needsAgreementV1Check = (booking.agreementVersion || 0) === 0;
      const [allInvs, existingAvail, agreementV1Exists] = await Promise.all([
        tx.listInvitations(booking.id),
        tx.getAvailability(input.actorUid),
        needsAgreementV1Check ? tx.agreementExists(booking.id, 1) : Promise.resolve(true),
      ]);
      const requestedSlot = booking.requestedSlot;
      let validRequestedSlot: TimeSlotWindow | null = null;
      let skippedSlotReason: string | null = null;

      if (requestedSlot) {
        const slotValidation = validateOneHourSlot(requestedSlot, { now });
        if (!slotValidation.valid || !slotValidation.slot) {
          skippedSlotReason = slotValidation.message || 'Requested slot is no longer valid.';
        } else {
          const schedule =
            existingAvail ||
            buildDefaultAvailabilitySchedule({
              proId: pro.uid,
              workingDays: pro.workingDays,
              workingHours: pro.workingHours,
            });
          const existingLocks = await tx.listProviderLocks(pro.uid, slotValidation.slot.date);
          const availCheck = checkSlotAgainstAvailability({
            slot: slotValidation.slot,
            schedule,
            availabilityStatus: pro.availability,
            existingLocks,
            ignoreRequestId: booking.id,
          });
          if (!availCheck.available) {
            skippedSlotReason = availCheck.message || 'Requested slot is not available in provider schedule.';
          } else {
            validRequestedSlot = slotValidation.slot;
          }
        }
      }

      // WRITE PHASE — zero Firestore reads permitted below this line.
      await tx.updateInvitation(booking.id, input.actorUid, { status: 'ACCEPTED' });
      for (const other of allInvs) {
        if (other.proId !== input.actorUid && other.status === 'PENDING') {
          await tx.updateInvitation(booking.id, other.proId, { status: 'CLOSED_OTHER_ACCEPTED' });
        }
      }

      // Initialize agreements/v1 safely without implicit consent from either party.
      // Never overwrite an existing agreements/v1 record on retries or partial states.
      let agreementVersion = booking.agreementVersion || 0;
      let userAgreedVersion = booking.userAgreedVersion || 0;
      let proAgreedVersion = booking.proAgreedVersion || 0;
      if (needsAgreementV1Check && !agreementV1Exists) {
        await tx.createAgreement(booking.id, {
          version: 1,
          proposedBy: input.actorUid,
          proposedByRole: 'SERVICE_PROFESSIONAL',
          visitCharge: pro.visitCharge,
          inspectionTerms: 'On-site inspection required before final estimate approval.',
          initialEstimate: booking.initialEstimate || pro.visitCharge,
          expectedArrival: `~${pro.expectedArrivalMin} mins`,
          userConfirmed: false,
          proConfirmed: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        agreementVersion = 1;
        userAgreedVersion = 0;
        proAgreedVersion = 0;
      }

      let createdProposal: SlotProposalRecord | undefined;
      let nextVersion = booking.slotProposalVersion || 0;
      const timeline = [
        ...booking.timeline,
        {
          at: nowIso,
          actor: pro.displayName,
          label: 'Provisionally accepted (atomic reservation) — not yet confirmed',
          status: 'PROVISIONALLY_ACCEPTED' as BookingStatus,
        },
        {
          at: nowIso,
          actor: pro.displayName,
          label: validRequestedSlot
            ? `Reviewing requested slot: ${formatSlotSummary(validRequestedSlot)}`
            : skippedSlotReason
              ? `Entered slot negotiation — requested slot skipped (${skippedSlotReason})`
              : 'Entered appointment slot negotiation',
          status: 'SLOT_NEGOTIATION' as BookingStatus,
        },
      ];

      if (validRequestedSlot) {
        nextVersion += 1;
        const propId = `sp_v${nextVersion}_${crypto.randomBytes(3).toString('hex')}`;
        createdProposal = {
          id: propId,
          requestId: booking.id,
          repairId: booking.repairId,
          ...validRequestedSlot,
          proposedBy: booking.userId,
          proposedByName: booking.userName,
          proposedByRole: 'USER',
          version: nextVersion,
          status: 'PENDING',
          userConfirmed: true,
          proConfirmed: false,
          note: 'Customer preferred appointment slot included with request.',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await tx.saveProposal(createdProposal);
        await tx.appendStructuredChatMessage(booking.id, {
          id: `msg_sp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          senderId: booking.userId,
          senderName: booking.userName,
          senderRole: 'USER',
          body: `Requested appointment slot v${nextVersion}: ${formatSlotSummary(validRequestedSlot)}`,
          messageType: 'SLOT_PROPOSAL',
          slotProposal: {
            proposalId: propId,
            requestId: booking.id,
            date: validRequestedSlot.date,
            startTime: validRequestedSlot.startTime,
            endTime: validRequestedSlot.endTime,
            timezone: validRequestedSlot.timezone,
            startUtc: validRequestedSlot.startUtc,
            endUtc: validRequestedSlot.endUtc,
            proposedBy: booking.userId,
            proposedByName: booking.userName,
            proposedByRole: 'USER',
            version: nextVersion,
            status: 'PENDING',
            note: createdProposal.note,
          },
          createdAt: nowIso,
        });
      }

      const patch: Partial<SchedulingBookingDoc> = {
        assignedProId: input.actorUid,
        assignedProName: pro.displayName,
        visitCharge: pro.visitCharge,
        status: 'SLOT_NEGOTIATION',
        agreementVersion,
        userAgreedVersion,
        proAgreedVersion,
        slotProposalVersion: nextVersion,
        timeline,
        ...(createdProposal && validRequestedSlot
          ? {
              scheduledSlot: {
                ...validRequestedSlot,
                version: nextVersion,
                proposalId: createdProposal.id,
                status: 'PENDING',
                userConfirmedVersion: nextVersion,
                proConfirmedVersion: 0,
              },
            }
          : {}),
      };
      await tx.updateBooking(booking.id, patch);

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: 'SERVICE_PROFESSIONAL',
        action: 'PROVISIONAL_ACCEPTANCE_ATOMIC',
        targetType: 'BOOKING',
        targetId: booking.id,
        summary: `Pro ${pro.displayName} provisionally accepted ${booking.repairId} into SLOT_NEGOTIATION.`,
        createdAt: nowIso,
      });

      return persistReceiptIfOk(
        tx,
        idem.spec,
        {
          ok: true,
          statusCode: 200,
          code: 'PROVISIONALLY_ACCEPTED',
          data: { booking: { ...booking, ...patch }, proposal: createdProposal },
        },
        now
      );
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SCHEDULING_STORE_UNAVAILABLE',
        message: 'Booking acceptance service is temporarily unavailable while server Admin IAM is unconfigured.',
      };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not accept request.' };
  }
}

export async function listBookingSlotProposals(input: {
  actorUid: string;
  isAdmin: boolean;
  requestId: string;
}): Promise<SchedulingResult<{ proposals: SlotProposalRecord[] }>> {
  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(input.requestId);
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      if (!isBookingParticipant(booking, input.actorUid, input.isAdmin)) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Not authorized to view slot proposals.' };
      }
      const proposals = await tx.listProposals(booking.id);
      return { ok: true, statusCode: 200, code: 'OK', data: { proposals } };
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'SCHEDULING_STORE_UNAVAILABLE', message: 'Scheduling service unavailable.' };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not load slot proposals.' };
  }
}

export async function createSlotProposal(input: {
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  isAdmin: boolean;
  requestId: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone?: string;
  note?: string;
  idempotencyKey?: string;
  now?: Date;
}): Promise<SchedulingResult<{ proposal: SlotProposalRecord; booking: SchedulingBookingDoc }>> {
  if (input.actorRole === 'ADMIN') {
    return {
      ok: false,
      statusCode: 403,
      code: 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN',
      message: 'Administrators cannot propose appointment slots on behalf of a customer or service professional.',
    };
  }
  const now = input.now ?? new Date();
  const cleanNote = input.note?.trim().slice(0, 300);
  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: 'CREATE_PROPOSAL',
    requestId: input.requestId,
    payload: {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      timezone: input.timezone || DEFAULT_APP_TIMEZONE,
      ...(cleanNote ? { note: cleanNote } : {}),
    },
  });
  if (!idem.ok) return idem.result;

  const validation = validateOneHourSlot(
    { date: input.date, startTime: input.startTime, endTime: input.endTime, timezone: input.timezone },
    { now }
  );
  if (!validation.valid || !validation.slot) {
    return { ok: false, statusCode: 400, code: validation.code || 'INVALID_SLOT', message: validation.message };
  }
  const slot = validation.slot;
  const nowIso = now.toISOString();

  try {
    const store = getActiveSchedulingStore();
    const result = await store.runAtomic<
      SchedulingResult<{ proposal: SlotProposalRecord; booking: SchedulingBookingDoc }>
    >(async (tx) => {
      const [existingReceipt, booking, existingAddressAuth] = await Promise.all([
        idem.spec ? tx.getIdempotencyReceipt(idem.spec.id) : Promise.resolve(null),
        tx.getBooking(input.requestId),
        tx.getAddressShareAuth ? tx.getAddressShareAuth(input.requestId) : Promise.resolve(null),
      ]);
      if (idem.spec && existingReceipt) {
        return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      const participantRole =
        booking.userId === input.actorUid
          ? 'USER'
          : booking.assignedProId && booking.assignedProId === input.actorUid
            ? 'SERVICE_PROFESSIONAL'
            : null;
      if (!participantRole || participantRole !== input.actorRole) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Not authorized to propose slots for this booking.' };
      }
      if (!booking.assignedProId) {
        return {
          ok: false,
          statusCode: 409,
          code: 'NO_ASSIGNED_PRO',
          message: 'A professional must provisionally accept the request before slot negotiation.',
        };
      }
      if (isTerminalStatus(booking.status)) {
        return { ok: false, statusCode: 409, code: 'BOOKING_CLOSED', message: 'Cannot modify slots on a closed/cancelled booking.' };
      }
      if (!isSchedulingEligibleStatus(booking.status)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'INVALID_BOOKING_TRANSITION',
          message: `Appointment slots cannot be modified while booking is in status ${booking.status}.`,
        };
      }

      // READ PHASE — gather any active booking locks to release BEFORE any transaction write.
      const shouldReleaseConfirmedLocks =
        booking.status === 'CONFIRMED' || booking.scheduledSlot?.status === 'CONFIRMED';
      const [pro, existingAvail, existingLocks, priorProposals, bookingLocksToRelease] = await Promise.all([
        tx.getProfessional(booking.assignedProId),
        tx.getAvailability(booking.assignedProId),
        tx.listProviderLocks(booking.assignedProId, slot.date),
        tx.listProposals(booking.id),
        shouldReleaseConfirmedLocks
          ? tx.listBookingLocks(booking.id, booking.assignedProId)
          : Promise.resolve([]),
      ]);
      if (!pro || !pro.isEligible || RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)) {
        return { ok: false, statusCode: 409, code: 'PRO_NOT_ELIGIBLE', message: 'Assigned professional is not currently eligible.' };
      }
      const schedule =
        existingAvail ||
        buildDefaultAvailabilitySchedule({
          proId: pro.uid,
          workingDays: pro.workingDays,
          workingHours: pro.workingHours,
        });
      const availCheck = checkSlotAgainstAvailability({
        slot,
        schedule,
        availabilityStatus: pro.availability,
        existingLocks,
        ignoreRequestId: booking.id,
      });
      if (!availCheck.available) {
        if (availCheck.code === 'SLOT_CONFLICT') {
          await tx.appendAuditEvent({
            id: newAuditId(),
            actorId: input.actorUid,
            actorRole: input.actorRole,
            action: 'DOUBLE_BOOKING_BLOCKED',
            targetType: 'SLOT_PROPOSAL',
            targetId: booking.id,
            summary: `Blocked overlapping slot proposal ${formatSlotSummary(slot)} for pro ${pro.uid}.`,
            createdAt: nowIso,
          });
        }
        return {
          ok: false,
          statusCode: 409,
          code: availCheck.code || 'SLOT_UNAVAILABLE',
          message: availCheck.message,
        };
      }

      // Mark previous PENDING/ACCEPTED/CONFIRMED proposals SUPERSEDED
      for (const oldProp of priorProposals) {
        if (oldProp.status === 'PENDING' || oldProp.status === 'ACCEPTED' || oldProp.status === 'CONFIRMED') {
          await tx.saveProposal({ ...oldProp, status: 'SUPERSEDED', updatedAt: nowIso });
        }
      }

      const nextVersion = Math.max(booking.slotProposalVersion || 0, ...priorProposals.map((p) => p.version), 0) + 1;
      const proposalId = `sp_v${nextVersion}_${crypto.randomBytes(3).toString('hex')}`;
      const cleanNote = input.note?.trim().slice(0, 300);
      const proposal: SlotProposalRecord = {
        id: proposalId,
        requestId: booking.id,
        repairId: booking.repairId,
        ...slot,
        proposedBy: input.actorUid,
        proposedByName: input.actorName,
        proposedByRole: input.actorRole,
        version: nextVersion,
        status: 'PENDING',
        userConfirmed: input.actorRole === 'USER',
        proConfirmed: input.actorRole === 'SERVICE_PROFESSIONAL',
        ...(cleanNote ? { note: cleanNote } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await tx.saveProposal(proposal);

      // Any change in date/time invalidates prior confirmations and releases any existing lock!
      const hadConfirmedState =
        booking.status === 'CONFIRMED' ||
        booking.scheduledSlot?.status === 'CONFIRMED' ||
        booking.userAgreedVersion > 0 ||
        booking.proAgreedVersion > 0;
      if (bookingLocksToRelease.length > 0) {
        await tx.releaseLocksByIds(bookingLocksToRelease.map((l) => l.id));
      }

      const invalidatedAuth = buildInvalidatedConsentPatch({
        existingAuth: existingAddressAuth,
        reason: 'SLOT_CHANGED',
        nowIso,
      });
      if (invalidatedAuth && tx.saveAddressShareAuth) {
        await tx.saveAddressShareAuth(invalidatedAuth.auth);
      }

      const patch: Partial<SchedulingBookingDoc> & {
        addressShareConsent?: NonNullable<typeof invalidatedAuth>['mirror'];
      } = {
        status: 'SLOT_NEGOTIATION',
        slotProposalVersion: nextVersion,
        scheduledSlot: {
          ...slot,
          version: nextVersion,
          proposalId,
          status: 'PENDING',
          userConfirmedVersion: input.actorRole === 'USER' ? nextVersion : 0,
          proConfirmedVersion: input.actorRole === 'SERVICE_PROFESSIONAL' ? nextVersion : 0,
        },
        // Invalidate previous agreement confirmations whenever the date/time changes
        ...(hadConfirmedState ? { userAgreedVersion: 0, proAgreedVersion: 0 } : {}),
        ...(invalidatedAuth ? { addressShareConsent: invalidatedAuth.mirror } : {}),
        timeline: [
          ...booking.timeline,
          {
            at: nowIso,
            actor: input.actorName,
            label: `Proposed slot v${nextVersion}: ${formatSlotSummary(slot)}${hadConfirmedState ? ' — prior confirmations invalidated' : ''}`,
            status: 'SLOT_NEGOTIATION',
          },
        ],
      };
      await tx.updateBooking(booking.id, patch);

      await tx.appendStructuredChatMessage(booking.id, {
        id: `msg_sp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        senderId: input.actorUid,
        senderName: input.actorName,
        senderRole: input.actorRole,
        body: `Slot proposal v${nextVersion}: ${formatSlotSummary(slot)}${cleanNote ? ` — ${cleanNote}` : ''}`,
        messageType: 'SLOT_PROPOSAL',
        slotProposal: {
          proposalId,
          requestId: booking.id,
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          timezone: slot.timezone,
          startUtc: slot.startUtc,
          endUtc: slot.endUtc,
          proposedBy: input.actorUid,
          proposedByName: input.actorName,
          proposedByRole: input.actorRole,
          version: nextVersion,
          status: 'PENDING',
          ...(cleanNote ? { note: cleanNote } : {}),
        },
        createdAt: nowIso,
      });

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: input.actorRole,
        action: hadConfirmedState ? 'BOOKING_CONFIRMATION_INVALIDATED' : 'SLOT_PROPOSAL_CREATED',
        targetType: 'SLOT_PROPOSAL',
        targetId: proposalId,
        summary: `Created slot proposal v${nextVersion} (${formatSlotSummary(slot)}) for ${booking.repairId}.`,
        createdAt: nowIso,
      });

      return persistReceiptIfOk(
        tx,
        idem.spec,
        { ok: true, statusCode: 201, code: 'SLOT_PROPOSED', data: { proposal, booking: { ...booking, ...patch } } },
        now
      );
    });
    return result;
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'SCHEDULING_STORE_UNAVAILABLE', message: 'Scheduling service unavailable.' };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not create slot proposal.' };
  }
}

export async function respondToSlotProposal(input: {
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  isAdmin: boolean;
  requestId: string;
  proposalId: string;
  decision: 'ACCEPT' | 'REJECT';
  expectedVersion: number;
  note?: string;
  idempotencyKey?: string;
  now?: Date;
}): Promise<SchedulingResult<{ proposal: SlotProposalRecord; booking: SchedulingBookingDoc }>> {
  if (input.actorRole === 'ADMIN') {
    return {
      ok: false,
      statusCode: 403,
      code: 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN',
      message: 'Administrators cannot accept or reject slot proposals on behalf of a customer or service professional.',
    };
  }
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: 'RESPOND_PROPOSAL',
    requestId: input.requestId,
    proposalId: input.proposalId,
    payload: {
      proposalId: input.proposalId,
      decision: input.decision,
      expectedVersion: input.expectedVersion,
      ...(input.note?.trim() ? { note: input.note.trim().slice(0, 300) } : {}),
    },
  });
  if (!idem.ok) return idem.result;

  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      const [existingReceipt, booking, proposal] = await Promise.all([
        idem.spec ? tx.getIdempotencyReceipt(idem.spec.id) : Promise.resolve(null),
        tx.getBooking(input.requestId),
        tx.getProposal(input.requestId, input.proposalId),
      ]);
      if (idem.spec && existingReceipt) {
        return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      const participantRole =
        booking.userId === input.actorUid
          ? 'USER'
          : booking.assignedProId && booking.assignedProId === input.actorUid
            ? 'SERVICE_PROFESSIONAL'
            : null;
      if (!participantRole || participantRole !== input.actorRole) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Not authorized to respond to this slot.' };
      }
      if (!proposal) return { ok: false, statusCode: 404, code: 'PROPOSAL_NOT_FOUND', message: 'Slot proposal not found.' };
      if (isTerminalStatus(booking.status)) {
        return { ok: false, statusCode: 409, code: 'BOOKING_CLOSED', message: 'Booking is already closed or cancelled.' };
      }
      if (!isSchedulingEligibleStatus(booking.status) || booking.status === 'CONFIRMED') {
        return {
          ok: false,
          statusCode: 409,
          code: 'INVALID_BOOKING_TRANSITION',
          message: `Slot proposals cannot be accepted or rejected while booking is in status ${booking.status}.`,
        };
      }
      if (proposal.version !== input.expectedVersion) {
        return {
          ok: false,
          statusCode: 409,
          code: 'VERSION_MISMATCH',
          message: 'Proposal version mismatch. Refresh and review the latest proposal.',
        };
      }

      const eligibility = canAcceptSlotProposal({
        proposal,
        actorUid: input.actorUid,
        actorRole: input.actorRole,
        latestProposalVersion: booking.slotProposalVersion || proposal.version,
      });
      if (!eligibility.ok) {
        return { ok: false, statusCode: 409, code: eligibility.code || 'CANNOT_RESPOND', message: eligibility.message };
      }

      if (input.decision === 'REJECT') {
        const updatedProposal: SlotProposalRecord = {
          ...proposal,
          status: 'REJECTED',
          respondedBy: input.actorUid,
          respondedAt: nowIso,
          updatedAt: nowIso,
        };
        await tx.saveProposal(updatedProposal);
        const patch: Partial<SchedulingBookingDoc> = {
          status: 'SLOT_NEGOTIATION',
          scheduledSlot: {
            date: proposal.date,
            startTime: proposal.startTime,
            endTime: proposal.endTime,
            timezone: proposal.timezone,
            startUtc: proposal.startUtc,
            endUtc: proposal.endUtc,
            version: proposal.version,
            proposalId: proposal.id,
            status: 'PENDING',
            userConfirmedVersion: 0,
            proConfirmedVersion: 0,
          },
          timeline: [
            ...booking.timeline,
            {
              at: nowIso,
              actor: input.actorName,
              label: `Rejected slot proposal v${proposal.version} (${formatSlotSummary(proposal)})`,
              status: 'SLOT_NEGOTIATION',
            },
          ],
        };
        await tx.updateBooking(booking.id, patch);
        await tx.appendAuditEvent({
          id: newAuditId(),
          actorId: input.actorUid,
          actorRole: input.actorRole,
          action: 'SLOT_PROPOSAL_REJECTED',
          targetType: 'SLOT_PROPOSAL',
          targetId: proposal.id,
          summary: `Rejected slot proposal v${proposal.version} on ${booking.repairId}.`,
          createdAt: nowIso,
        });
        return persistReceiptIfOk(
          tx,
          idem.spec,
          { ok: true, statusCode: 200, code: 'SLOT_REJECTED', data: { proposal: updatedProposal, booking: { ...booking, ...patch } } },
          now
        );
      }

      // ACCEPT — re-validate slot is not past and provider is still available with zero overlaps
      const timeCheck = validateOneHourSlot(proposal, { now });
      if (!timeCheck.valid) {
        return { ok: false, statusCode: 409, code: timeCheck.code || 'SLOT_EXPIRED', message: timeCheck.message };
      }
      if (!booking.assignedProId) {
        return { ok: false, statusCode: 409, code: 'NO_ASSIGNED_PRO', message: 'Booking has no assigned professional.' };
      }
      const [pro, avail, locks] = await Promise.all([
        tx.getProfessional(booking.assignedProId),
        tx.getAvailability(booking.assignedProId),
        tx.listProviderLocks(booking.assignedProId, proposal.date),
      ]);
      if (!pro || !pro.isEligible || RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)) {
        return { ok: false, statusCode: 409, code: 'PRO_NOT_ELIGIBLE', message: 'Professional is no longer eligible.' };
      }
      const schedule =
        avail ||
        buildDefaultAvailabilitySchedule({ proId: pro.uid, workingDays: pro.workingDays, workingHours: pro.workingHours });
      const availCheck = checkSlotAgainstAvailability({
        slot: proposal,
        schedule,
        availabilityStatus: pro.availability,
        existingLocks: locks,
        ignoreRequestId: booking.id,
      });
      if (!availCheck.available) {
        if (availCheck.code === 'SLOT_CONFLICT') {
          await tx.appendAuditEvent({
            id: newAuditId(),
            actorId: input.actorUid,
            actorRole: input.actorRole,
            action: 'DOUBLE_BOOKING_BLOCKED',
            targetType: 'SLOT_PROPOSAL',
            targetId: proposal.id,
            summary: `Blocked accepting conflicting slot v${proposal.version} on ${booking.repairId}.`,
            createdAt: nowIso,
          });
        }
        return { ok: false, statusCode: 409, code: availCheck.code || 'SLOT_UNAVAILABLE', message: availCheck.message };
      }

      const updatedProposal: SlotProposalRecord = {
        ...proposal,
        status: 'ACCEPTED',
        userConfirmed: true,
        proConfirmed: true,
        respondedBy: input.actorUid,
        respondedAt: nowIso,
        updatedAt: nowIso,
      };
      await tx.saveProposal(updatedProposal);

      const nextStatus: BookingStatus = 'MUTUAL_SLOT_ACCEPTED';
      const patch: Partial<SchedulingBookingDoc> = {
        status: nextStatus,
        scheduledSlot: {
          date: proposal.date,
          startTime: proposal.startTime,
          endTime: proposal.endTime,
          timezone: proposal.timezone,
          startUtc: proposal.startUtc,
          endUtc: proposal.endUtc,
          version: proposal.version,
          proposalId: proposal.id,
          status: 'MUTUAL_ACCEPTED',
          userConfirmedVersion: proposal.version,
          proConfirmedVersion: proposal.version,
        },
        timeline: [
          ...booking.timeline,
          {
            at: nowIso,
            actor: input.actorName,
            label: `Both parties accepted slot v${proposal.version}: ${formatSlotSummary(proposal)} — ready for final agreement confirmation`,
            status: nextStatus,
          },
        ],
      };
      await tx.updateBooking(booking.id, patch);

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: input.actorRole,
        action: 'SLOT_PROPOSAL_ACCEPTED',
        targetType: 'SLOT_PROPOSAL',
        targetId: proposal.id,
        summary: `Mutually accepted slot v${proposal.version} (${formatSlotSummary(proposal)}) on ${booking.repairId}.`,
        createdAt: nowIso,
      });

      return persistReceiptIfOk(
        tx,
        idem.spec,
        { ok: true, statusCode: 200, code: 'MUTUAL_SLOT_ACCEPTED', data: { proposal: updatedProposal, booking: { ...booking, ...patch } } },
        now
      );
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'SCHEDULING_STORE_UNAVAILABLE', message: 'Scheduling service unavailable.' };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not respond to slot proposal.' };
  }
}

/**
 * Final atomic booking confirmation:
 * - Forbids ADMIN consent impersonation
 * - Verifies exact matching mutual slotVersion (MUTUAL_ACCEPTED)
 * - Verifies stored slotProposal document exists, is ACCEPTED, and matches every scheduledSlot field identically
 * - Verifies exact matching mutual agreementVersion (> 0)
 * - Re-validates live provider eligibility, availability, blocked dates/periods & overlap
 * - Writes server-only lock document in `/providerSlotLocks/{lockId}` to prevent double-booking
 */
export async function confirmScheduledBooking(input: {
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  isAdmin: boolean;
  requestId: string;
  expectedSlotVersion: number;
  expectedAgreementVersion: number;
  idempotencyKey?: string;
  now?: Date;
}): Promise<SchedulingResult<{ booking: SchedulingBookingDoc; lockId: string }>> {
  if (input.actorRole === 'ADMIN') {
    return {
      ok: false,
      statusCode: 403,
      code: 'ADMIN_CONSENT_IMPERSONATION_FORBIDDEN',
      message: 'Administrators cannot confirm bookings on behalf of a customer or service professional.',
    };
  }
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: 'CONFIRM_BOOKING',
    requestId: input.requestId,
    payload: {
      expectedSlotVersion: input.expectedSlotVersion,
      expectedAgreementVersion: input.expectedAgreementVersion,
    },
  });
  if (!idem.ok) return idem.result;

  try {
    const store = getActiveSchedulingStore();
    return await store.runAtomic(async (tx) => {
      const [existingReceipt, booking] = await Promise.all([
        idem.spec ? tx.getIdempotencyReceipt(idem.spec.id) : Promise.resolve(null),
        tx.getBooking(input.requestId),
      ]);
      if (idem.spec && existingReceipt) {
        return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      const participantRole =
        booking.userId === input.actorUid
          ? 'USER'
          : booking.assignedProId && booking.assignedProId === input.actorUid
            ? 'SERVICE_PROFESSIONAL'
            : null;
      if (!participantRole || participantRole !== input.actorRole) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Not authorized to confirm this booking.' };
      }
      if (!booking.assignedProId) {
        return { ok: false, statusCode: 409, code: 'NO_ASSIGNED_PRO', message: 'No assigned professional on this booking.' };
      }
      if (isTerminalStatus(booking.status)) {
        return { ok: false, statusCode: 409, code: 'BOOKING_CLOSED', message: 'Booking is closed or cancelled.' };
      }
      if (!canTransition(booking.status, 'CONFIRMED')) {
        return {
          ok: false,
          statusCode: 409,
          code: 'INVALID_BOOKING_TRANSITION',
          message: `Booking cannot transition from ${booking.status} to CONFIRMED.`,
        };
      }

      const slot = booking.scheduledSlot;
      if (
        !slot ||
        slot.status !== 'MUTUAL_ACCEPTED' ||
        slot.version !== input.expectedSlotVersion ||
        slot.version !== booking.slotProposalVersion ||
        slot.userConfirmedVersion !== input.expectedSlotVersion ||
        slot.proConfirmedVersion !== input.expectedSlotVersion
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'SLOT_CONFIRMATION_REQUIRED',
          message: 'Both parties must accept the exact same latest appointment slot before confirmation.',
        };
      }

      if (
        booking.agreementVersion <= 0 ||
        booking.agreementVersion !== input.expectedAgreementVersion ||
        booking.userAgreedVersion !== booking.agreementVersion ||
        booking.proAgreedVersion !== booking.agreementVersion
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'AGREEMENT_CONFIRMATION_REQUIRED',
          message: 'Both parties must confirm the exact same latest service agreement version before confirmation.',
        };
      }

      const timeCheck = validateOneHourSlot(slot, { now });
      if (!timeCheck.valid) {
        return { ok: false, statusCode: 409, code: timeCheck.code || 'SLOT_EXPIRED', message: timeCheck.message };
      }

      const [pro, avail, locks, proposal] = await Promise.all([
        tx.getProfessional(booking.assignedProId),
        tx.getAvailability(booking.assignedProId),
        tx.listProviderLocks(booking.assignedProId, slot.date),
        tx.getProposal(booking.id, slot.proposalId),
      ]);

      // Proposal integrity: referenced proposal MUST exist, be ACCEPTED, mutually confirmed, and match identically.
      if (!proposal) {
        return {
          ok: false,
          statusCode: 409,
          code: 'PROPOSAL_NOT_FOUND',
          message: 'Referenced slot proposal document is missing. Propose and accept a new slot.',
        };
      }
      if (proposal.status !== 'ACCEPTED') {
        return {
          ok: false,
          statusCode: 409,
          code: 'PROPOSAL_INVALID_STATUS',
          message: `Referenced slot proposal must be ACCEPTED (found ${proposal.status}).`,
        };
      }
      if (
        proposal.requestId !== booking.id ||
        proposal.version !== slot.version ||
        proposal.version !== input.expectedSlotVersion ||
        proposal.userConfirmed !== true ||
        proposal.proConfirmed !== true ||
        proposal.date !== slot.date ||
        proposal.startTime !== slot.startTime ||
        proposal.endTime !== slot.endTime ||
        proposal.timezone !== slot.timezone ||
        proposal.startUtc !== slot.startUtc ||
        proposal.endUtc !== slot.endUtc
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'PROPOSAL_MISMATCH',
          message: 'Stored slot proposal does not exactly match the scheduled appointment window.',
        };
      }

      if (!pro || !pro.isEligible || RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)) {
        return { ok: false, statusCode: 409, code: 'PRO_NOT_ELIGIBLE', message: 'Professional is no longer eligible.' };
      }
      const schedule =
        avail ||
        buildDefaultAvailabilitySchedule({ proId: pro.uid, workingDays: pro.workingDays, workingHours: pro.workingHours });
      const availCheck = checkSlotAgainstAvailability({
        slot,
        schedule,
        availabilityStatus: pro.availability,
        existingLocks: locks,
        ignoreRequestId: booking.id,
      });
      if (!availCheck.available) {
        await tx.appendAuditEvent({
          id: newAuditId(),
          actorId: input.actorUid,
          actorRole: input.actorRole,
          action: 'DOUBLE_BOOKING_BLOCKED',
          targetType: 'BOOKING',
          targetId: booking.id,
          summary: `Blocked final confirmation due to ${availCheck.code}: ${formatSlotSummary(slot)}.`,
          createdAt: nowIso,
        });
        return { ok: false, statusCode: 409, code: availCheck.code || 'SLOT_UNAVAILABLE', message: availCheck.message };
      }

      const lockId = buildSlotLockKey(pro.uid, slot.startUtc);
      await tx.saveProviderLock({
        id: lockId,
        proId: pro.uid,
        requestId: booking.id,
        repairId: booking.repairId,
        date: slot.date,
        startUtc: slot.startUtc,
        endUtc: slot.endUtc,
        timezone: slot.timezone,
        status: 'LOCKED',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await tx.saveProposal({ ...proposal, status: 'CONFIRMED', updatedAt: nowIso });

      const patch: Partial<SchedulingBookingDoc> = {
        status: 'CONFIRMED',
        scheduledSlot: {
          ...slot,
          status: 'CONFIRMED',
          confirmedAt: nowIso,
        },
        timeline: [
          ...booking.timeline,
          {
            at: nowIso,
            actor: input.actorName,
            label: `Appointment CONFIRMED for ${formatSlotSummary(slot)} (slot v${slot.version}, agreement v${booking.agreementVersion})`,
            status: 'CONFIRMED',
          },
        ],
      };
      await tx.updateBooking(booking.id, patch);

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: input.actorRole,
        action: 'BOOKING_SLOT_CONFIRMED',
        targetType: 'BOOKING',
        targetId: booking.id,
        summary: `Confirmed booking ${booking.repairId} for ${formatSlotSummary(slot)} with lock ${lockId}.`,
        createdAt: nowIso,
      });

      return persistReceiptIfOk(
        tx,
        idem.spec,
        { ok: true, statusCode: 200, code: 'CONFIRMED', data: { booking: { ...booking, ...patch }, lockId } },
        now
      );
    });
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'SCHEDULING_STORE_UNAVAILABLE', message: 'Scheduling service unavailable.' };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not confirm booking.' };
  }
}

/**
 * Server-authoritative atomic booking cancellation & provider slot lock release.
 * - Verifies caller is customer, assigned professional, or explicitly audited ADMIN.
 * - Idempotent when already CANCELLED (still safely releases any remaining lock owned by this booking).
 * - Never releases locks belonging to unrelated bookings or providers.
 * - Marks pending invitations CANCELLED and active proposals EXPIRED.
 */
export async function cancelScheduledBooking(input: {
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  requestId: string;
  reason?: string;
  idempotencyKey?: string;
  now?: Date;
}): Promise<
  SchedulingResult<{
    booking: SchedulingBookingDoc;
    releasedLockIds: string[];
    idempotent: boolean;
  }>
> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const cleanReason = input.reason?.trim().slice(0, 300) || '';
  const idem = prepareIdempotencySpec({
    idempotencyKey: input.idempotencyKey,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: 'CANCEL_BOOKING',
    requestId: input.requestId,
    payload: { reason: cleanReason },
  });
  if (!idem.ok) return idem.result;

  try {
    const store = getActiveSchedulingStore();
    const result = await store.runAtomic<
      SchedulingResult<{
        booking: SchedulingBookingDoc;
        releasedLockIds: string[];
        idempotent: boolean;
      }>
    >(async (tx) => {
      const [existingReceipt, booking, existingAddressAuth] = await Promise.all([
        idem.spec ? tx.getIdempotencyReceipt(idem.spec.id) : Promise.resolve(null),
        tx.getBooking(input.requestId),
        tx.getAddressShareAuth ? tx.getAddressShareAuth(input.requestId) : Promise.resolve(null),
      ]);
      if (idem.spec && existingReceipt) {
        return evaluateExistingReceipt(existingReceipt, idem.spec, now);
      }
      if (!booking) return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };

      const isAdminActor = input.actorRole === 'ADMIN';
      if (!isBookingParticipant(booking, input.actorUid, isAdminActor)) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Not authorized to cancel this booking.' };
      }
      if (booking.status === 'CLOSED') {
        return { ok: false, statusCode: 409, code: 'BOOKING_CLOSED', message: 'Closed bookings cannot be cancelled.' };
      }

      // Idempotent retry: read leftover owned locks first, then release in write phase.
      if (booking.status === 'CANCELLED') {
        const residualLocks = booking.assignedProId
          ? await tx.listBookingLocks(booking.id, booking.assignedProId)
          : [];
        const releasedLockIds = residualLocks.map((l) => l.id);
        if (releasedLockIds.length > 0) {
          await tx.releaseLocksByIds(releasedLockIds);
          await tx.appendAuditEvent({
            id: newAuditId(),
            actorId: input.actorUid,
            actorRole: input.actorRole,
            action: 'SLOT_LOCK_RELEASED',
            targetType: 'BOOKING',
            targetId: booking.id,
            summary: `Released ${releasedLockIds.length} residual lock(s) on already-cancelled booking ${booking.repairId}.`,
            createdAt: nowIso,
          });
        }
        return persistReceiptIfOk(
          tx,
          idem.spec,
          {
            ok: true,
            statusCode: 200,
            code: 'ALREADY_CANCELLED',
            data: { booking, releasedLockIds, idempotent: true },
          },
          now
        );
      }

      if (!canTransition(booking.status, 'CANCELLED')) {
        return {
          ok: false,
          statusCode: 409,
          code: 'CANNOT_CANCEL_STATUS',
          message: `Bookings in status ${booking.status} cannot be cancelled.`,
        };
      }

      // READ PHASE — read invitations, proposals, and owned locks BEFORE any transaction write.
      const [invs, proposals, ownedLocks] = await Promise.all([
        tx.listInvitations(booking.id),
        tx.listProposals(booking.id),
        booking.assignedProId
          ? tx.listBookingLocks(booking.id, booking.assignedProId)
          : Promise.resolve([]),
      ]);
      const releasedLockIds = ownedLocks.map((l) => l.id);

      // WRITE PHASE — zero Firestore reads permitted below this line.
      for (const inv of invs) {
        if (inv.status === 'PENDING') {
          await tx.updateInvitation(booking.id, inv.proId, { status: 'CANCELLED' });
        }
      }
      for (const p of proposals) {
        if (p.status === 'PENDING' || p.status === 'ACCEPTED' || p.status === 'CONFIRMED') {
          await tx.saveProposal({ ...p, status: 'EXPIRED', updatedAt: nowIso });
        }
      }
      if (releasedLockIds.length > 0) {
        await tx.releaseLocksByIds(releasedLockIds);
      }

      const invalidatedCancelAuth = buildInvalidatedConsentPatch({
        existingAuth: existingAddressAuth,
        reason: 'BOOKING_CANCELLED',
        nowIso,
      });
      if (invalidatedCancelAuth && tx.saveAddressShareAuth) {
        await tx.saveAddressShareAuth(invalidatedCancelAuth.auth);
      }

      const patch: Partial<SchedulingBookingDoc> & {
        addressShareConsent?: NonNullable<typeof invalidatedCancelAuth>['mirror'];
      } = {
        status: 'CANCELLED',
        userAgreedVersion: 0,
        proAgreedVersion: 0,
        ...(invalidatedCancelAuth ? { addressShareConsent: invalidatedCancelAuth.mirror } : {}),
        ...(booking.scheduledSlot
          ? {
              scheduledSlot: {
                ...booking.scheduledSlot,
                status: 'PENDING',
                userConfirmedVersion: 0,
                proConfirmedVersion: 0,
              },
            }
          : {}),
        timeline: [
          ...booking.timeline,
          {
            at: nowIso,
            actor: isAdminActor ? `Admin (${input.actorName})` : input.actorName,
            label: `Cancelled${cleanReason ? `: ${cleanReason}` : ''}${
              releasedLockIds.length > 0 ? ' (slot lock released, address access revoked)' : ' (address access revoked)'
            }`,
            status: 'CANCELLED',
          },
        ],
      };
      await tx.updateBooking(booking.id, patch);

      if (releasedLockIds.length > 0) {
        await tx.appendAuditEvent({
          id: newAuditId(),
          actorId: input.actorUid,
          actorRole: input.actorRole,
          action: 'SLOT_LOCK_RELEASED',
          targetType: 'BOOKING',
          targetId: booking.id,
          summary: `Released lock(s) [${releasedLockIds.join(', ')}] for cancelled booking ${booking.repairId}.`,
          createdAt: nowIso,
        });
      }
      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: input.actorUid,
        actorRole: input.actorRole,
        action: 'BOOKING_CANCELLED',
        targetType: 'BOOKING',
        targetId: booking.id,
        summary: `Cancelled ${booking.repairId} by ${input.actorRole}${cleanReason ? `: ${cleanReason}` : ''}.`,
        createdAt: nowIso,
      });

      return persistReceiptIfOk(
        tx,
        idem.spec,
        {
          ok: true,
          statusCode: 200,
          code: 'CANCELLED',
          data: { booking: { ...booking, ...patch }, releasedLockIds, idempotent: false },
        },
        now
      );
    });
    return result;
  } catch (err) {
    if (err instanceof SchedulingStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SCHEDULING_STORE_UNAVAILABLE',
        message: 'Cancellation service is temporarily unavailable while server Admin IAM is unconfigured.',
      };
    }
    return { ok: false, statusCode: 503, code: 'SCHEDULING_ERROR', message: 'Could not cancel booking.' };
  }
}
