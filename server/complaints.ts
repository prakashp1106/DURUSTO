/**
 * Server-Authoritative Complaint & Fair Dispute Management Engine.
 *
 * Implements:
 * - Collision-safe sequential IDs: `DUR-CMP-YYYY-NNNNNN` via atomic counter transaction
 * - 12 official categories & severity priority levels (`LOW` | `MEDIUM` | `HIGH` | `CRITICAL`)
 * - 10-state server-authoritative lifecycle:
 *   SUBMITTED -> ACKNOWLEDGED -> UNDER_REVIEW -> WAITING_FOR_CUSTOMER |
 *   WAITING_FOR_PROFESSIONAL | ACTION_REQUIRED -> RESOLVED | REJECTED -> APPEALED -> CLOSED
 * - Strict participant access scoping (customer own only, assigned pro only, admin all)
 * - Fair dispute principle: complaints NEVER auto-ban or auto-penalize a professional
 * - Safe evidence attachment reusing Cloudinary publicId validation
 * - Legal-hold awareness (`hasActiveComplaintForRepair`) for media erasure blocking
 * - Exact complaint audit events with zero sensitive document/code leaks
 */
import crypto from 'node:crypto';
import { getAdminFirestore } from './authority';
import { validateCloudinaryPublicId } from './media';
import { logSecurityEvent } from './security';

export const COMPLAINT_CATEGORIES = [
  'Service Not Completed',
  'Poor or Unsatisfactory Work',
  'Unexpected Charges',
  'Professional Did Not Arrive',
  'Customer Unavailable / Dispute',
  'Misconduct or Inappropriate Behaviour',
  'Damage to Property',
  'Payment Dispute',
  'Safety Concern',
  'Verification or Identity Concern',
  'Platform Technical Issue',
  'Other',
] as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const COMPLAINT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type ComplaintSeverity = (typeof COMPLAINT_SEVERITIES)[number];

export const COMPLAINT_STATUSES = [
  'SUBMITTED',
  'ACKNOWLEDGED',
  'UNDER_REVIEW',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_PROFESSIONAL',
  'ACTION_REQUIRED',
  'RESOLVED',
  'REJECTED',
  'APPEALED',
  'CLOSED',
] as const;
export type CanonicalComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const ACTIVE_COMPLAINT_STATUSES = new Set<string>([
  'SUBMITTED',
  'ACKNOWLEDGED',
  'UNDER_REVIEW',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_PROFESSIONAL',
  'ACTION_REQUIRED',
  'APPEALED',
  'OPEN',
  'PRO_RESPONDED',
]);

