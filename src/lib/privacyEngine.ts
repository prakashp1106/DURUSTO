/**
 * Pure, deterministic Privacy, Consent, Retention & Dual Breach-Timeline Engine.
 * Zero network side effects — directly testable in Node and usable in React UI.
 */
import { DATA_PURPOSE_REGISTRY, PRIVACY_NOTICE_VERSION } from '../data/complianceRegistry';
import type {
  BookingStatus,
  ComplaintRecord,
  ConsentPurposeId,
  ConsentRecord,
  ProfessionalProfile,
  RepairCardRecord,
  ServiceRequestRecord,
  UserProfile,
} from '../types';

const CERT_IN_HOURS = 6;
const DPDP_RULE7_DETAILED_HOURS = 72;
const GRIEVANCE_ACK_HOURS = 48;
const GRIEVANCE_RESOLUTION_DAYS = 30;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function formatIstTimestamp(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return 'Invalid timestamp';
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return `${ist.toISOString().replace('T', ' ').slice(0, 19)} IST (+05:30)`;
}

/**
 * Computes strictly separate CERT-In (6-hr cyber incident) vs
 * DPDP Rule 7 (initial without delay + 72-hr detailed) statutory deadlines.
 */
export function calculateDualIncidentDeadlines(detectedAtIso: string, options: {
  certInRequired: boolean;
  dpdpBreachRequired: boolean;
}): {
  detectedAtIst: string;
  certInDueAt: string | null;
  certInDueIst: string | null;
  dpdpInitialGuideline: string | null;
  dpdpDetailedDueAt: string | null;
  dpdpDetailedDueIst: string | null;
} {
  const detectedMs = Date.parse(detectedAtIso);
  if (!Number.isFinite(detectedMs)) {
    throw new Error('INVALID_DETECTION_TIMESTAMP');
  }
  const certInDue = options.certInRequired ? new Date(detectedMs + CERT_IN_HOURS * 3600_000) : null;
  const dpdpDetailedDue = options.dpdpBreachRequired
    ? new Date(detectedMs + DPDP_RULE7_DETAILED_HOURS * 3600_000)
    : null;

  return {
    detectedAtIst: formatIstTimestamp(new Date(detectedMs)),
    certInDueAt: certInDue ? certInDue.toISOString() : null,
    certInDueIst: certInDue ? formatIstTimestamp(certInDue) : null,
    dpdpInitialGuideline: options.dpdpBreachRequired
      ? 'Without delay upon becoming aware (DPDP Rule 7 — commences 13 May 2027)'
      : null,
    dpdpDetailedDueAt: dpdpDetailedDue ? dpdpDetailedDue.toISOString() : null,
    dpdpDetailedDueIst: dpdpDetailedDue ? formatIstTimestamp(dpdpDetailedDue) : null,
  };
}

export function calculateGrievanceSlaDeadlines(receivedAtIso: string): {
  acknowledgementDueAt: string;
  resolutionDueAt: string;
} {
  const ms = Date.parse(receivedAtIso);
  if (!Number.isFinite(ms)) {
    throw new Error('INVALID_RECEIVED_TIMESTAMP');
  }
  return {
    acknowledgementDueAt: new Date(ms + GRIEVANCE_ACK_HOURS * 3600_000).toISOString(),
    resolutionDueAt: new Date(ms + GRIEVANCE_RESOLUTION_DAYS * 86400_000).toISOString(),
  };
}

export interface ConsentSnapshotEntry {
  purposeId: ConsentPurposeId;
  granted: boolean;
  noticeVersion: string;
  isStaleVersion: boolean;
  recordedAt?: string;
}

export function evaluateConsentState(records: ConsentRecord[]): ConsentSnapshotEntry[] {
  const latestByPurpose = new Map<ConsentPurposeId, ConsentRecord>();
  for (const r of records) {
    const prev = latestByPurpose.get(r.purposeId);
    if (!prev) {
      latestByPurpose.set(r.purposeId, r);
      continue;
    }
    const rTime = Date.parse(r.recordedAt || '') || 0;
    const pTime = Date.parse(prev.recordedAt || '') || 0;
    if (rTime > pTime) {
      latestByPurpose.set(r.purposeId, r);
    } else if (rTime === pTime && (!r.granted || Boolean(r.withdrawnAt))) {
      // Safe tie-breaker: withdrawal beats grant on identical timestamp
      latestByPurpose.set(r.purposeId, r);
    }
  }
  return DATA_PURPOSE_REGISTRY.map((def) => {
    const rec = latestByPurpose.get(def.id);
    if (!rec) {
      // STRICT DENY BY DEFAULT for every purpose requiring consent (incl. AI & marketing)
      return {
        purposeId: def.id,
        granted: def.consentRequired ? false : def.id === 'SERVICE_NOTIFICATIONS',
        noticeVersion: PRIVACY_NOTICE_VERSION,
        isStaleVersion: false,
      };
    }
    const isStale = rec.noticeVersion !== PRIVACY_NOTICE_VERSION;
    return {
      purposeId: def.id,
      granted: Boolean(!isStale && rec.granted && !rec.withdrawnAt),
      noticeVersion: rec.noticeVersion,
      isStaleVersion: isStale,
      recordedAt: rec.recordedAt,
    };
  });
}

