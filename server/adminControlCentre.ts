/**
 * Server-Authoritative DURUSTO Admin Control Centre Engine (Mission 04.3).
 *
 * Security & Starter Tier invariants:
 * - Preserves billing-free `ADMIN_AUTH_MODE=uid_allowlist_only` authorization:
 *   every route calling this module MUST already enforce `verifyFirebaseIdToken`,
 *   `requireDeveloperAdmin`, and (for mutations) `requireRecentAuth()`.
 * - Never trusts client roles, UIDs, emails, request-body actors, or localStorage.
 * - Never hardcodes UIDs, emails, credentials, or fake operational statistics.
 * - When Firestore Admin IAM is unavailable on Google-hosted Starter Tier projects,
 *   every Firestore-backed read/write fails closed (`503 DATA_STORE_UNAVAILABLE` with
 *   `dataState: 'DATABASE_UNAVAILABLE'` and `blocker: 'STARTER_TIER_NO_IAM'`) rather
 *   than inventing zeroes or weakening `firestore.rules`.
 * - Strictly minimizes personal data:
 *   - Professionals: never exposes Aadhaar/PAN numbers, residential addresses, or private URLs.
 *   - Customers: never exposes street addresses, coordinates, tokens, or passwords.
 *   - Bookings: never exposes private customer addresses or exact lat/lng.
 *   - Analytics: coarse state/city/PIN-3 demand only; CSV export neutralizes formula injection.
 * - Sensitive mutations enforce idempotency keys, mandatory reason, state-machine integrity,
 *   and append-only audit events.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { INDIAN_LANGUAGE_REGISTRY } from '../src/data/languageRegistry';
import { getAdminFirestore } from './authority';
import {
  ACTIVE_COMPLAINT_STATUSES,
  COMPLAINT_STATUSES,
  getActiveComplaintStore,
  sanitizeReviewerLabel,
  type StoredComplaint,
} from './complaints';
import {
  getRecentRuntimeEvents,
  getRuntimeEventSummary,
  logSecurityEvent,
} from './security';

export type AdminDataState =
  | 'OK'
  | 'EMPTY'
  | 'DATABASE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'NOT_CONFIGURED';

export type AdminDateRangeKey = '7d' | '30d' | '90d' | 'all';

export interface AdminProSummary {
  uid: string;
  displayName: string;
  primaryCategory: string;
  secondaryCategories: string[];
  locality: string;
  state: string;
  yearsExperience: number;
  verificationStatus: string;
  isEligible: boolean;
  availability: string;
  suspended: boolean;
  deactivated: boolean;
  documentsCount: number;
  documents: Array<{
    id: string;
    label: string;
    type: string;
    status: string;
    referenceLast4?: string;
    reviewerNote?: string;
  }>;
  policeCheckStatus: string;
  reviewNotes?: string;
  verificationHistory: Array<{
    at: string;
    actorUid: string;
    action: string;
    fromStatus: string;
    toStatus: string;
    reason: string;
  }>;
  completedJobs: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCustomerSummary {
  uid: string;
  displayName: string;
  maskedEmail: string;
  maskedMobile: string;
  locality: string;
  state: string;
  accountStatus: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED' | 'DEACTIVATED' | 'DELETED';
  emailVerified: boolean;
  termsAcceptedVersion?: string;
  bookingCount: number;
  complaintCount: number;
  internalNotes: Array<{ at: string; actorUid: string; note: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface AdminBookingSummary {
  id: string;
  repairId: string;
  userId: string;
  userName: string;
  assignedProId: string | null;
  assignedProName: string | null;
  categoryId: string;
  subcategory: string;
  coarseLocality: string;
  coarsePinPrefix: string;
  status: string;
  visitCharge: number;
  slotVersion: number;
  agreementVersion: number;
  userConfirmed: boolean;
  proConfirmed: boolean;
  hasActiveScheduleLock: boolean;
  proposalCount: number;
  disputeComplaintId: string | null;
  disputeStatus: string | null;
  adminHold: boolean;
  adminHoldReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  cancelledAt?: string;
}

export interface AdminAuditEntry {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  requestId?: string;
  createdAt: string;
  source: 'FIRESTORE_AUDIT_LOG' | 'RUNTIME_PROCESS_BUFFER';
}

export interface AdminTaxonomyOverride {
  categoryId: string;
  pilotActive: boolean;
  shortDesc: string;
  version: number;
  updatedAt: string;
  updatedBy: string;
  reason: string;
}

export interface AdminTaxonomyCategory {
  id: string;
  phase: 1 | 2 | 3 | 4;
  nameEn: string;
  shortDesc: string;
  subcategories: string[];
  subcategoryCount: number;
  requiresLicense: boolean;
  requiresPoliceCheck: boolean;
  pilotActive: boolean;
  version: number;
  overrideUpdatedAt?: string;
}

export interface AdminDataStore {
  readonly mode: 'FIRESTORE_ADMIN' | 'INJECTED_MOCK';
  listProfessionals(): Promise<AdminProSummary[]>;
  listCustomers(): Promise<AdminCustomerSummary[]>;
  listBookings(): Promise<AdminBookingSummary[]>;
  listAuditLogs(limit: number): Promise<AdminAuditEntry[]>;
  listTaxonomyOverrides(): Promise<AdminTaxonomyOverride[]>;
  updateProfessionalVerification(input: {
    proId: string;
    actorUid: string;
    action: 'APPROVE' | 'REJECT' | 'REQUEST_INFO' | 'SUSPEND' | 'REACTIVATE' | 'REVERIFY';
    targetStatus: string;
    isEligible: boolean;
    reason: string;
    requestId?: string;
  }): Promise<AdminProSummary | null>;
  updateCustomerStatus(input: {
    uid: string;
    actorUid: string;
    action: 'RESTRICT' | 'SUSPEND' | 'RESTORE' | 'ADD_NOTE';
    targetStatus?: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED';
    reason: string;
    note?: string;
    requestId?: string;
  }): Promise<AdminCustomerSummary | null>;
  interveneBooking(input: {
    requestId: string;
    actorUid: string;
    action: 'FLAG_DISPUTE_HOLD' | 'CLEAR_DISPUTE_HOLD' | 'CANCEL_WITH_REASON';
    reason: string;
    requestIdHeader?: string;
  }): Promise<{ ok: true; booking: AdminBookingSummary } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT'; message: string }>;
  assignComplaint(input: {
    complaintId: string;
    actorUid: string;
    reviewerLabel: string;
    internalNote?: string;
    requestId?: string;
  }): Promise<{ ok: true; complaintId: string; assignedTo: string; assignedReviewer: string } | { ok: false; code: 'NOT_FOUND'; message: string }>;
  getComplaintReviewers(complaintIds: string[]): Promise<Record<string, string>>;
  updateTaxonomyCategory(input: {
    categoryId: string;
    actorUid: string;
    pilotActive?: boolean;
    shortDesc?: string;
    reason: string;
    requestId?: string;
  }): Promise<AdminTaxonomyOverride>;
  appendAuditEvent(entry: Omit<AdminAuditEntry, 'source'>): Promise<void>;
}

export class AdminStoreUnavailableError extends Error {
  readonly code: 'IAM_OR_CREDENTIALS_UNAVAILABLE' | 'FIRESTORE_ERROR' | 'NOT_CONFIGURED';
  constructor(
    code: 'IAM_OR_CREDENTIALS_UNAVAILABLE' | 'FIRESTORE_ERROR' | 'NOT_CONFIGURED',
    detail: string
  ) {
    super(detail);
    this.name = 'AdminStoreUnavailableError';
    this.code = code;
  }
}

// Canonical server-safe 4-phase / 16-category / 100-subcategory taxonomy baseline
// (mirrors src/data/categories.ts without importing browser-only language packs).
export const SERVER_TAXONOMY_BASELINE: ReadonlyArray<Omit<AdminTaxonomyCategory, 'version'>> = [
  {
    id: 'plumbing', phase: 1, nameEn: 'Plumbing', shortDesc: 'Leaks, taps, pipes, drains, tanks, and motors.',
    subcategories: ['Water leakage', 'Tap and pipe repair', 'Drain blockage', 'Bathroom fittings', 'Kitchen fittings', 'Flush and shower repair', 'Water tank and motor repair', 'Pipeline-related problems'],
    subcategoryCount: 8, requiresLicense: false, requiresPoliceCheck: true, pilotActive: true,
  },
  {
    id: 'electrical', phase: 1, nameEn: 'Electrical', shortDesc: 'Switches, wiring, MCB panels, fans, and inverters.',
    subcategories: ['Switch and socket repair', 'Wiring problems', 'Short circuits', 'Fan and light installation', 'MCB and electrical panel issues', 'Inverter and battery repair', 'Earthing problems'],
    subcategoryCount: 7, requiresLicense: true, requiresPoliceCheck: true, pilotActive: true,
  },
  {
    id: 'ac-cooling', phase: 1, nameEn: 'AC & Cooling', shortDesc: 'AC servicing, cooling issues, gas diagnosis, and coolers.',
    subcategories: ['AC servicing', 'Cooling problems', 'AC installation', 'Water leakage', 'Gas leakage diagnosis', 'Cooler repair', 'Ventilation problems'],
    subcategoryCount: 7, requiresLicense: true, requiresPoliceCheck: true, pilotActive: true,
  },
  {
    id: 'home-appliances', phase: 1, nameEn: 'Home Appliances', shortDesc: 'Washing machines, fridges, RO purifiers, geysers, and TVs.',
    subcategories: ['Washing machine repair', 'Refrigerator repair', 'Microwave and oven repair', 'Dishwasher repair', 'RO and water purifier repair', 'Geyser repair', 'Mixer and grinder repair', 'Television repair'],
    subcategoryCount: 8, requiresLicense: false, requiresPoliceCheck: true, pilotActive: true,
  },
  {
    id: 'carpentry', phase: 2, nameEn: 'Carpentry & Furniture', shortDesc: 'Doors, windows, wardrobes, hinges, and furniture assembly.',
    subcategories: ['Door and window repair', 'Furniture assembly', 'Bed, table, and chair repair', 'Wardrobe and cupboard repair', 'Modular kitchen work', 'Lock and hinge repair'],
    subcategoryCount: 6, requiresLicense: false, requiresPoliceCheck: true, pilotActive: false,
  },
  {
    id: 'painting', phase: 2, nameEn: 'Painting & Wall Solutions', shortDesc: 'Interior/exterior paint, cracks, seepage, and false ceilings.',
    subcategories: ['Interior painting', 'Exterior painting', 'Wall cracks', 'Waterproofing', 'Dampness and seepage', 'Wallpaper', 'False ceiling'],
    subcategoryCount: 7, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'cleaning-pest', phase: 2, nameEn: 'Cleaning & Pest Control', shortDesc: 'Deep cleaning, tanks, sofas, and safe pest control.',
    subcategories: ['Deep home cleaning', 'Bathroom and kitchen cleaning', 'Sofa and carpet cleaning', 'Water tank cleaning', 'Cockroach control', 'Mosquito control', 'Termite control', 'Rodent control'],
    subcategoryCount: 8, requiresLicense: true, requiresPoliceCheck: true, pilotActive: false,
  },
  {
    id: 'civil', phase: 2, nameEn: 'Civil & Construction', shortDesc: 'Tiles, flooring, plastering, grouting, and renovation.',
    subcategories: ['Tile installation and repair', 'Flooring', 'Plastering and brickwork', 'Bathroom renovation', 'Kitchen renovation', 'Grouting', 'Waterproofing', 'False ceiling work'],
    subcategoryCount: 8, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'locksmith', phase: 3, nameEn: 'Locksmith & Security', shortDesc: 'Locks, key duplication, smart locks, CCTV, and doorbells.',
    subcategories: ['Lock repair', 'Key duplication', 'Smart lock installation', 'Door alignment', 'CCTV installation', 'Video doorbell installation'],
    subcategoryCount: 6, requiresLicense: true, requiresPoliceCheck: true, pilotActive: false,
  },
  {
    id: 'electronics-tech', phase: 3, nameEn: 'Electronics & Technology', shortDesc: 'Laptops, Wi-Fi routers, smart TVs, printers, and cabling.',
    subcategories: ['Laptop repair', 'Desktop repair', 'Printer repair', 'Wi-Fi and router setup', 'Software assistance', 'Smart TV setup', 'Home theatre installation', 'Networking and cabling'],
    subcategoryCount: 8, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'installation-handyman', phase: 3, nameEn: 'Installation & Handyman', shortDesc: 'TV mounts, curtains, solar upkeep, and household fittings.',
    subcategories: ['TV wall mounting', 'Curtain and blind installation', 'Furniture installation', 'Appliance installation', 'Solar panel maintenance', 'General household fixing'],
    subcategoryCount: 6, requiresLicense: false, requiresPoliceCheck: true, pilotActive: false,
  },
  {
    id: 'vehicle', phase: 4, nameEn: 'Vehicle Services', shortDesc: 'Car and two-wheeler repair, battery, puncture, and roadside help.',
    subcategories: ['Car repair', 'Two-wheeler repair', 'Battery assistance', 'Puncture repair', 'Vehicle inspection', 'Car washing and detailing', 'Roadside assistance'],
    subcategoryCount: 7, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'laundry', phase: 4, nameEn: 'Laundry & Dry Cleaning', shortDesc: 'Wash, fold, steam ironing, and garment dry cleaning.',
    subcategories: ['Laundry', 'Ironing', 'Dry cleaning'],
    subcategoryCount: 3, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'gardening', phase: 4, nameEn: 'Gardening & Landscaping', shortDesc: 'Garden upkeep, pruning, lawns, and outdoor landscaping.',
    subcategories: ['Gardening', 'Landscaping'],
    subcategoryCount: 2, requiresLicense: false, requiresPoliceCheck: false, pilotActive: false,
  },
  {
    id: 'shifting', phase: 4, nameEn: 'Home Shifting & Moving', shortDesc: 'Local packing, moving, and heavy furniture relocation.',
    subcategories: ['Home shifting', 'Packing and moving', 'Furniture shifting'],
    subcategoryCount: 3, requiresLicense: false, requiresPoliceCheck: true, pilotActive: false,
  },
  {
    id: 'commercial', phase: 4, nameEn: 'Commercial Services', shortDesc: 'Shop, office, electrical, plumbing, and equipment maintenance.',
    subcategories: ['Shop maintenance', 'Office maintenance', 'Commercial electrical repairs', 'Commercial plumbing', 'Business equipment maintenance', 'General commercial handyman services'],
    subcategoryCount: 6, requiresLicense: true, requiresPoliceCheck: true, pilotActive: false,
  },
];

// ---- Pure sanitization & masking helpers ----
export function maskEmailAddress(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.includes('@')) return 'Not provided';
  const [local, domain] = raw.trim().split('@');
  if (!local || !domain) return 'Not provided';
  const visible = local.length <= 2 ? local[0] || '*' : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function maskMobileNumber(raw: unknown): string {
  if (typeof raw !== 'string') return 'Not provided';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return 'Not provided';
  return `••••••${digits.slice(-4)}`;
}

export function sanitizeCsvCell(raw: unknown): string {
  const s = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toIso(val: unknown): string {
  if (typeof val === 'string' && val.trim()) return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function toCoarsePinPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 3 ? `${digits.slice(0, 3)}xxx` : 'UNKNOWN';
}

function extractRedactedDocuments(rawDocs: unknown): AdminProSummary['documents'] {
  if (!Array.isArray(rawDocs)) return [];
  return rawDocs.slice(0, 12).map((item: Record<string, unknown>, idx: number) => ({
    id: String(item?.id || `doc_${idx}`),
    label: String(item?.label || 'Document').slice(0, 80),
    type: String(item?.type || 'OTHER').slice(0, 40),
    status: String(item?.status || 'PENDING').slice(0, 40),
    referenceLast4:
      typeof item?.referenceLast4 === 'string'
        ? item.referenceLast4.replace(/\D/g, '').slice(-4)
        : undefined,
    reviewerNote: typeof item?.reviewerNote === 'string' ? item.reviewerNote.slice(0, 200) : undefined,
  }));
}

function mapBookingDocToSummary(
  id: string,
  d: Record<string, unknown>,
  dispute: { id: string; status: string } | null,
  gov: Record<string, unknown> = {}
): AdminBookingSummary {
  const agreements = Array.isArray(d.agreements) ? d.agreements : [];
  const latestAgreement = (agreements[0] || {}) as Record<string, unknown>;
  const scheduledSlot =
    d.scheduledSlot && typeof d.scheduledSlot === 'object'
      ? (d.scheduledSlot as Record<string, unknown>)
      : null;
  const agreementVersion = Number(latestAgreement.version ?? d.agreementVersion ?? 0);
  const userAgreedVersion = Number(d.userAgreedVersion ?? 0);
  const proAgreedVersion = Number(d.proAgreedVersion ?? 0);
  const userConfirmed =
    latestAgreement.userConfirmed === true ||
    (agreementVersion > 0 && userAgreedVersion >= agreementVersion);
  const proConfirmed =
    latestAgreement.proConfirmed === true ||
    (agreementVersion > 0 && proAgreedVersion >= agreementVersion);
  const slotVersion = Number(scheduledSlot?.version ?? d.slotProposalVersion ?? d.slotVersion ?? 0);
  const hasActiveScheduleLock = Boolean(
    scheduledSlot?.status === 'CONFIRMED' || d.activeScheduleLockId
  );
  const coarseLocality = String(d.approxLocality || d.locality || 'Unspecified').slice(0, 80);
  const rawPin = d.pincode || d.pinCode || d.approxPostalCode;
  const coarsePinPrefix =
    typeof rawPin === 'string' && rawPin.replace(/\D/g, '').length >= 3
      ? toCoarsePinPrefix(rawPin)
      : typeof d.approxState === 'string' && d.approxState.trim()
        ? d.approxState.trim().slice(0, 40)
        : 'UNKNOWN';

  return {
    id,
    repairId: String(d.repairId || id),
    userId: String(d.userId || ''),
    userName: String(d.userName || 'Customer').slice(0, 100),
    assignedProId: typeof d.assignedProId === 'string' ? d.assignedProId : null,
    assignedProName: typeof d.assignedProName === 'string' ? d.assignedProName.slice(0, 100) : null,
    categoryId: String(d.categoryId || 'unknown'),
    subcategory: String(d.subcategory || '').slice(0, 80),
    coarseLocality,
    coarsePinPrefix,
    status: String(d.status || 'SUBMITTED'),
    visitCharge: Number(d.visitCharge || 0),
    slotVersion,
    agreementVersion,
    userConfirmed,
    proConfirmed,
    hasActiveScheduleLock,
    proposalCount: Number(d.slotProposalVersion ?? d.proposalCount ?? 0),
    disputeComplaintId: dispute?.id || null,
    disputeStatus: dispute?.status || null,
    adminHold: gov.adminHold === true,
    adminHoldReason:
      typeof gov.adminHoldReason === 'string' && gov.adminHoldReason.trim()
        ? gov.adminHoldReason.slice(0, 240)
        : undefined,
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
    completedAt: d.completedAt ? toIso(d.completedAt) : undefined,
    cancelledAt: gov.cancelledAt ? toIso(gov.cancelledAt) : undefined,
  };
}

function classifyFirestoreAdminError(err: unknown): AdminStoreUnavailableError {
  if (err instanceof AdminStoreUnavailableError) return err;
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (
    code === '7' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('MISSING_PROJECT_ID') ||
    msg.includes('IAM_OR_CREDENTIALS_UNAVAILABLE')
  ) {
    return new AdminStoreUnavailableError(
      'IAM_OR_CREDENTIALS_UNAVAILABLE',
      'Server-side Firestore Admin access is unavailable on Starter Tier (requires roles/datastore.user IAM on wise-leaf-ljp90).'
    );
  }
  return new AdminStoreUnavailableError('FIRESTORE_ERROR', 'Admin Firestore operation failed.');
}

// ---- Bounded in-memory idempotency guard for admin mutations ----
const IDEM_TTL_MS = 10 * 60_000;
const IDEM_MAX_ENTRIES = 500;
const adminIdempotencyCache = new Map<string, { payloadHash: string; response: Record<string, unknown>; expiresAt: number }>();

export function checkAdminIdempotency(
  actorUid: string,
  routeScope: string,
  key: string | undefined,
  payload: unknown
): { state: 'NONE' } | { state: 'REPLAY'; response: Record<string, unknown> } | { state: 'MISMATCH' } {
  if (!key) return { state: 'NONE' };
  const now = Date.now();
  const compositeKey = `${actorUid}:${routeScope}:${key}`;
  const existing = adminIdempotencyCache.get(compositeKey);
  if (!existing) return { state: 'NONE' };
  if (now > existing.expiresAt) {
    adminIdempotencyCache.delete(compositeKey);
    return { state: 'NONE' };
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
  if (existing.payloadHash !== hash) return { state: 'MISMATCH' };
  return { state: 'REPLAY', response: existing.response };
}

export function saveAdminIdempotency(
  actorUid: string,
  routeScope: string,
  key: string | undefined,
  payload: unknown,
  response: Record<string, unknown>
): void {
  if (!key) return;
  if (adminIdempotencyCache.size >= IDEM_MAX_ENTRIES) {
    const oldest = adminIdempotencyCache.keys().next().value;
    if (oldest !== undefined) adminIdempotencyCache.delete(oldest);
  }
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
  adminIdempotencyCache.set(`${actorUid}:${routeScope}:${key}`, {
    payloadHash,
    response,
    expiresAt: Date.now() + IDEM_TTL_MS,
  });
}

// ---- Strict Zod schemas ----
export const ADMIN_IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._\-]{8,80}$/;

export const AdminDateRangeSchema = z.enum(['7d', '30d', '90d', 'all']).default('30d');

export const AdminProVerificationSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REQUEST_INFO', 'SUSPEND', 'REACTIVATE', 'REVERIFY']),
  reason: z.string().trim().min(5, 'Provide a clear reason (at least 5 characters).').max(500),
  confirm: z.literal(true),
});

export const AdminCustomerStatusSchema = z.object({
  action: z.enum(['RESTRICT', 'SUSPEND', 'RESTORE', 'ADD_NOTE']),
  reason: z.string().trim().min(5, 'Provide a documented reason (at least 5 characters).').max(500),
  note: z.string().trim().max(500).optional(),
  confirm: z.literal(true),
});

export const AdminBookingInterventionSchema = z.object({
  action: z.enum(['FLAG_DISPUTE_HOLD', 'CLEAR_DISPUTE_HOLD', 'CANCEL_WITH_REASON']),
  reason: z.string().trim().min(8, 'Provide a clear administrative reason (at least 8 characters).').max(500),
  confirm: z.literal(true),
});

export const AdminComplaintAssignSchema = z.object({
  reviewerLabel: z.string().trim().min(2).max(80),
  internalNote: z.string().trim().max(500).optional(),
});

export const AdminTaxonomyUpdateSchema = z.object({
  pilotActive: z.boolean().optional(),
  shortDesc: z.string().trim().min(10).max(200).optional(),
  reason: z.string().trim().min(5).max(300),
  confirm: z.literal(true),
});

// ---- State-machine mappings ----
const PRO_ACTION_MAP: Record<
  z.infer<typeof AdminProVerificationSchema>['action'],
  { status: string; isEligible: boolean }
> = {
  APPROVE: { status: 'Fully Eligible', isEligible: true },
  REACTIVATE: { status: 'Fully Eligible', isEligible: true },
  REJECT: { status: 'Verification Rejected', isEligible: false },
  REQUEST_INFO: { status: 'Documents Submitted', isEligible: false },
  REVERIFY: { status: 'Reverification Required', isEligible: false },
  SUSPEND: { status: 'Temporarily Suspended', isEligible: false },
};

export const NON_OVERRIDABLE_BOOKING_STATUSES = new Set([
  'CONFIRMED',
  'PROVIDER_ARRIVED',
  'START_VERIFIED',
  'START_OTP_VERIFIED',
  'BEFORE_EVIDENCE_PENDING',
  'INSPECTION',
  'ESTIMATE_PENDING',
  'ESTIMATE_APPROVED',
  'IN_PROGRESS',
  'WORK_IN_PROGRESS',
  'AFTER_EVIDENCE_PENDING',
  'COMPLETION_PENDING',
  'COMPLETED_PROVIDER_REPORTED',
  'REOPENED',
  'USER_CONFIRMED_RESOLVED',
  'PARTIALLY_RESOLVED',
  'WORK_COMPLETED',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
  'DISPUTED',
]);

// ---- Firestore Admin Data Store ----
let injectedStore: AdminDataStore | null = null;

export function setTestAdminDataStore(store: AdminDataStore | null): void {
  if (store !== null && process.env.NODE_ENV === 'production') {
    throw new Error('TEST_ADMIN_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  injectedStore = store;
}

async function batchGetSidecarMap(
  db: ReturnType<typeof getAdminFirestore>,
  collectionName: string,
  ids: string[]
): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0 || typeof db.getAll !== 'function') return result;
  const refs = unique.map((id) => db.collection(collectionName).doc(id));
  const chunkSize = 100;
  for (let i = 0; i < refs.length; i += chunkSize) {
    const snaps = await db.getAll(...refs.slice(i, i + chunkSize));
    snaps.forEach((snap, idx) => {
      if (snap.exists) {
        result.set(unique[i + idx], (snap.data() || {}) as Record<string, unknown>);
      }
    });
  }
  return result;
}

export function createFirestoreAdminDataStore(
  dbFactory: () => ReturnType<typeof getAdminFirestore> = getAdminFirestore
): AdminDataStore {
  return {
    mode: 'FIRESTORE_ADMIN',

    async listProfessionals(): Promise<AdminProSummary[]> {
      try {
        const db = dbFactory();
        const snap = await db.collection('professionals').limit(200).get();
        const govById = await batchGetSidecarMap(
          db,
          'professionalGovernance',
          snap.docs.map((doc) => doc.id)
        );
        return snap.docs.map((doc) => {
          const d = doc.data() || {};
          const gov = govById.get(doc.id) || {};
          const rawDocs = Array.isArray(d.documents) ? d.documents : [];
          const historyRaw = Array.isArray(gov.verificationHistory) ? gov.verificationHistory : [];
          return {
            uid: doc.id,
            displayName: String(d.displayName || 'Unnamed Professional').slice(0, 120),
            primaryCategory: String(d.primaryCategory || 'unknown'),
            secondaryCategories: Array.isArray(d.secondaryCategories)
              ? d.secondaryCategories.filter((x): x is string => typeof x === 'string').slice(0, 12)
              : [],
            locality: String(d.locality || 'Unspecified').slice(0, 100),
            state: String(d.state || 'Unspecified').slice(0, 60),
            yearsExperience: Number(d.yearsExperience || 0),
            verificationStatus: String(d.verificationStatus || 'Registration Incomplete'),
            isEligible: d.isEligible === true,
            availability: String(d.availability || 'OFFLINE'),
            suspended: gov.suspended === true || d.verificationStatus === 'Temporarily Suspended',
            deactivated: d.deactivated === true,
            documentsCount: rawDocs.length,
            documents: extractRedactedDocuments(rawDocs),
            policeCheckStatus: String(d.policeCheckStatus || 'PENDING'),
            reviewNotes: typeof gov.reviewNotes === 'string' ? gov.reviewNotes.slice(0, 500) : undefined,
            verificationHistory: historyRaw.slice(-20).map((h: Record<string, unknown>) => ({
              at: toIso(h.at),
              actorUid: String(h.actorUid || ''),
              action: String(h.action || ''),
              fromStatus: String(h.fromStatus || ''),
              toStatus: String(h.toStatus || ''),
              reason: String(h.reason || '').slice(0, 300),
            })),
            completedJobs: Number(d.completedJobs || 0),
            createdAt: toIso(d.createdAt),
            updatedAt: toIso(d.updatedAt),
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async listCustomers(): Promise<AdminCustomerSummary[]> {
      try {
        const db = dbFactory();
        const [usersSnap, reqSnap, cmpSnap] = await Promise.all([
          db.collection('users').limit(200).get(),
          db.collection('serviceRequests').select('userId').limit(500).get(),
          db.collection('complaints').select('customerUid', 'raisedBy').limit(500).get(),
        ]);
        const bookingCounts = new Map<string, number>();
        for (const doc of reqSnap.docs) {
          const uid = String(doc.data()?.userId || '');
          if (uid) bookingCounts.set(uid, (bookingCounts.get(uid) || 0) + 1);
        }
        const complaintCounts = new Map<string, number>();
        for (const doc of cmpSnap.docs) {
          const uid = String(doc.data()?.customerUid || doc.data()?.raisedBy || '');
          if (uid) complaintCounts.set(uid, (complaintCounts.get(uid) || 0) + 1);
        }
        const customerDocs = usersSnap.docs.filter(
          (doc) => doc.data()?.role !== 'SERVICE_PROFESSIONAL' && doc.data()?.role !== 'ADMIN'
        );
        const customerIds = customerDocs.map((doc) => doc.id);
        // Canonical Firestore schema stores email/mobile/preferredLocality in users/{uid}/private/info,
        // and admin-only governance state in server-only userGovernance/{uid}.
        const privateInfoByUid = new Map<string, Record<string, unknown>>();
        const [govByUid] = await Promise.all([
          batchGetSidecarMap(db, 'userGovernance', customerIds),
          (async () => {
            if (customerDocs.length === 0 || typeof db.getAll !== 'function') return;
            const refs = customerDocs.map((doc) =>
              db.collection('users').doc(doc.id).collection('private').doc('info')
            );
            const chunkSize = 100;
            for (let i = 0; i < refs.length; i += chunkSize) {
              const snaps = await db.getAll(...refs.slice(i, i + chunkSize));
              snaps.forEach((pSnap, idx) => {
                if (pSnap.exists) {
                  privateInfoByUid.set(customerDocs[i + idx].id, (pSnap.data() || {}) as Record<string, unknown>);
                }
              });
            }
          })(),
        ]);
        return customerDocs.map((doc) => {
          const d = doc.data() || {};
          const priv = privateInfoByUid.get(doc.id) || {};
          const gov = govByUid.get(doc.id) || {};
          let accountStatus: AdminCustomerSummary['accountStatus'] = 'ACTIVE';
          if (d.deletedAt || gov.accountStatus === 'DELETED') accountStatus = 'DELETED';
          else if (d.deactivated || gov.accountStatus === 'DEACTIVATED') accountStatus = 'DEACTIVATED';
          else if (gov.suspended === true || gov.accountStatus === 'SUSPENDED') accountStatus = 'SUSPENDED';
          else if (gov.accountStatus === 'RESTRICTED') accountStatus = 'RESTRICTED';

          const notesRaw = Array.isArray(gov.internalAdminNotes) ? gov.internalAdminNotes : [];
          return {
            uid: doc.id,
            displayName: String(d.displayName || 'Customer').slice(0, 100),
            maskedEmail: maskEmailAddress(priv.email ?? d.email),
            maskedMobile: maskMobileNumber(priv.mobile ?? d.mobile ?? d.phone),
            locality: String(priv.preferredLocality || d.locality || 'Unspecified').slice(0, 80),
            state: String(d.state || 'Unspecified').slice(0, 60),
            accountStatus,
            emailVerified: d.emailVerified === true,
            termsAcceptedVersion:
              typeof d.termsVersion === 'string'
                ? d.termsVersion
                : priv.termsAcceptedAt
                  ? 'accepted'
                  : undefined,
            bookingCount: bookingCounts.get(doc.id) || 0,
            complaintCount: complaintCounts.get(doc.id) || 0,
            internalNotes: notesRaw.slice(-10).map((n: Record<string, unknown>) => ({
              at: toIso(n.at),
              actorUid: String(n.actorUid || ''),
              note: String(n.note || '').slice(0, 300),
            })),
            createdAt: toIso(d.createdAt),
            updatedAt: toIso(d.updatedAt),
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async listBookings(): Promise<AdminBookingSummary[]> {
      try {
        const db = dbFactory();
        const [reqSnap, cmpSnap] = await Promise.all([
          db.collection('serviceRequests').limit(250).get(),
          db.collection('complaints').select('requestId', 'status').limit(250).get(),
        ]);
        const govById = await batchGetSidecarMap(
          db,
          'bookingGovernance',
          reqSnap.docs.map((doc) => doc.id)
        );
        const disputeByReq = new Map<string, { id: string; status: string }>();
        for (const cDoc of cmpSnap.docs) {
          const cd = cDoc.data() || {};
          if (typeof cd.requestId === 'string' && cd.requestId) {
            disputeByReq.set(cd.requestId, { id: cDoc.id, status: String(cd.status || '') });
          }
        }
        return reqSnap.docs.map((doc) =>
          mapBookingDocToSummary(
            doc.id,
            (doc.data() || {}) as Record<string, unknown>,
            disputeByReq.get(doc.id) || null,
            govById.get(doc.id) || {}
          )
        );
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async listAuditLogs(limit: number): Promise<AdminAuditEntry[]> {
      try {
        const db = dbFactory();
        const snap = await db.collection('auditLogs').orderBy('createdAt', 'desc').limit(limit).get();
        return snap.docs.map((doc) => {
          const d = doc.data() || {};
          return {
            id: doc.id,
            actorId: String(d.actorId || 'system'),
            actorRole: String(d.actorRole || 'SYSTEM'),
            action: String(d.action || 'EVENT'),
            targetType: String(d.targetType || 'SYSTEM'),
            targetId: String(d.targetId || ''),
            summary: String(d.summary || '').slice(0, 300),
            outcome: d.outcome === 'DENIED' || d.outcome === 'ERROR' ? d.outcome : 'SUCCESS',
            requestId: typeof d.requestId === 'string' ? d.requestId : undefined,
            createdAt: toIso(d.createdAt),
            source: 'FIRESTORE_AUDIT_LOG',
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async listTaxonomyOverrides(): Promise<AdminTaxonomyOverride[]> {
      try {
        const db = dbFactory();
        const snap = await db.collection('serviceTaxonomyOverrides').limit(50).get();
        return snap.docs.map((doc) => {
          const d = doc.data() || {};
          return {
            categoryId: doc.id,
            pilotActive: d.pilotActive === true,
            shortDesc: String(d.shortDesc || '').slice(0, 200),
            version: Number(d.version || 1),
            updatedAt: toIso(d.updatedAt),
            updatedBy: String(d.updatedBy || ''),
            reason: String(d.reason || '').slice(0, 300),
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async updateProfessionalVerification(input): Promise<AdminProSummary | null> {
      try {
        const db = dbFactory();
        const proRef = db.collection('professionals').doc(input.proId);
        const govRef = db.collection('professionalGovernance').doc(input.proId);
        const now = new Date();
        const nowIso = now.toISOString();
        let updated: AdminProSummary | null = null;
        await db.runTransaction(async (tx) => {
          const [snap, govSnap] = await Promise.all([tx.get(proRef), tx.get(govRef)]);
          if (!snap.exists) return;
          const d = snap.data() || {};
          const gov = govSnap.exists ? (govSnap.data() || {}) : {};
          const fromStatus = String(d.verificationStatus || 'Registration Incomplete');
          const history = Array.isArray(gov.verificationHistory) ? gov.verificationHistory.slice(-49) : [];
          const entry = {
            at: nowIso,
            actorUid: input.actorUid,
            action: input.action,
            fromStatus,
            toStatus: input.targetStatus,
            reason: input.reason,
          };
          history.push(entry);
          const suspended = input.action === 'SUSPEND';
          // Update ONLY rule-allowed canonical fields on professionals/{uid};
          // write governance metadata strictly to server-only professionalGovernance/{uid}.
          tx.update(proRef, {
            verificationStatus: input.targetStatus,
            isEligible: input.isEligible,
            availability: input.isEligible ? d.availability || 'OFFLINE' : 'OFFLINE',
            updatedAt: now,
          });
          tx.set(
            govRef,
            {
              uid: input.proId,
              suspended,
              reviewNotes: input.reason,
              verificationHistory: history,
              updatedAt: now,
              updatedBy: input.actorUid,
            },
            { merge: true }
          );
          const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          tx.set(db.collection('auditLogs').doc(auditId), {
            id: auditId,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: 'PRO_VERIFICATION_UPDATED',
            targetType: 'PROFESSIONAL',
            targetId: input.proId,
            summary: `${input.action}: ${fromStatus} -> ${input.targetStatus} (${input.reason})`.slice(0, 300),
            outcome: 'SUCCESS',
            requestId: input.requestId || '',
            createdAt: now,
          });
          updated = {
            uid: input.proId,
            displayName: String(d.displayName || 'Unnamed Professional'),
            primaryCategory: String(d.primaryCategory || 'unknown'),
            secondaryCategories: Array.isArray(d.secondaryCategories) ? d.secondaryCategories : [],
            locality: String(d.locality || 'Unspecified'),
            state: String(d.state || 'Unspecified'),
            yearsExperience: Number(d.yearsExperience || 0),
            verificationStatus: input.targetStatus,
            isEligible: input.isEligible,
            availability: input.isEligible ? String(d.availability || 'OFFLINE') : 'OFFLINE',
            suspended,
            deactivated: d.deactivated === true,
            documentsCount: Array.isArray(d.documents) ? d.documents.length : 0,
            documents: extractRedactedDocuments(d.documents),
            policeCheckStatus: String(d.policeCheckStatus || 'PENDING'),
            reviewNotes: input.reason,
            verificationHistory: history,
            completedJobs: Number(d.completedJobs || 0),
            createdAt: toIso(d.createdAt),
            updatedAt: nowIso,
          };
        });
        return updated;
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async updateCustomerStatus(input): Promise<AdminCustomerSummary | null> {
      try {
        const db = dbFactory();
        const userRef = db.collection('users').doc(input.uid);
        const govRef = db.collection('userGovernance').doc(input.uid);
        const now = new Date();
        const nowIso = now.toISOString();
        let updated: AdminCustomerSummary | null = null;
        await db.runTransaction(async (tx) => {
          const privRef = userRef.collection('private').doc('info');
          const [snap, privSnap, govSnap] = await Promise.all([
            tx.get(userRef),
            tx.get(privRef),
            tx.get(govRef),
          ]);
          if (!snap.exists) return;
          const d = snap.data() || {};
          const priv = privSnap.exists ? (privSnap.data() || {}) : {};
          const gov = govSnap.exists ? (govSnap.data() || {}) : {};
          if (d.role === 'ADMIN') return;
          const notes = Array.isArray(gov.internalAdminNotes) ? gov.internalAdminNotes.slice(-24) : [];
          if (input.note || input.action === 'ADD_NOTE') {
            notes.push({ at: nowIso, actorUid: input.actorUid, note: (input.note || input.reason).slice(0, 300) });
          }
          let accountStatus: AdminCustomerSummary['accountStatus'] = 'ACTIVE';
          let suspended = false;
          if (input.action === 'RESTRICT') {
            accountStatus = 'RESTRICTED';
            suspended = false;
          } else if (input.action === 'SUSPEND') {
            accountStatus = 'SUSPENDED';
            suspended = true;
          } else if (input.action === 'RESTORE') {
            accountStatus = 'ACTIVE';
            suspended = false;
          } else {
            accountStatus =
              gov.suspended === true || gov.accountStatus === 'SUSPENDED'
                ? 'SUSPENDED'
                : gov.accountStatus === 'RESTRICTED'
                  ? 'RESTRICTED'
                  : 'ACTIVE';
            suspended = accountStatus === 'SUSPENDED';
          }
          // Strictly isolate admin governance state in userGovernance/{uid};
          // NEVER mutate client-writable users/{uid}.
          tx.set(
            govRef,
            {
              uid: input.uid,
              accountStatus,
              suspended,
              internalAdminNotes: notes,
              updatedAt: now,
              updatedBy: input.actorUid,
            },
            { merge: true }
          );
          const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          tx.set(db.collection('auditLogs').doc(auditId), {
            id: auditId,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: `CUSTOMER_${input.action}`,
            targetType: 'USER',
            targetId: input.uid,
            summary: `${input.action} on customer account (${input.reason})`.slice(0, 300),
            outcome: 'SUCCESS',
            requestId: input.requestId || '',
            createdAt: now,
          });
          updated = {
            uid: input.uid,
            displayName: String(d.displayName || 'Customer'),
            maskedEmail: maskEmailAddress(priv.email ?? d.email),
            maskedMobile: maskMobileNumber(priv.mobile ?? d.mobile ?? d.phone),
            locality: String(priv.preferredLocality || d.locality || 'Unspecified'),
            state: String(d.state || 'Unspecified'),
            accountStatus,
            emailVerified: d.emailVerified === true,
            termsAcceptedVersion:
              typeof d.termsVersion === 'string'
                ? d.termsVersion
                : priv.termsAcceptedAt
                  ? 'accepted'
                  : undefined,
            bookingCount: 0,
            complaintCount: 0,
            internalNotes: notes.slice(-10),
            createdAt: toIso(d.createdAt),
            updatedAt: nowIso,
          };
        });
        return updated;
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async interveneBooking(input) {
      try {
        const db = dbFactory();
        const ref = db.collection('serviceRequests').doc(input.requestId);
        const govRef = db.collection('bookingGovernance').doc(input.requestId);
        const now = new Date();
        const nowIso = now.toISOString();
        return await db.runTransaction(async (tx) => {
          const authRef = db.collection('addressShareAuthorizations').doc(input.requestId);
          const [snap, govSnap, authSnap] = await Promise.all([
            tx.get(ref),
            tx.get(govRef),
            tx.get(authRef),
          ]);
          if (!snap.exists) {
            return { ok: false as const, code: 'NOT_FOUND' as const, message: 'Booking not found.' };
          }
          const d = (snap.data() || {}) as Record<string, unknown>;
          const prevGov = govSnap.exists ? ((govSnap.data() || {}) as Record<string, unknown>) : {};
          const currentStatus = String(d.status || 'SUBMITTED');
          if (input.action === 'CANCEL_WITH_REASON' && NON_OVERRIDABLE_BOOKING_STATUSES.has(currentStatus)) {
            return {
              ok: false as const,
              code: 'CONFLICT' as const,
              message: `Cannot force-cancel a booking in state ${currentStatus}. Use dispute hold or resolve via complaint workflow.`,
            };
          }
          let nextStatus = currentStatus;
          let adminHold = prevGov.adminHold === true;
          let adminHoldReason = typeof prevGov.adminHoldReason === 'string' ? prevGov.adminHoldReason : undefined;
          const govPatch: Record<string, unknown> = {
            requestId: input.requestId,
            updatedAt: now,
            updatedBy: input.actorUid,
          };

          if (input.action === 'FLAG_DISPUTE_HOLD') {
            adminHold = true;
            adminHoldReason = input.reason;
            govPatch.adminHold = true;
            govPatch.adminHoldReason = input.reason;
          } else if (input.action === 'CLEAR_DISPUTE_HOLD') {
            adminHold = false;
            adminHoldReason = undefined;
            govPatch.adminHold = false;
            govPatch.adminHoldReason = '';
          } else if (input.action === 'CANCEL_WITH_REASON') {
            nextStatus = 'CANCELLED';
            govPatch.adminHold = adminHold;
            govPatch.cancelledAt = now;
            govPatch.adminCancellationReason = input.reason;
            // Update ONLY rule-allowed canonical fields on serviceRequests/{requestId}.
            tx.update(ref, {
              status: 'CANCELLED',
              updatedAt: now,
              addressShareConsent: {
                state: 'INVALIDATED_BY_BOOKING_CHANGE',
                updatedAt: nowIso,
                revokedReason: 'ADMIN_CANCELLED',
              },
            });
            if (authSnap.exists) {
              tx.set(
                authRef,
                {
                  state: 'INVALIDATED_BY_BOOKING_CHANGE',
                  active: false,
                  invalidatedAt: nowIso,
                  invalidationReason: 'ADMIN_CANCELLED',
                  updatedAt: nowIso,
                },
                { merge: true }
              );
            }
          }

          tx.set(govRef, govPatch, { merge: true });
          const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          tx.set(db.collection('auditLogs').doc(auditId), {
            id: auditId,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: `BOOKING_${input.action}`,
            targetType: 'BOOKING',
            targetId: input.requestId,
            summary: `${input.action} on ${String(d.repairId || input.requestId)}: ${input.reason}`.slice(0, 300),
            outcome: 'SUCCESS',
            requestId: input.requestIdHeader || '',
            createdAt: now,
          });
          const nextGov: Record<string, unknown> = {
            ...prevGov,
            adminHold,
            adminHoldReason,
            ...(input.action === 'CANCEL_WITH_REASON' ? { cancelledAt: nowIso } : {}),
          };
          return {
            ok: true as const,
            booking: mapBookingDocToSummary(
              input.requestId,
              {
                ...d,
                status: nextStatus,
                updatedAt: nowIso,
              },
              null,
              nextGov
            ),
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async assignComplaint(input) {
      try {
        const db = dbFactory();
        const ref = db.collection('complaints').doc(input.complaintId);
        const govRef = db.collection('complaintGovernance').doc(input.complaintId);
        const now = new Date();
        const nowIso = now.toISOString();
        const cleanLabel = sanitizeReviewerLabel(input.reviewerLabel);
        return await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists) {
            return { ok: false as const, code: 'NOT_FOUND' as const, message: 'Complaint not found.' };
          }
          const d = snap.data() || {};
          const history = Array.isArray(d.auditHistory) ? d.auditHistory.slice(-49) : [];
          history.push({
            at: nowIso,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: 'COMPLAINT_STATUS_CHANGED',
            note: `Assigned to reviewer: ${cleanLabel}${input.internalNote ? ` — ${input.internalNote}` : ''}`,
          });
          // Update ONLY rule-allowed canonical fields on complaints/{complaintId};
          // store assignedReviewer strictly in server-only complaintGovernance/{complaintId}.
          tx.update(ref, {
            auditHistory: history,
            updatedAt: nowIso,
          });
          tx.set(
            govRef,
            {
              complaintId: input.complaintId,
              assignedReviewer: cleanLabel,
              ...(input.internalNote ? { internalNote: input.internalNote.slice(0, 500) } : {}),
              updatedAt: nowIso,
              updatedBy: input.actorUid,
            },
            { merge: true }
          );
          const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          tx.set(db.collection('auditLogs').doc(auditId), {
            id: auditId,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: 'COMPLAINT_ASSIGNED',
            targetType: 'COMPLAINT',
            targetId: input.complaintId,
            summary: `Complaint assigned to ${cleanLabel}`.slice(0, 300),
            outcome: 'SUCCESS',
            requestId: input.requestId || '',
            createdAt: now,
          });
          return {
            ok: true as const,
            complaintId: input.complaintId,
            assignedTo: cleanLabel,
            assignedReviewer: cleanLabel,
          };
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async getComplaintReviewers(complaintIds: string[]): Promise<Record<string, string>> {
      try {
        const db = dbFactory();
        const govById = await batchGetSidecarMap(db, 'complaintGovernance', complaintIds);
        const out: Record<string, string> = {};
        for (const [id, data] of govById.entries()) {
          const clean = sanitizeReviewerLabel(data.assignedReviewer);
          if (clean) out[id] = clean;
        }
        return out;
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },

    async updateTaxonomyCategory(input): Promise<AdminTaxonomyOverride> {
      try {
        const db = dbFactory();
        const ref = db.collection('serviceTaxonomyOverrides').doc(input.categoryId);
        const now = new Date();
        const nowIso = now.toISOString();
        const baseline = SERVER_TAXONOMY_BASELINE.find((c) => c.id === input.categoryId);
        if (!baseline) {
          throw new Error('UNKNOWN_CATEGORY_ID');
        }
        let saved: AdminTaxonomyOverride | null = null;
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const prev = snap.exists ? snap.data() || {} : {};
          const nextVersion = Number(prev.version || 1) + 1;
          const record: AdminTaxonomyOverride = {
            categoryId: input.categoryId,
            pilotActive: input.pilotActive ?? (snap.exists ? prev.pilotActive === true : baseline.pilotActive),
            shortDesc: input.shortDesc ?? (snap.exists ? String(prev.shortDesc || baseline.shortDesc) : baseline.shortDesc),
            version: nextVersion,
            updatedAt: nowIso,
            updatedBy: input.actorUid,
            reason: input.reason,
          };
          tx.set(ref, record, { merge: false });
          const auditId = `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          tx.set(db.collection('auditLogs').doc(auditId), {
            id: auditId,
            actorId: input.actorUid,
            actorRole: 'ADMIN',
            action: 'TAXONOMY_UPDATED',
            targetType: 'CATEGORY',
            targetId: input.categoryId,
            summary: `Category ${input.categoryId} updated to v${nextVersion} (${input.reason})`.slice(0, 300),
            outcome: 'SUCCESS',
            requestId: input.requestId || '',
            createdAt: now,
          });
          saved = record;
        });
        return saved!;
      } catch (err) {
        if (err instanceof Error && err.message === 'UNKNOWN_CATEGORY_ID') throw err;
        throw classifyFirestoreAdminError(err);
      }
    },

    async appendAuditEvent(entry): Promise<void> {
      try {
        const db = dbFactory();
        await db.collection('auditLogs').doc(entry.id).set({
          ...entry,
          createdAt: new Date(entry.createdAt),
        });
      } catch (err) {
        throw classifyFirestoreAdminError(err);
      }
    },
  };
}

export function getAdminDataStore(): AdminDataStore {
  return injectedStore ?? createFirestoreAdminDataStore();
}

function getDateCutoffMs(range: AdminDateRangeKey): number | null {
  const now = Date.now();
  if (range === '7d') return now - 7 * 86_400_000;
  if (range === '30d') return now - 30 * 86_400_000;
  if (range === '90d') return now - 90 * 86_400_000;
  return null;
}

function isWithinRange(iso: string | undefined, cutoffMs: number | null): boolean {
  if (cutoffMs === null) return true;
  if (!iso) return true;
  const t = new Date(iso).getTime();
  return !Number.isFinite(t) || t >= cutoffMs;
}

// ---- Public Orchestrators ----
export async function buildAdminOverview(range: AdminDateRangeKey, store?: AdminDataStore) {
  const activeStore = store ?? getAdminDataStore();
  const runtimeEvents = getRecentRuntimeEvents({ limit: 12 });
  const cutoffMs = getDateCutoffMs(range);
  try {
    const [prosOutcome, customersOutcome, bookingsOutcome, complaintsSettled] = await Promise.allSettled([
      activeStore.listProfessionals(),
      activeStore.listCustomers(),
      activeStore.listBookings(),
      getActiveComplaintStore()
        .listComplaints({ viewerUid: 'admin', viewerRole: 'ADMIN', limit: 100 })
        .then((rows) => ({ ok: true as const, rows }))
        .catch((err) => ({ ok: false as const, error: err })),
    ]);

    if (prosOutcome.status === 'rejected') throw prosOutcome.reason;
    if (customersOutcome.status === 'rejected') throw customersOutcome.reason;
    if (bookingsOutcome.status === 'rejected') throw bookingsOutcome.reason;

    const pros = prosOutcome.value;
    const customers = customersOutcome.value;
    const bookings = bookingsOutcome.value;
    const complaintsOutcome =
      complaintsSettled.status === 'fulfilled'
        ? complaintsSettled.value
        : { ok: false as const, error: complaintsSettled.reason };

    const complaintsAvailable = complaintsOutcome.ok;
    const complaints = complaintsOutcome.ok ? complaintsOutcome.rows : ([] as StoredComplaint[]);
    const complaintsTruncated = complaintsOutcome.ok && complaintsOutcome.rows.length >= 100;
    const complaintsMessage = complaintsOutcome.ok
      ? undefined
      : classifyFirestoreAdminError(complaintsOutcome.error).message;

    const rangedBookings = bookings.filter((b) => isWithinRange(b.createdAt, cutoffMs));
    const rangedComplaints = complaints.filter((c) => isWithinRange(c.createdAt, cutoffMs));
    const completedBookings = rangedBookings.filter((b) => b.status === 'COMPLETED' || b.status === 'WORK_COMPLETED' || b.status === 'CLOSED');
    const cancelledBookings = rangedBookings.filter((b) => b.status === 'CANCELLED');
    const activeBookings = rangedBookings.filter(
      (b) => !['COMPLETED', 'WORK_COMPLETED', 'CLOSED', 'CANCELLED', 'DRAFT'].includes(b.status)
    );
    const completionDurationsHours: number[] = [];
    for (const b of completedBookings) {
      if (b.createdAt && b.completedAt) {
        const diff = (new Date(b.completedAt).getTime() - new Date(b.createdAt).getTime()) / 3_600_000;
        if (Number.isFinite(diff) && diff >= 0 && diff < 24 * 90) {
          completionDurationsHours.push(diff);
        }
      }
    }
    const avgCompletionHours =
      completionDurationsHours.length > 0
        ? Number((completionDurationsHours.reduce((a, b) => a + b, 0) / completionDurationsHours.length).toFixed(1))
        : null;
    const assignedCount = rangedBookings.filter((b) => Boolean(b.assignedProId)).length;
    const providerAcceptanceRate =
      rangedBookings.length > 0 ? Math.round((assignedCount / rangedBookings.length) * 100) : null;

    const totalEntities = pros.length + customers.length + bookings.length + complaints.length;
    return {
      ok: true,
      statusCode: 200 as const,
      dataState: (totalEntities === 0 && complaintsAvailable ? 'EMPTY' : 'OK') as AdminDataState,
      complaintsState: (complaintsAvailable
        ? complaints.length === 0
          ? 'EMPTY'
          : 'OK'
        : 'DATABASE_UNAVAILABLE') as AdminDataState,
      complaintsMessage,
      complaintsTruncated,
      range,
      source: activeStore.mode,
      metrics: {
        totalCustomers: customers.length,
        totalProfessionals: pros.length,
        pendingVerification: pros.filter((p) => !p.isEligible && p.verificationStatus !== 'Verification Rejected' && !p.suspended && !p.deactivated).length,
        verifiedProfessionals: pros.filter((p) => p.isEligible && !p.suspended && !p.deactivated).length,
        rejectedProfessionals: pros.filter((p) => p.verificationStatus === 'Verification Rejected').length,
        suspendedProfessionals: pros.filter((p) => p.suspended || p.verificationStatus === 'Temporarily Suspended').length,
        activeBookings: activeBookings.length,
        completedBookings: completedBookings.length,
        cancelledBookings: cancelledBookings.length,
        openComplaints: complaintsAvailable
          ? rangedComplaints.filter((c) => ACTIVE_COMPLAINT_STATUSES.has(c.status)).length
          : null,
        disputesRequiringAttention: complaintsAvailable
          ? rangedComplaints.filter(
              (c) => ACTIVE_COMPLAINT_STATUSES.has(c.status) && (c.priorityReview || c.severity === 'HIGH' || c.severity === 'CRITICAL')
            ).length
          : null,
        avgCompletionHours,
        providerAcceptanceRate,
        customerSatisfactionScore: null,
        customerSatisfactionNote: 'Customer post-service ratings are not yet persisted to a verified server aggregate.',
      },
      recentSecurityEvents: runtimeEvents,
      runtimeSummary: getRuntimeEventSummary(),
    };
  } catch (err) {
    const classified = classifyFirestoreAdminError(err);
    return {
      ok: false,
      statusCode: 503 as const,
      dataState: 'DATABASE_UNAVAILABLE' as AdminDataState,
      code: 'DATA_STORE_UNAVAILABLE',
      blocker: classified.code === 'IAM_OR_CREDENTIALS_UNAVAILABLE' ? 'STARTER_TIER_NO_IAM' : 'FIRESTORE_ERROR',
      range,
      source: activeStore.mode,
      message: classified.message,
      metrics: null,
      recentSecurityEvents: runtimeEvents,
      runtimeSummary: getRuntimeEventSummary(),
    };
  }
}

export async function buildAdminTaxonomy(store?: AdminDataStore) {
  const activeStore = store ?? getAdminDataStore();
  let overrides: AdminTaxonomyOverride[] = [];
  let overrideState: AdminDataState = 'OK';
  let overrideNote = 'Live overrides loaded from Firestore.';
  try {
    overrides = await activeStore.listTaxonomyOverrides();
    if (overrides.length === 0) {
      overrideState = 'EMPTY';
      overrideNote = 'Showing canonical 4-phase baseline (no Firestore overrides saved yet).';
    }
  } catch (err) {
    const classified = classifyFirestoreAdminError(err);
    overrideState = 'DATABASE_UNAVAILABLE';
    overrideNote = classified.message;
  }

  const overrideMap = new Map(overrides.map((o) => [o.categoryId, o]));
  const categories: AdminTaxonomyCategory[] = SERVER_TAXONOMY_BASELINE.map((base) => {
    const ov = overrideMap.get(base.id);
    return {
      ...base,
      pilotActive: ov ? ov.pilotActive : base.pilotActive,
      shortDesc: ov ? ov.shortDesc : base.shortDesc,
      version: ov ? ov.version : 1,
      overrideUpdatedAt: ov?.updatedAt,
    };
  });

  const completeLocales = INDIAN_LANGUAGE_REGISTRY.filter((l) => l.coverage === 'COMPLETE').length;
  const inProgressLocales = INDIAN_LANGUAGE_REGISTRY.filter((l) => l.coverage === 'IN_PROGRESS').length;
  const unavailableLocales = INDIAN_LANGUAGE_REGISTRY.filter((l) => l.coverage === 'UNAVAILABLE').length;
  const rtlLocales = INDIAN_LANGUAGE_REGISTRY.filter((l) => l.dir === 'rtl').length;

  return {
    ok: true,
    statusCode: 200 as const,
    overrideState,
    overrideNote,
    canEditOverrides: overrideState !== 'DATABASE_UNAVAILABLE',
    summary: {
      phases: 4,
      categories: categories.length,
      subcategories: categories.reduce((sum, c) => sum + c.subcategoryCount, 0),
      pilotActiveCategories: categories.filter((c) => c.pilotActive).length,
    },
    localization: {
      totalRegisteredLocales: INDIAN_LANGUAGE_REGISTRY.length,
      completeLocales,
      inProgressLocales,
      unavailableLocales,
      rtlLocales,
      englishAuthoritativeLegalDocs: true,
    },
    categories,
  };
}

export async function buildAdminAnalytics(range: AdminDateRangeKey, store?: AdminDataStore) {
  const activeStore = store ?? getAdminDataStore();
  const cutoffMs = getDateCutoffMs(range);
  try {
    const [bookingsOutcome, prosOutcome, complaintsSettled] = await Promise.allSettled([
      activeStore.listBookings(),
      activeStore.listProfessionals(),
      getActiveComplaintStore()
        .listComplaints({ viewerUid: 'admin', viewerRole: 'ADMIN', limit: 100 })
        .then((rows) => ({ ok: true as const, rows }))
        .catch((err) => ({ ok: false as const, error: err })),
    ]);

    if (bookingsOutcome.status === 'rejected') throw bookingsOutcome.reason;
    if (prosOutcome.status === 'rejected') throw prosOutcome.reason;

    const bookings = bookingsOutcome.value;
    const pros = prosOutcome.value;
    const complaintsOutcome =
      complaintsSettled.status === 'fulfilled'
        ? complaintsSettled.value
        : { ok: false as const, error: complaintsSettled.reason };
    const complaintsAvailable = complaintsOutcome.ok;
    const complaints = complaintsOutcome.ok ? complaintsOutcome.rows : ([] as StoredComplaint[]);
    const complaintsTruncated = complaintsOutcome.ok && complaintsOutcome.rows.length >= 100;
    const complaintsMessage = complaintsOutcome.ok
      ? undefined
      : classifyFirestoreAdminError(complaintsOutcome.error).message;

    const rangedBookings = bookings.filter((b) => isWithinRange(b.createdAt, cutoffMs));
    const rangedComplaints = complaints.filter((c) => isWithinRange(c.createdAt, cutoffMs));

    const trendMap = new Map<string, { date: string; total: number; completed: number; cancelled: number }>();
    const categoryDemandMap = new Map<string, number>();
    const coarseGeoMap = new Map<string, { region: string; bookings: number }>();

    for (const b of rangedBookings) {
      const day = b.createdAt ? b.createdAt.slice(0, 10) : 'Unknown';
      const entry = trendMap.get(day) || { date: day, total: 0, completed: 0, cancelled: 0 };
      entry.total += 1;
      if (['COMPLETED', 'WORK_COMPLETED', 'CLOSED'].includes(b.status)) entry.completed += 1;
      if (b.status === 'CANCELLED') entry.cancelled += 1;
      trendMap.set(day, entry);

      categoryDemandMap.set(b.categoryId, (categoryDemandMap.get(b.categoryId) || 0) + 1);
      const regionKey = b.coarsePinPrefix !== 'UNKNOWN' ? `PIN ${b.coarsePinPrefix}` : b.coarseLocality || 'Unspecified';
      const g = coarseGeoMap.get(regionKey) || { region: regionKey, bookings: 0 };
      g.bookings += 1;
      coarseGeoMap.set(regionKey, g);
    }

    // Complaint resolution turnaround (hours)
    const resolutionHours: number[] = [];
    for (const c of rangedComplaints) {
      if ((c.status === 'RESOLVED' || c.status === 'CLOSED') && c.createdAt && c.updatedAt) {
        const diff = (new Date(c.updatedAt).getTime() - new Date(c.createdAt).getTime()) / 3_600_000;
        if (Number.isFinite(diff) && diff >= 0 && diff < 24 * 180) resolutionHours.push(diff);
      }
    }
    const avgComplaintResolutionHours =
      complaintsAvailable && resolutionHours.length > 0
        ? Number((resolutionHours.reduce((a, b) => a + b, 0) / resolutionHours.length).toFixed(1))
        : null;

    // Verification turnaround (hours) for reviewed pros
    const verifyHours: number[] = [];
    for (const p of pros) {
      if (p.isEligible && p.createdAt && p.updatedAt) {
        const diff = (new Date(p.updatedAt).getTime() - new Date(p.createdAt).getTime()) / 3_600_000;
        if (Number.isFinite(diff) && diff >= 0 && diff < 24 * 180) verifyHours.push(diff);
      }
    }
    const avgVerificationTurnaroundHours =
      verifyHours.length > 0
        ? Number((verifyHours.reduce((a, b) => a + b, 0) / verifyHours.length).toFixed(1))
        : null;

    const cancelledCount = rangedBookings.filter((b) => b.status === 'CANCELLED').length;
    return {
      ok: true,
      statusCode: 200 as const,
      dataState: (rangedBookings.length === 0 && rangedComplaints.length === 0 && complaintsAvailable ? 'EMPTY' : 'OK') as AdminDataState,
      complaintsState: (complaintsAvailable
        ? complaints.length === 0
          ? 'EMPTY'
          : 'OK'
        : 'DATABASE_UNAVAILABLE') as AdminDataState,
      complaintsMessage,
      complaintsTruncated,
      range,
      privacyNotice: 'Geographic demand is aggregated strictly at coarse PIN-3 / locality level with zero street addresses or coordinates.',
      summary: {
        totalBookings: rangedBookings.length,
        cancellationRatePct: rangedBookings.length > 0 ? Math.round((cancelledCount / rangedBookings.length) * 100) : null,
        avgVerificationTurnaroundHours,
        avgComplaintResolutionHours,
        totalComplaints: complaintsAvailable ? rangedComplaints.length : null,
      },
      bookingTrends: Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-30),
      categoryDemand: Array.from(categoryDemandMap.entries())
        .map(([categoryId, count]) => ({
          categoryId,
          label: SERVER_TAXONOMY_BASELINE.find((c) => c.id === categoryId)?.nameEn || categoryId,
          count,
        }))
        .sort((a, b) => b.count - a.count),
      coarseGeographicDemand: Array.from(coarseGeoMap.values()).sort((a, b) => b.bookings - a.bookings).slice(0, 15),
    };
  } catch (err) {
    const classified = classifyFirestoreAdminError(err);
    return {
      ok: false,
      statusCode: 503 as const,
      dataState: 'DATABASE_UNAVAILABLE' as AdminDataState,
      code: 'DATA_STORE_UNAVAILABLE',
      blocker: classified.code === 'IAM_OR_CREDENTIALS_UNAVAILABLE' ? 'STARTER_TIER_NO_IAM' : 'FIRESTORE_ERROR',
      range,
      message: classified.message,
    };
  }
}

export function buildGovernanceConfigSummary(deps: {
  isProd: boolean;
  authStatus: Record<string, unknown>;
  authorityStatus: Record<string, unknown>;
  rateLimitStatus: Record<string, unknown>;
  budgetGuardStatus: Record<string, unknown>;
  mapplsStatus: { configured: boolean; authMode: string };
  geminiConfigured: boolean;
  cloudinaryConfigured: boolean;
  otpSecretConfigured: boolean;
}) {
  const adminAuthMode = String(deps.authStatus.adminAuthMode || 'CLAIMS_AND_UID');
  return {
    generatedAt: new Date().toISOString(),
    environment: deps.isProd ? 'production' : 'development',
    secretValuesExposed: false,
    editableSettings: [
      {
        key: 'serviceTaxonomyOverrides',
        label: 'Service category pilot flags & descriptions',
        status: deps.authorityStatus.lastError === 'IAM_OR_CREDENTIALS_UNAVAILABLE' ? 'BLOCKED_NO_IAM' : 'IAM_GATED',
        location: 'Taxonomy section (server API)',
      },
    ],
    readOnlyEnvConfig: [
      { key: 'ADMIN_AUTH_MODE', value: adminAuthMode, description: 'Controls UID allowlist vs custom-claim admin gate.' },
      { key: 'FIREBASE_PROJECT_ID', value: String(deps.authStatus.projectId || 'NOT_CONFIGURED'), description: 'Configured Firebase project target.' },
      { key: 'FIRESTORE_DATABASE_ID', value: String(deps.authorityStatus.databaseId || 'NOT_CONFIGURED'), description: 'Named Firestore database instance.' },
      { key: 'DEVELOPER_ADMIN_UIDS', value: `${Number(deps.authStatus.developerUidAllowlistCount || 0)} configured (values hidden)`, description: 'Server-side allowlist count only; raw UIDs are never exposed.' },
      { key: 'ADMIN_REAUTH_MAX_AGE_SEC', value: `${Number(deps.authStatus.adminReauthMaxAgeSec || 900)}s`, description: 'Fresh sign-in window required for sensitive mutations.' },
      { key: 'FIREBASE_CHECK_REVOKED', value: Boolean(deps.authStatus.revocationCheckEnabled) ? 'enabled' : 'disabled', description: 'Revocation lookup requires IAM on Firebase Auth.' },
      { key: 'FIREBASE_APP_CHECK_ENFORCED', value: String(deps.authStatus.firebaseAppCheck || 'NOT_ENFORCED'), description: 'App Check enforcement status.' },
      { key: 'OTP_HMAC_SECRET', value: deps.otpSecretConfigured ? 'configured (hidden)' : 'not configured', description: 'Secret presence indicator for in-app 6-digit verification codes.' },
      { key: 'REDIS_URL', value: String(deps.rateLimitStatus.rateLimitingMode || 'IN_MEMORY_SINGLE_INSTANCE'), description: 'Rate-limiting backend mode.' },
      { key: 'GEMINI_API_KEY', value: deps.geminiConfigured ? 'configured (hidden)' : 'not configured', description: 'Optional AI classification provider.' },
      { key: 'CLOUDINARY_*', value: deps.cloudinaryConfigured ? 'configured (hidden)' : 'not configured', description: 'Optional private evidence media storage.' },
      { key: 'MAPPLS_*', value: deps.mapplsStatus.configured ? `configured (${deps.mapplsStatus.authMode})` : 'not configured', description: 'Optional Mappls geolocation provider.' },
    ],
    externalDashboardConfig: [
      { target: 'Render Dashboard', items: 'Environment variables, deploy rollback, runtime crash logs, health checks.' },
      { target: 'Firebase Console', items: 'Authorized domains, Google Sign-In provider, Firestore rules & indexes, usage quota.' },
      { target: 'GitHub Actions CI', items: 'Build, TypeScript, ESLint, 14 automated suites, and Firestore Emulator security tests.' },
    ],
    unavailableStarterTierFeatures: [
      { feature: 'Server-side Firestore Admin SDK reads/writes', reason: 'Requires Cloud Billing / roles/datastore.user IAM (unavailable on Starter Tier).' },
      { feature: 'Firebase Auth custom admin claims', reason: 'Requires roles/firebaseauth.admin IAM; direct browser admin reads stay locked.' },
      { feature: 'Firebase Auth MFA enrollment & verification', reason: 'Requires Identity Platform upgrade.' },
      { feature: 'Token revocation lookup (checkRevoked=true)', reason: 'Requires roles/firebaseauth.viewer IAM.' },
      { feature: 'Multi-instance Redis rate limiting', reason: 'No REDIS_URL configured (running single-instance in-memory mode).' },
    ],
    budgetGuardrails: deps.budgetGuardStatus,
  };
}

export function applyAdminProAction(
  action: z.infer<typeof AdminProVerificationSchema>['action']
) {
  return PRO_ACTION_MAP[action];
}

export function buildAuditEventHelper(params: {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  requestId?: string;
}): Omit<AdminAuditEntry, 'source'> {
  return {
    id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    actorId: params.actorId,
    actorRole: 'ADMIN',
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    summary: params.summary.slice(0, 300),
    outcome: params.outcome,
    requestId: params.requestId,
    createdAt: new Date().toISOString(),
  };
}

export function buildAnalyticsCsv(analytics: Awaited<ReturnType<typeof buildAdminAnalytics>>): string {
  if (!analytics.ok || !analytics.summary) return '';
  const rows: string[] = [];
  rows.push(['Section', 'Dimension', 'Metric', 'Value'].map(sanitizeCsvCell).join(','));
  rows.push(['Summary', analytics.range, 'Total Bookings', analytics.summary.totalBookings].map(sanitizeCsvCell).join(','));
  rows.push(['Summary', analytics.range, 'Cancellation Rate (%)', analytics.summary.cancellationRatePct ?? 'N/A'].map(sanitizeCsvCell).join(','));
  rows.push(['Summary', analytics.range, 'Avg Verification Turnaround (h)', analytics.summary.avgVerificationTurnaroundHours ?? 'N/A'].map(sanitizeCsvCell).join(','));
  rows.push(['Summary', analytics.range, 'Avg Complaint Resolution (h)', analytics.summary.avgComplaintResolutionHours ?? 'N/A'].map(sanitizeCsvCell).join(','));
  rows.push(['Summary', analytics.range, 'Total Complaints', analytics.summary.totalComplaints ?? 'Unavailable'].map(sanitizeCsvCell).join(','));
  for (const t of analytics.bookingTrends ?? []) {
    rows.push(['Trend', t.date, 'Total / Completed / Cancelled', `${t.total} / ${t.completed} / ${t.cancelled}`].map(sanitizeCsvCell).join(','));
  }
  for (const c of analytics.categoryDemand ?? []) {
    rows.push(['Category Demand', c.label, 'Bookings', c.count].map(sanitizeCsvCell).join(','));
  }
  for (const g of analytics.coarseGeographicDemand ?? []) {
    rows.push(['Coarse Geography', g.region, 'Bookings', g.bookings].map(sanitizeCsvCell).join(','));
  }
  return rows.join('\n');
}

export { COMPLAINT_STATUSES, logSecurityEvent };