export const COMPLAINT_ALLOWED_TRANSITIONS: Record<CanonicalComplaintStatus, CanonicalComplaintStatus[]> = {
  SUBMITTED: ['ACKNOWLEDGED', 'UNDER_REVIEW', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_PROFESSIONAL', 'ACTION_REQUIRED', 'REJECTED'],
  ACKNOWLEDGED: ['UNDER_REVIEW', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_PROFESSIONAL', 'ACTION_REQUIRED', 'RESOLVED', 'REJECTED'],
  UNDER_REVIEW: ['WAITING_FOR_CUSTOMER', 'WAITING_FOR_PROFESSIONAL', 'ACTION_REQUIRED', 'RESOLVED', 'REJECTED'],
  WAITING_FOR_CUSTOMER: ['UNDER_REVIEW', 'ACTION_REQUIRED', 'RESOLVED', 'REJECTED'],
  WAITING_FOR_PROFESSIONAL: ['UNDER_REVIEW', 'ACTION_REQUIRED', 'RESOLVED', 'REJECTED'],
  ACTION_REQUIRED: ['UNDER_REVIEW', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_PROFESSIONAL', 'RESOLVED', 'REJECTED'],
  RESOLVED: ['APPEALED', 'CLOSED'],
  REJECTED: ['APPEALED', 'CLOSED'],
  APPEALED: ['UNDER_REVIEW', 'RESOLVED', 'REJECTED', 'CLOSED'],
  CLOSED: [],
};

export type ComplaintAuditAction =
  | 'COMPLAINT_SUBMITTED'
  | 'COMPLAINT_ACKNOWLEDGED'
  | 'COMPLAINT_STATUS_CHANGED'
  | 'COMPLAINT_EVIDENCE_ADDED'
  | 'COMPLAINT_RESOLVED'
  | 'COMPLAINT_REJECTED'
  | 'COMPLAINT_APPEALED'
  | 'COMPLAINT_CLOSED';

export interface StoredComplaintMessage {
  id: string;
  complaintId: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  visibility: 'PARTICIPANTS' | 'INTERNAL_ADMIN';
  body: string;
  createdAt: string;
}

export interface StoredComplaintEvidence {
  id: string;
  complaintId: string;
  uploaderId: string;
  uploaderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  fileName: string;
  mediaType: 'image' | 'video' | 'document';
  cloudinaryPublicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
  note?: string;
  createdAt: string;
}

export interface StoredComplaintTimelineEntry {
  at: string;
  actorId: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  action: ComplaintAuditAction | 'MESSAGE_ADDED';
  fromStatus?: string;
  toStatus?: string;
  note: string;
}

export interface StoredComplaint {
  id: string; // DUR-CMP-YYYY-NNNNNN
  requestId: string;
  repairId: string;
  raisedBy: string;
  raisedByName: string;
  raisedByRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  againstProId: string;
  againstProName: string;
  customerUid: string;
  assignedProId: string;
  category: ComplaintCategory;
  subject: string;
  reason: string; // alias for legacy readers
  details: string;
  severity: ComplaintSeverity;
  priorityReview: boolean;
  preferredContactMethod: 'IN_APP' | 'EMAIL' | 'PHONE';
  consentGiven: boolean;
  status: CanonicalComplaintStatus;
  proResponse?: string;
  adminNotes?: string; // NEVER returned to non-admin roles
  assignedReviewer?: string; // Stored in complaintGovernance sidecar; NEVER returned to non-admin roles
  resolutionNote?: string;
  rejectionReason?: string;
  appealReason?: string;
  appealEligible: boolean;
  appealedAt?: string;
  nextExpectedAction: string;
  legalHold: boolean;
  evidenceCount: number;
  auditHistory: StoredComplaintTimelineEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ComplaintBookingLookup {
  id: string;
  repairId: string;
  userId: string;
  assignedProId: string | null;
  assignedProName: string | null;
}

export interface ComplaintTxContext {
  nextComplaintId(year: number): Promise<string>;
  getBooking(requestIdOrRepairId: string): Promise<ComplaintBookingLookup | null>;
  getComplaint(complaintId: string): Promise<StoredComplaint | null>;
  saveComplaint(complaint: StoredComplaint): Promise<void>;
  updateRepairCardComplaintRef(repairId: string, complaintId: string, resolutionSummary?: string): Promise<void>;
  appendMessage(message: StoredComplaintMessage): Promise<void>;
  appendEvidence(evidence: StoredComplaintEvidence): Promise<void>;
  appendAuditEvent(event: {
    id: string;
    actorId: string;
    actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
    action: ComplaintAuditAction;
    targetType: 'COMPLAINT';
    targetId: string;
    summary: string;
    createdAt: string;
  }): Promise<void>;
}

export interface ComplaintStore {
  readonly mode: 'FIRESTORE_ADMIN' | 'INJECTED_MOCK';
  runAtomic<T>(fn: (tx: ComplaintTxContext) => Promise<T>): Promise<T>;
  listComplaints(filters: {
    viewerUid: string;
    viewerRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
    status?: string;
    category?: string;
    severity?: string;
    fromDate?: string;
    toDate?: string;
    repairId?: string;
    limit?: number;
  }): Promise<StoredComplaint[]>;
  getMessages(complaintId: string, includeInternal: boolean): Promise<StoredComplaintMessage[]>;
  getEvidence(complaintId: string): Promise<StoredComplaintEvidence[]>;
  hasActiveComplaintForRepair(repairId: string): Promise<boolean>;
}

export class ComplaintStoreUnavailableError extends Error {
  constructor(message = 'COMPLAINT_STORE_UNAVAILABLE') {
    super(message);
    this.name = 'ComplaintStoreUnavailableError';
  }
}

let testComplaintStore: ComplaintStore | null = null;

export function setTestComplaintStore(store: ComplaintStore | null): void {
  if (store !== null && process.env.NODE_ENV === 'production') {
    throw new Error('TEST_COMPLAINT_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  testComplaintStore = store;
}

function formatComplaintId(year: number, seq: number): string {
  return `DUR-CMP-${year}-${String(seq).padStart(6, '0')}`;
}

function newAuditId(): string {
  return `aud_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

function createFirestoreComplaintStore(): ComplaintStore {
  return {
    mode: 'FIRESTORE_ADMIN',
    async runAtomic<T>(fn: (tx: ComplaintTxContext) => Promise<T>): Promise<T> {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getAdminFirestore();
      } catch (err) {
        throw new ComplaintStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }
      try {
        return await db.runTransaction(async (fTx) => {
          const ctx: ComplaintTxContext = {
            async nextComplaintId(year: number) {
              const counterRef = db.collection('counters').doc(`complaints_${year}`);
              const snap = await fTx.get(counterRef);
              const current = snap.exists ? Number(snap.data()?.seq || 0) : 0;
              const next = current + 1;
              fTx.set(counterRef, { seq: next, year, updatedAt: new Date() }, { merge: true });
              return formatComplaintId(year, next);
            },
            async getBooking(requestIdOrRepairId: string) {
              const direct = await fTx.get(db.collection('serviceRequests').doc(requestIdOrRepairId));
              if (direct.exists) {
                const d = direct.data() || {};
                return {
                  id: direct.id,
                  repairId: String(d.repairId || direct.id),
                  userId: String(d.userId || ''),
                  assignedProId: d.assignedProId ? String(d.assignedProId) : null,
                  assignedProName: d.assignedProName ? String(d.assignedProName) : null,
                };
              }
              const qSnap = await fTx.get(
                db.collection('serviceRequests').where('repairId', '==', requestIdOrRepairId).limit(1)
              );
              if (qSnap.empty) return null;
              const doc = qSnap.docs[0];
              const d = doc.data() || {};
              return {
                id: doc.id,
                repairId: String(d.repairId || doc.id),
                userId: String(d.userId || ''),
                assignedProId: d.assignedProId ? String(d.assignedProId) : null,
                assignedProName: d.assignedProName ? String(d.assignedProName) : null,
              };
            },
            async getComplaint(complaintId: string) {
              const snap = await fTx.get(db.collection('complaints').doc(complaintId));
              if (!snap.exists) return null;
              return snap.data() as StoredComplaint;
            },
            async saveComplaint(complaint: StoredComplaint) {
              fTx.set(db.collection('complaints').doc(complaint.id), complaint);
            },
            async updateRepairCardComplaintRef(repairId: string, complaintId: string, resolutionSummary?: string) {
              const ref = db.collection('repairCards').doc(repairId);
              const snap = await fTx.get(ref);
              if (!snap.exists) return;
              const patch: Record<string, unknown> = {
                complaintRef: complaintId,
                updatedAt: new Date(),
              };
              if (resolutionSummary !== undefined) {
                patch.complaintResolution = resolutionSummary.slice(0, 500);
              }
              fTx.update(ref, patch);
            },
            async appendMessage(message: StoredComplaintMessage) {
              fTx.set(
                db.collection('complaints').doc(message.complaintId).collection('messages').doc(message.id),
                message
              );
            },
            async appendEvidence(evidence: StoredComplaintEvidence) {
              fTx.set(
                db.collection('complaints').doc(evidence.complaintId).collection('evidence').doc(evidence.id),
                evidence
              );
            },
            async appendAuditEvent(event) {
              fTx.set(db.collection('auditLogs').doc(event.id), {
                ...event,
                createdAt: new Date(),
              });
            },
          };
          return fn(ctx);
        });
      } catch (err) {
        if (err instanceof ComplaintStoreUnavailableError) throw err;
        throw new ComplaintStoreUnavailableError(err instanceof Error ? err.message : 'FIRESTORE_TX_FAILED');
      }
    },

    async listComplaints(filters) {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getAdminFirestore();
      } catch (err) {
        throw new ComplaintStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }
      try {
        const cap = Math.min(Math.max(filters.limit ?? 50, 1), 100);
        let q: FirebaseFirestore.Query = db.collection('complaints');
        if (filters.viewerRole === 'USER') {
          q = q.where('customerUid', '==', filters.viewerUid);
        } else if (filters.viewerRole === 'SERVICE_PROFESSIONAL') {
          q = q.where('assignedProId', '==', filters.viewerUid);
        }
        if (filters.status) q = q.where('status', '==', filters.status);
        if (filters.category) q = q.where('category', '==', filters.category);
        if (filters.severity) q = q.where('severity', '==', filters.severity);
        if (filters.repairId) q = q.where('repairId', '==', filters.repairId);
        const snap = await q.limit(cap).get();
        let list = snap.docs.map((d) => d.data() as StoredComplaint);
        if (filters.fromDate) {
          const fromMs = Date.parse(filters.fromDate);
          if (Number.isFinite(fromMs)) list = list.filter((c) => Date.parse(c.createdAt) >= fromMs);
        }
        if (filters.toDate) {
          const toMs = Date.parse(filters.toDate);
          if (Number.isFinite(toMs)) list = list.filter((c) => Date.parse(c.createdAt) <= toMs);
        }
        return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      } catch (err) {
        throw new ComplaintStoreUnavailableError(err instanceof Error ? err.message : 'FIRESTORE_QUERY_FAILED');
      }
    },

    async getMessages(complaintId, includeInternal) {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getAdminFirestore();
      } catch (err) {
        throw new ComplaintStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }
      const snap = await db
        .collection('complaints')
        .doc(complaintId)
        .collection('messages')
        .limit(100)
        .get();
      return snap.docs
        .map((d) => d.data() as StoredComplaintMessage)
        .filter((m) => includeInternal || m.visibility === 'PARTICIPANTS')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async getEvidence(complaintId) {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getAdminFirestore();
      } catch (err) {
        throw new ComplaintStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }
      const snap = await db
        .collection('complaints')
        .doc(complaintId)
        .collection('evidence')
        .limit(50)
        .get();
      return snap.docs
        .map((d) => d.data() as StoredComplaintEvidence)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async hasActiveComplaintForRepair(repairId: string) {
      try {
        const db = getAdminFirestore();
        const heldSnap = await db
          .collection('complaints')
          .where('repairId', '==', repairId)
          .where('legalHold', '==', true)
          .limit(1)
          .get();
        if (!heldSnap.empty) return true;
        const snap = await db.collection('complaints').where('repairId', '==', repairId).limit(50).get();
        return snap.docs.some((d) => {
          const data = d.data() || {};
          return Boolean(data.legalHold) || ACTIVE_COMPLAINT_STATUSES.has(String(data.status || ''));
        });
      } catch {
        return true; // Fail closed: preserve media if unable to check legal hold
      }
    },
  };
}

export function getActiveComplaintStore(): ComplaintStore {
  return testComplaintStore ?? createFirestoreComplaintStore();
}

/**
 * Redacts accidental personal emails or UID-like tokens from reviewer team labels
 * before storing or returning them over admin APIs.
 */
export function sanitizeReviewerLabel(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]')
    .replace(/\b[A-Za-z0-9]{24,}\b/g, '[redacted-id]')
    .slice(0, 80);
}

export function sanitizeComplaintForViewer(
  c: StoredComplaint,
  viewerRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN'
): Omit<StoredComplaint, 'adminNotes' | 'assignedReviewer'> & {
  adminNotes?: string;
  assignedReviewer?: string;
} {
  if (viewerRole === 'ADMIN') {
    const cleanReviewer = sanitizeReviewerLabel(c.assignedReviewer);
    return {
      ...c,
      ...(cleanReviewer ? { assignedReviewer: cleanReviewer } : {}),
    };
  }
  const { adminNotes: _redactedNotes, assignedReviewer: _redactedReviewer, ...rest } = c;
  void _redactedNotes;
  void _redactedReviewer;
  return rest;
}

export function isComplaintParticipant(
  c: StoredComplaint,
  uid: string,
  role: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN'
): boolean {
  if (role === 'ADMIN') return true;
  if (c.raisedBy === uid) return true;
  if (role === 'USER' && c.customerUid === uid) return true;
  if (role === 'SERVICE_PROFESSIONAL' && c.assignedProId === uid) return true;
  return false;
}

export async function createComplaintRecord(params: {
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  requestId: string;
  repairId: string;
  category: ComplaintCategory;
  subject: string;
  details: string;
  severity: ComplaintSeverity;
  preferredContactMethod: 'IN_APP' | 'EMAIL' | 'PHONE';
  consentGiven: boolean;
  evidence?: Array<{
    fileName: string;
    mediaType: 'image' | 'video' | 'document';
    cloudinaryPublicId?: string;
    resourceType?: 'image' | 'video' | 'raw';
    note?: string;
  }>;
  now?: Date;
  store?: ComplaintStore;
}): Promise<{ ok: boolean; statusCode: number; code: string; message: string; complaint?: StoredComplaint }> {
  if (!params.consentGiven) {
    return {
      ok: false,
      statusCode: 400,
      code: 'CONSENT_REQUIRED',
      message: 'Please acknowledge the complaint handling consent checkbox before submitting.',
    };
  }
  if (!COMPLAINT_CATEGORIES.includes(params.category)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_CATEGORY',
      message: 'Please choose a valid complaint category.',
    };
  }
  const subject = params.subject.trim().slice(0, 200);
  const details = params.details.trim().slice(0, 3000);
  if (subject.length < 4 || details.length < 10) {
    return {
      ok: false,
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Please provide a clear subject (min 4 chars) and detailed description (min 10 chars).',
    };
  }

  const safeEvidence = (params.evidence || []).slice(0, 5);

  const store = params.store ?? getActiveComplaintStore();
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const year = now.getUTCFullYear();

  try {
    return await store.runAtomic(async (tx) => {
      let customerUid = params.actorRole === 'USER' ? params.actorUid : '';
      let assignedProId = params.actorRole === 'SERVICE_PROFESSIONAL' ? params.actorUid : '';
      let assignedProName = params.actorRole === 'SERVICE_PROFESSIONAL' ? params.actorName : 'Service Professional';
      const rawRepairId = params.repairId.trim().slice(0, 64);
      const rawRequestId = params.requestId.trim().slice(0, 80);
      const isGeneral =
        (!rawRequestId || rawRequestId === 'general') &&
        (!rawRepairId || rawRepairId === 'GENERAL');

      let repairId = isGeneral ? 'GENERAL' : rawRepairId || 'GENERAL';
      let requestId = isGeneral ? 'general' : rawRequestId || 'general';

      if (!isGeneral) {
        const lookupKey = rawRequestId && rawRequestId !== 'general' ? rawRequestId : rawRepairId;
        const booking = await tx.getBooking(lookupKey);
        if (!booking) {
          return {
            ok: false,
            statusCode: 404,
            code: 'BOOKING_NOT_FOUND',
            message: 'Referenced booking was not found.',
          };
        }
        // Verify requester belongs to this booking unless admin
        if (
          params.actorRole !== 'ADMIN' &&
          booking.userId !== params.actorUid &&
          booking.assignedProId !== params.actorUid
        ) {
          return {
            ok: false,
            statusCode: 403,
            code: 'BOOKING_ACCESS_DENIED',
            message: 'You can only raise a complaint for your own bookings.',
          };
        }
        requestId = booking.id;
        repairId = booking.repairId;
        customerUid = booking.userId;
        assignedProId = booking.assignedProId || '';
        assignedProName = booking.assignedProName || 'Service Professional';
      }

      // Validate Cloudinary publicIds strictly against the resolved canonical repairId
      for (const ev of safeEvidence) {
        if (ev.cloudinaryPublicId) {
          if (repairId === 'GENERAL') {
            return {
              ok: false,
              statusCode: 400,
              code: 'BOOKING_REQUIRED_FOR_MEDIA_EVIDENCE',
              message: 'Booking media evidence can only be attached to a booking-linked complaint.',
            };
          }
          const check = validateCloudinaryPublicId(ev.cloudinaryPublicId, repairId);
          if (!check.valid) {
            return {
              ok: false,
              statusCode: check.statusCode,
              code: check.code,
              message: check.message,
            };
          }
        }
      }

      const id = await tx.nextComplaintId(year);
      const priorityReview =
        params.severity === 'CRITICAL' ||
        params.severity === 'HIGH' ||
        params.category === 'Safety Concern' ||
        params.category === 'Misconduct or Inappropriate Behaviour';

      const complaint: StoredComplaint = {
        id,
        requestId,
        repairId,
        raisedBy: params.actorUid,
        raisedByName: params.actorName.slice(0, 120),
        raisedByRole: params.actorRole,
        againstProId: assignedProId || 'platform',
        againstProName: assignedProName,
        customerUid,
        assignedProId,
        category: params.category,
        subject,
        reason: subject,
        details,
        severity: params.severity,
        priorityReview,
        preferredContactMethod: params.preferredContactMethod,
        consentGiven: true,
        status: 'SUBMITTED',
        appealEligible: false,
        nextExpectedAction: priorityReview
          ? 'Flagged for priority manual review by support team. No automated account penalty has been applied.'
          : 'Awaiting acknowledgement and evidence-based review by support team.',
        legalHold: true,
        evidenceCount: safeEvidence.length,
        auditHistory: [
          {
            at: nowIso,
            actorId: params.actorUid,
            actorRole: params.actorRole,
            action: 'COMPLAINT_SUBMITTED',
            toStatus: 'SUBMITTED',
            note: `Complaint ${id} submitted under "${params.category}" (${params.severity}).`,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await tx.saveComplaint(complaint);

      for (const ev of safeEvidence) {
        const evId = `cev_${crypto.randomBytes(6).toString('hex')}`;
        await tx.appendEvidence({
          id: evId,
          complaintId: id,
          uploaderId: params.actorUid,
          uploaderRole: params.actorRole,
          fileName: ev.fileName.replace(/[^\w.\- ]/g, '_').slice(0, 120),
          mediaType: ev.mediaType,
          cloudinaryPublicId: ev.cloudinaryPublicId,
          resourceType: ev.resourceType,
          note: ev.note?.slice(0, 300),
          createdAt: nowIso,
        });
      }

      if (repairId !== 'GENERAL') {
        await tx.updateRepairCardComplaintRef(repairId, id);
      }

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: params.actorUid,
        actorRole: params.actorRole,
        action: 'COMPLAINT_SUBMITTED',
        targetType: 'COMPLAINT',
        targetId: id,
        summary: `Complaint ${id} raised on ${repairId} (${params.category}, severity=${params.severity}${priorityReview ? ', priority-review' : ''}).`,
        createdAt: nowIso,
      });

      logSecurityEvent({
        level: 'INFO',
        code: 'COMPLAINT_SUBMITTED',
        meta: {
          complaintId: id,
          repairId,
          category: params.category,
          severity: params.severity,
          priorityReview,
        },
      });

      return {
        ok: true,
        statusCode: 201,
        code: 'COMPLAINT_SUBMITTED',
        message: 'Complaint submitted and logged as an official trackable record.',
        complaint,
      };
    });
  } catch (err) {
    if (err instanceof ComplaintStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'COMPLAINT_STORE_UNAVAILABLE',
        message: 'Complaint service is temporarily unavailable.',
      };
    }
    throw err;
  }
}

export async function addComplaintMessage(params: {
  complaintId: string;
  actorUid: string;
  actorName: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  body: string;
  internalOnly?: boolean;
  now?: Date;
  store?: ComplaintStore;
}): Promise<{ ok: boolean; statusCode: number; code: string; message: string; entry?: StoredComplaintMessage }> {
  const cleanBody = params.body.trim().slice(0, 2000);
  if (!cleanBody) {
    return { ok: false, statusCode: 400, code: 'EMPTY_MESSAGE', message: 'Message body cannot be empty.' };
  }
  const store = params.store ?? getActiveComplaintStore();
  const nowIso = (params.now ?? new Date()).toISOString();

  try {
    return await store.runAtomic(async (tx) => {
      const existing = await tx.getComplaint(params.complaintId);
      if (!existing) {
        return { ok: false, statusCode: 404, code: 'COMPLAINT_NOT_FOUND', message: 'Complaint not found.' };
      }
      if (!isComplaintParticipant(existing, params.actorUid, params.actorRole)) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'You are not authorized to access this complaint.' };
      }
      if (existing.status === 'CLOSED' && params.actorRole !== 'ADMIN') {
        return { ok: false, statusCode: 409, code: 'COMPLAINT_CLOSED', message: 'This complaint is closed and no longer accepts new responses.' };
      }

      const visibility: 'PARTICIPANTS' | 'INTERNAL_ADMIN' =
        params.actorRole === 'ADMIN' && params.internalOnly ? 'INTERNAL_ADMIN' : 'PARTICIPANTS';

      const msg: StoredComplaintMessage = {
        id: `cmsg_${crypto.randomBytes(6).toString('hex')}`,
        complaintId: existing.id,
        senderId: params.actorUid,
        senderName: params.actorName.slice(0, 120),
        senderRole: params.actorRole,
        visibility,
        body: cleanBody,
        createdAt: nowIso,
      };
      await tx.appendMessage(msg);

      const patch: StoredComplaint = {
        ...existing,
        updatedAt: nowIso,
        ...(params.actorRole === 'SERVICE_PROFESSIONAL' ? { proResponse: cleanBody } : {}),
        ...(params.actorRole === 'ADMIN' && params.internalOnly
          ? { adminNotes: cleanBody.slice(0, 1500) }
          : {}),
        auditHistory: [
          ...existing.auditHistory,
          {
            at: nowIso,
            actorId: params.actorUid,
            actorRole: params.actorRole,
            action: 'MESSAGE_ADDED',
            note:
              visibility === 'INTERNAL_ADMIN'
                ? 'Internal admin note recorded.'
                : `${params.actorRole} added a response to the complaint.`,
          },
        ],
      };
      await tx.saveComplaint(patch);

      return {
        ok: true,
        statusCode: 201,
        code: 'MESSAGE_ADDED',
        message: 'Response recorded.',
        entry: msg,
      };
    });
  } catch (err) {
    if (err instanceof ComplaintStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'COMPLAINT_STORE_UNAVAILABLE', message: 'Complaint service unavailable.' };
    }
    throw err;
  }
}

export async function addComplaintEvidence(params: {
  complaintId: string;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  fileName: string;
  mediaType: 'image' | 'video' | 'document';
  cloudinaryPublicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
  note?: string;
  now?: Date;
  store?: ComplaintStore;
}): Promise<{ ok: boolean; statusCode: number; code: string; message: string; evidence?: StoredComplaintEvidence }> {
  const store = params.store ?? getActiveComplaintStore();
  const nowIso = (params.now ?? new Date()).toISOString();

  try {
    return await store.runAtomic(async (tx) => {
      const existing = await tx.getComplaint(params.complaintId);
      if (!existing) {
        return { ok: false, statusCode: 404, code: 'COMPLAINT_NOT_FOUND', message: 'Complaint not found.' };
      }
      if (!isComplaintParticipant(existing, params.actorUid, params.actorRole)) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'You are not authorized to attach evidence to this complaint.' };
      }
      if (existing.status === 'CLOSED' && params.actorRole !== 'ADMIN') {
        return { ok: false, statusCode: 409, code: 'COMPLAINT_CLOSED', message: 'Closed complaints do not accept additional evidence.' };
      }
      if (params.cloudinaryPublicId) {
        if (existing.repairId === 'GENERAL') {
          return {
            ok: false,
            statusCode: 400,
            code: 'BOOKING_REQUIRED_FOR_MEDIA_EVIDENCE',
            message: 'Booking media evidence can only be attached to a booking-linked complaint.',
          };
        }
        const check = validateCloudinaryPublicId(params.cloudinaryPublicId, existing.repairId);
        if (!check.valid) {
          return { ok: false, statusCode: check.statusCode, code: check.code, message: check.message };
        }
      }

      const ev: StoredComplaintEvidence = {
        id: `cev_${crypto.randomBytes(6).toString('hex')}`,
        complaintId: existing.id,
        uploaderId: params.actorUid,
        uploaderRole: params.actorRole,
        fileName: params.fileName.replace(/[^\w.\- ]/g, '_').slice(0, 120),
        mediaType: params.mediaType,
        cloudinaryPublicId: params.cloudinaryPublicId,
        resourceType: params.resourceType,
        note: params.note?.slice(0, 300),
        createdAt: nowIso,
      };
      await tx.appendEvidence(ev);
      await tx.saveComplaint({
        ...existing,
        evidenceCount: (existing.evidenceCount || 0) + 1,
        updatedAt: nowIso,
        auditHistory: [
          ...existing.auditHistory,
          {
            at: nowIso,
            actorId: params.actorUid,
            actorRole: params.actorRole,
            action: 'COMPLAINT_EVIDENCE_ADDED',
            note: `Supporting ${params.mediaType} evidence attached by ${params.actorRole}.`,
          },
        ],
      });
      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: params.actorUid,
        actorRole: params.actorRole,
        action: 'COMPLAINT_EVIDENCE_ADDED',
        targetType: 'COMPLAINT',
        targetId: existing.id,
        summary: `Additional ${params.mediaType} evidence added to ${existing.id}.`,
        createdAt: nowIso,
      });

      return {
        ok: true,
        statusCode: 201,
        code: 'COMPLAINT_EVIDENCE_ADDED',
        message: 'Supporting evidence attached.',
        evidence: ev,
      };
    });
  } catch (err) {
    if (err instanceof ComplaintStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'COMPLAINT_STORE_UNAVAILABLE', message: 'Complaint service unavailable.' };
    }
    throw err;
  }
}

export async function transitionComplaintStatus(params: {
  complaintId: string;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  nextStatus: CanonicalComplaintStatus;
  reason?: string;
  adminNotes?: string;
  now?: Date;
  store?: ComplaintStore;
}): Promise<{ ok: boolean; statusCode: number; code: string; message: string; complaint?: StoredComplaint }> {
  if (!COMPLAINT_STATUSES.includes(params.nextStatus)) {
    return { ok: false, statusCode: 400, code: 'INVALID_STATUS', message: 'Unsupported complaint status.' };
  }

  const store = params.store ?? getActiveComplaintStore();
  const nowIso = (params.now ?? new Date()).toISOString();

  try {
    return await store.runAtomic(async (tx) => {
      const existing = await tx.getComplaint(params.complaintId);
      if (!existing) {
        return { ok: false, statusCode: 404, code: 'COMPLAINT_NOT_FOUND', message: 'Complaint not found.' };
      }

      if (!isComplaintParticipant(existing, params.actorUid, params.actorRole)) {
        return { ok: false, statusCode: 403, code: 'ACCESS_DENIED', message: 'Access denied.' };
      }

      // Role gating: participants may ONLY trigger APPEALED on eligible RESOLVED/REJECTED complaints.
      if (params.actorRole !== 'ADMIN') {
        if (params.nextStatus !== 'APPEALED') {
          return {
            ok: false,
            statusCode: 403,
            code: 'ADMIN_ONLY_TRANSITION',
            message: 'Only authorized administrators may update complaint workflow status.',
          };
        }
        if (existing.status !== 'RESOLVED' && existing.status !== 'REJECTED') {
          return {
            ok: false,
            statusCode: 409,
            code: 'APPEAL_NOT_ELIGIBLE',
            message: 'Only resolved or rejected complaints can be appealed.',
          };
        }
      }

      const allowedTargets = COMPLAINT_ALLOWED_TRANSITIONS[existing.status] || [];
      if (!allowedTargets.includes(params.nextStatus)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'INVALID_TRANSITION',
          message: `Cannot move complaint from ${existing.status} to ${params.nextStatus}.`,
        };
      }

      const cleanReason = (params.reason || '').trim().slice(0, 1500);
      if (
        (params.nextStatus === 'RESOLVED' || params.nextStatus === 'REJECTED' || params.nextStatus === 'APPEALED') &&
        cleanReason.length < 5
      ) {
        return {
          ok: false,
          statusCode: 400,
          code: 'REASON_REQUIRED',
          message: 'Please provide a clear reason (minimum 5 characters) for this decision.',
        };
      }

      let action: ComplaintAuditAction = 'COMPLAINT_STATUS_CHANGED';
      if (params.nextStatus === 'ACKNOWLEDGED') action = 'COMPLAINT_ACKNOWLEDGED';
      else if (params.nextStatus === 'RESOLVED') action = 'COMPLAINT_RESOLVED';
      else if (params.nextStatus === 'REJECTED') action = 'COMPLAINT_REJECTED';
      else if (params.nextStatus === 'APPEALED') action = 'COMPLAINT_APPEALED';
      else if (params.nextStatus === 'CLOSED') action = 'COMPLAINT_CLOSED';

      const nextExpectedActionMap: Record<CanonicalComplaintStatus, string> = {
        SUBMITTED: 'Awaiting acknowledgement by support team.',
        ACKNOWLEDGED: 'Queued for evidence-based review.',
        UNDER_REVIEW: 'Support team is reviewing records from both parties.',
        WAITING_FOR_CUSTOMER: 'Waiting for additional information from the customer.',
        WAITING_FOR_PROFESSIONAL: 'Waiting for response from the assigned professional.',
        ACTION_REQUIRED: 'Action required by support team or participant.',
        RESOLVED: 'Resolution recorded. Eligible for appeal if you disagree with the outcome.',
        REJECTED: 'Complaint closed as not substantiated with documented reason. Eligible for appeal.',
        APPEALED: 'Appeal recorded and queued for secondary review.',
        CLOSED: 'Case closed. Retained per compliance schedule.',
      };

      const updated: StoredComplaint = {
        ...existing,
        status: params.nextStatus,
        appealEligible: params.nextStatus === 'RESOLVED' || params.nextStatus === 'REJECTED',
        legalHold: params.nextStatus !== 'CLOSED',
        nextExpectedAction: nextExpectedActionMap[params.nextStatus],
        ...(params.nextStatus === 'RESOLVED' ? { resolutionNote: cleanReason } : {}),
        ...(params.nextStatus === 'REJECTED' ? { rejectionReason: cleanReason } : {}),
        ...(params.nextStatus === 'APPEALED' ? { appealReason: cleanReason, appealedAt: nowIso } : {}),
        ...(params.actorRole === 'ADMIN' && params.adminNotes !== undefined
          ? { adminNotes: params.adminNotes.trim().slice(0, 1500) }
          : {}),
        updatedAt: nowIso,
        auditHistory: [
          ...existing.auditHistory,
          {
            at: nowIso,
            actorId: params.actorUid,
            actorRole: params.actorRole,
            action,
            fromStatus: existing.status,
            toStatus: params.nextStatus,
            note: cleanReason || `Status changed from ${existing.status} to ${params.nextStatus}.`,
          },
        ],
      };

      await tx.saveComplaint(updated);

      if (existing.repairId !== 'GENERAL' && (params.nextStatus === 'RESOLVED' || params.nextStatus === 'REJECTED' || params.nextStatus === 'CLOSED')) {
        const resSummary =
          params.nextStatus === 'RESOLVED'
            ? `Resolved: ${cleanReason}`
            : params.nextStatus === 'REJECTED'
              ? `Rejected: ${cleanReason}`
              : updated.resolutionNote || updated.rejectionReason || 'Closed';
        await tx.updateRepairCardComplaintRef(existing.repairId, existing.id, resSummary);
      }

      await tx.appendAuditEvent({
        id: newAuditId(),
        actorId: params.actorUid,
        actorRole: params.actorRole,
        action,
        targetType: 'COMPLAINT',
        targetId: existing.id,
        summary: `Complaint ${existing.id} transitioned ${existing.status} -> ${params.nextStatus}.`,
        createdAt: nowIso,
      });

      logSecurityEvent({
        level: 'INFO',
        code: action,
        meta: {
          complaintId: existing.id,
          fromStatus: existing.status,
          toStatus: params.nextStatus,
          actorRole: params.actorRole,
        },
      });

      return {
        ok: true,
        statusCode: 200,
        code: action,
        message: `Complaint updated to ${params.nextStatus}.`,
        complaint: updated,
      };
    });
  } catch (err) {
    if (err instanceof ComplaintStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'COMPLAINT_STORE_UNAVAILABLE', message: 'Complaint service unavailable.' };
    }
    throw err;
  }
}

export async function hasActiveComplaintLegalHold(
  repairId: string,
  store?: ComplaintStore
): Promise<boolean> {
  const active = store ?? getActiveComplaintStore();
  return active.hasActiveComplaintForRepair(repairId);
}