export type AiConsentStatus = 'GRANTED' | 'MISSING' | 'DENIED' | 'REVOKED' | 'STALE_VERSION';

export type TermsAcceptanceStatus = 'ACCEPTED' | 'REQUIRED' | 'UPDATE_REQUIRED';

function sortConsentRecordsDesc(records: ConsentRecord[]): ConsentRecord[] {
  return [...records].sort((a, b) => {
    const rTime = Date.parse(b.recordedAt || '') || 0;
    const pTime = Date.parse(a.recordedAt || '') || 0;
    if (rTime !== pTime) return rTime - pTime;
    // Safe tie-breaker: withdrawal/denial always beats grant on identical timestamp
    const aDenied = !a.granted || Boolean(a.withdrawnAt);
    const bDenied = !b.granted || Boolean(b.withdrawnAt);
    if (aDenied !== bDenied) return aDenied ? -1 : 1;
    return b.id.localeCompare(a.id);
  });
}

/**
 * Pure, deterministic evaluator for optional AI problem classification consent.
 * Strictly deny-by-default: missing, denied, revoked, or outdated version ALWAYS blocks.
 */
export function evaluateAiConsentStatus(
  records: ConsentRecord[],
  requiredNoticeVersion: string = PRIVACY_NOTICE_VERSION
): { status: AiConsentStatus; latestRecord: ConsentRecord | null } {
  const aiRecords = sortConsentRecordsDesc(
    records.filter((r) => r.purposeId === 'AI_PROBLEM_CLASSIFICATION')
  );
  if (aiRecords.length === 0) {
    return { status: 'MISSING', latestRecord: null };
  }
  const latest = aiRecords[0];
  if (latest.noticeVersion !== requiredNoticeVersion) {
    return { status: 'STALE_VERSION', latestRecord: latest };
  }
  if (!latest.granted) {
    return { status: latest.withdrawnAt ? 'REVOKED' : 'DENIED', latestRecord: latest };
  }
  if (latest.withdrawnAt) {
    return { status: 'REVOKED', latestRecord: latest };
  }
  return { status: 'GRANTED', latestRecord: latest };
}

/**
 * Pure, deterministic evaluator for mandatory Terms of Service acceptance.
 * Semantically separate from optional AI or marketing consent.
 */
export function evaluateTermsAcceptance(
  records: ConsentRecord[],
  requiredTermsVersion: string,
  legacyTermsAcceptedAt?: string
): { status: TermsAcceptanceStatus; latestRecord: ConsentRecord | null } {
  const termsRecords = sortConsentRecordsDesc(
    records.filter((r) => r.purposeId === 'TERMS_OF_SERVICE' && r.granted && !r.withdrawnAt)
  );
  if (termsRecords.length > 0) {
    const latest = termsRecords[0];
    if (latest.noticeVersion === requiredTermsVersion) {
      return { status: 'ACCEPTED', latestRecord: latest };
    }
    return { status: 'UPDATE_REQUIRED', latestRecord: latest };
  }
  // Existing users who had a prior non-empty legacy acceptance timestamp (from before
  // versioned TERMS_OF_SERVICE records) are asked to acknowledge the updated version
  // rather than being falsely treated as newly accepted.
  if (legacyTermsAcceptedAt && legacyTermsAcceptedAt.trim().length > 0) {
    return { status: 'UPDATE_REQUIRED', latestRecord: null };
  }
  return { status: 'REQUIRED', latestRecord: null };
}

/**
 * Produces a deterministic, Firestore-safe (<=128 chars) document ID for a user's
 * acceptance of a specific Terms version so concurrent clicks/tabs cannot create
 * duplicate acceptance records in the append-only consentRecords collection.
 */
export function buildDeterministicTermsRecordId(userId: string, termsVersion: string): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'user';
  const safeVer = termsVersion.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'v1';
  // Lightweight FNV-1a 32-bit digest avoids colliding truncated long UIDs
  let hash = 0x811c9dc5;
  const fullKey = `${userId}:${termsVersion}`;
  for (let i = 0; i < fullKey.length; i += 1) {
    hash ^= fullKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const digest = (hash >>> 0).toString(16).padStart(8, '0');
  return `terms_${safeUid}_${digest}_${safeVer}`.slice(0, 128);
}

/**
 * Plain-language labels so customer-facing UI never exposes raw internal identifiers
 * such as AI_PROBLEM_CLASSIFICATION or CORE_BOOKING_FULFILLMENT.
 */
export function formatConsentPurposeLabel(purposeId: ConsentPurposeId): string {
  switch (purposeId) {
    case 'TERMS_OF_SERVICE':
      return 'Terms of Service';
    case 'CORE_BOOKING_FULFILLMENT':
      return 'Core Booking & Account Service';
    case 'PRECISE_LOCATION_POST_CONFIRM':
      return 'Location & Post-Confirmation Address Sharing';
    case 'AI_PROBLEM_CLASSIFICATION':
      return 'Optional Automated Problem Assistance';
    case 'EVIDENCE_MEDIA_RECORDING':
      return 'Before & After Service Evidence Metadata';
    case 'SERVICE_NOTIFICATIONS':
      return 'Operational & Safety Notifications';
    case 'MARKETING_COMMUNICATIONS':
      return 'Optional Product Updates & Offers';
    default:
      return purposeId;
  }
}

const ACTIVE_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'DRAFT',
  'SUBMITTED',
  'MATCHING',
  'SENT_TO_PROVIDERS',
  'PROVISIONALLY_ACCEPTED',
  'CHAT_OPEN',
  'MUTUAL_AGREEMENT_PENDING',
  'CONFIRMED',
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
  'DISPUTED',
  'REOPENED',
]);

export interface ErasureEligibilityResult {
  canHardDeleteProfile: boolean;
  recommendedAction: 'HARD_DELETE_ELIGIBLE' | 'HOLD_AND_ANONYMISE_ONLY' | 'BLOCKED_ACTIVE_OBLIGATIONS';
  blockingReasons: string[];
  legalHoldCount: number;
  activeBookingCount: number;
  openComplaintCount: number;
  repairCardCount: number;
}

export function evaluateErasureEligibility(input: {
  userId: string;
  requests: ServiceRequestRecord[];
  complaints: ComplaintRecord[];
  repairCards: RepairCardRecord[];
}): ErasureEligibilityResult {
  const userRequests = input.requests.filter(
    (r) => r.userId === input.userId || r.assignedProId === input.userId
  );
  const activeBookings = userRequests.filter((r) => ACTIVE_BOOKING_STATUSES.has(r.status));
  const openComplaints = input.complaints.filter(
    (c) =>
      (c.raisedBy === input.userId || c.againstProId === input.userId) &&
      c.status !== 'CLOSED' &&
      c.status !== 'RESOLVED'
  );
  const userCards = input.repairCards.filter(
    (c) => c.userId === input.userId || c.proId === input.userId
  );

  const blockingReasons: string[] = [];
  if (activeBookings.length > 0) {
    blockingReasons.push(
      `${activeBookings.length} active or disputed booking(s) must close before account erasure.`
    );
  }
  if (openComplaints.length > 0) {
    blockingReasons.push(
      `${openComplaints.length} open complaint/appeal(s) are under dispute-resolution legal hold.`
    );
  }
  if (userCards.length > 0) {
    blockingReasons.push(
      `${userCards.length} historical Repair Card(s) may require statutory financial/warranty retention (de-identification applies instead of hard deletion).`
    );
  }

  const legalHoldCount = openComplaints.length + userCards.length;
  if (activeBookings.length > 0 || openComplaints.length > 0) {
    return {
      canHardDeleteProfile: false,
      recommendedAction: 'BLOCKED_ACTIVE_OBLIGATIONS',
      blockingReasons,
      legalHoldCount,
      activeBookingCount: activeBookings.length,
      openComplaintCount: openComplaints.length,
      repairCardCount: userCards.length,
    };
  }
  if (userCards.length > 0) {
    return {
      canHardDeleteProfile: false,
      recommendedAction: 'HOLD_AND_ANONYMISE_ONLY',
      blockingReasons,
      legalHoldCount,
      activeBookingCount: 0,
      openComplaintCount: 0,
      repairCardCount: userCards.length,
    };
  }
  return {
    canHardDeleteProfile: true,
    recommendedAction: 'HARD_DELETE_ELIGIBLE',
    blockingReasons: [],
    legalHoldCount: 0,
    activeBookingCount: 0,
    openComplaintCount: 0,
    repairCardCount: 0,
  };
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Generates an owner-scoped portable JSON summary of the signed-in user's own data.
 * Never includes server secrets, admin notes, or other users' private records.
 */
export function buildUserDataExportSummary(input: {
  profile: UserProfile;
  requests: ServiceRequestRecord[];
  repairCards: RepairCardRecord[];
  complaints: ComplaintRecord[];
  consents: ConsentRecord[];
}): Record<string, unknown> {
  const uid = input.profile.uid;
  return {
    exportSchema: 'durusto.data-principal-export.v1',
    exportedAt: new Date().toISOString(),
    noticeVersion: PRIVACY_NOTICE_VERSION,
    account: {
      uid: input.profile.uid,
      role: input.profile.role,
      displayName: input.profile.displayName,
      email: input.profile.email,
      mobile: input.profile.mobile,
      preferredLanguage: input.profile.preferredLanguage,
      preferredLocality: input.profile.preferredLocality,
      savedAddressesCount: input.profile.savedAddresses.length,
      termsAcceptedAt: input.profile.termsAcceptedAt,
    },
    savedAddresses: input.profile.savedAddresses,
    consentHistory: input.consents.filter((c) => c.userId === uid),
    bookings: input.requests
      .filter((r) => r.userId === uid)
      .map((r) => ({
        id: r.id,
        repairId: r.repairId,
        categoryId: r.categoryId,
        subcategory: r.subcategory,
        status: r.status,
        visitCharge: r.visitCharge,
        approvedEstimate: r.approvedEstimate,
        agreementVersion: r.agreementVersion,
        createdAt: r.createdAt,
      })),
    repairCards: input.repairCards
      .filter((c) => c.userId === uid)
      .map((c) => ({
        id: c.id,
        requestId: c.requestId,
        categoryId: c.categoryId,
        resolutionStatus: c.resolutionStatus,
        finalReportedPrice: c.finalReportedPrice,
        customerConfirmedPaid: c.customerConfirmedPaid,
        createdAt: c.createdAt,
      })),
    complaintsRaisedByUser: input.complaints
      .filter((c) => c.raisedBy === uid)
      .map((c) => ({
        id: c.id,
        repairId: c.repairId,
        status: c.status,
        reason: c.reason,
        details: c.details,
        createdAt: c.createdAt,
        // Note: internal adminNotes intentionally excluded from export
      })),
  };
}

/**
 * Generates an owner-scoped portable JSON summary for a signed-in Service Professional.
 * Excludes internal admin review notes, customer private addresses, and other users' data.
 */
export function buildProDataExportSummary(input: {
  profile: ProfessionalProfile;
  requests: ServiceRequestRecord[];
  repairCards: RepairCardRecord[];
  complaints: ComplaintRecord[];
  consents: ConsentRecord[];
}): Record<string, unknown> {
  const uid = input.profile.uid;
  return {
    exportSchema: 'durusto.data-principal-pro-export.v1',
    exportedAt: new Date().toISOString(),
    noticeVersion: PRIVACY_NOTICE_VERSION,
    professionalAccount: {
      uid: input.profile.uid,
      displayName: input.profile.displayName,
      primaryCategory: input.profile.primaryCategory,
      secondaryCategories: input.profile.secondaryCategories,
      locality: input.profile.locality,
      visitCharge: input.profile.visitCharge,
      availability: input.profile.availability,
      verificationStatus: input.profile.verificationStatus,
      isEligible: input.profile.isEligible,
      completedJobs: input.profile.completedJobs,
      confirmedResolutions: input.profile.confirmedResolutions,
      documentsMetadataCount: (input.profile.documents || []).length,
    },
    consentHistory: input.consents.filter((c) => c.userId === uid),
    assignedBookings: input.requests
      .filter((r) => r.assignedProId === uid)
      .map((r) => ({
        id: r.id,
        repairId: r.repairId,
        categoryId: r.categoryId,
        subcategory: r.subcategory,
        status: r.status,
        visitCharge: r.visitCharge,
        approvedEstimate: r.approvedEstimate,
        agreementVersion: r.agreementVersion,
        createdAt: r.createdAt,
        // Note: exact customer privateAddress intentionally excluded from general export
      })),
    repairCards: input.repairCards
      .filter((c) => c.proId === uid)
      .map((c) => ({
        id: c.id,
        requestId: c.requestId,
        categoryId: c.categoryId,
        resolutionStatus: c.resolutionStatus,
        finalReportedPrice: c.finalReportedPrice,
        customerConfirmedPaid: c.customerConfirmedPaid,
        createdAt: c.createdAt,
      })),
    complaintsInvolvingPro: input.complaints
      .filter((c) => c.againstProId === uid || c.raisedBy === uid)
      .map((c) => ({
        id: c.id,
        repairId: c.repairId,
        status: c.status,
        reason: c.reason,
        proResponse: c.proResponse,
        createdAt: c.createdAt,
        // Note: internal adminNotes intentionally excluded
      })),
  };
}
