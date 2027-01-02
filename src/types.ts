export type AccountRole = 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';

export type CustomerVerificationStatus =
  | 'Email Verification Pending'
  | 'Email Verified'
  | 'Phone Verification Pending'
  | 'Phone Verified'
  | 'Basic Profile Complete';

export type ProfessionalVerificationStatus =
  | 'Registration Incomplete'
  | 'Documents Submitted'
  | 'Verification Pending'
  | 'Identity Verified'
  | 'Address Verified'
  | 'Professional Eligibility Checked'
  | 'Police Certificate Checked'
  | 'Fully Eligible'
  | 'Reverification Required'
  | 'Verification Rejected'
  | 'Temporarily Suspended'
  | 'Deactivated';

export type BookingStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'MATCHING'
  | 'SENT_TO_PROVIDERS'
  | 'PROVISIONALLY_ACCEPTED'
  | 'SLOT_NEGOTIATION'
  | 'MUTUAL_SLOT_ACCEPTED'
  | 'AGREEMENT_CONFIRMATION'
  | 'CHAT_OPEN'
  | 'MUTUAL_AGREEMENT_PENDING'
  | 'CONFIRMED'
  | 'PROVIDER_ARRIVED'
  | 'START_OTP_VERIFIED'
  | 'BEFORE_EVIDENCE_PENDING'
  | 'INSPECTION'
  | 'ESTIMATE_PENDING'
  | 'ESTIMATE_APPROVED'
  | 'IN_PROGRESS'
  | 'AFTER_EVIDENCE_PENDING'
  | 'COMPLETION_PENDING'
  | 'COMPLETED_PROVIDER_REPORTED'
  | 'USER_CONFIRMED_RESOLVED'
  | 'PARTIALLY_RESOLVED'
  | 'DISPUTED'
  | 'CANCELLED'
  | 'REOPENED'
  | 'CLOSED';

export type AddressLabelType = 'Home' | 'Work' | 'Other';

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

export type LocationSourceType =
  | 'MAPPLS'
  | 'PHOTON_OSM'
  | 'NOMINATIM_OSM'
  | 'INDIA_POST_PIN_API'
  | 'MAP_PIN'
  | 'MANUAL';

export interface StructuredLocation {
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  locality: string;
  city?: string;
  state?: string;
  postalCode?: string;
  placeId?: string;
  eLoc?: string;
  buildingNumber?: string;
  streetRoad?: string;
  landmark?: string;
  completeAddress?: string;
  localityVerified?: boolean;
  locationSource?: LocationSourceType;
  geohash?: string;
  locationUpdatedAt?: string;
}

/**
 * Strictly owner-isolated private customer address stored in `privateCustomerAddresses/{uid}`.
 * Never returned on public profiles, discovery cards, chat previews, notifications, or logs.
 */
export interface PrivateCustomerAddress {
  uid: string;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  completeAddress: string;
  buildingNumber: string;
  streetRoad: string;
  landmark: string;
  latitude?: number;
  longitude?: number;
  geohash?: string;
  eLoc?: string;
  placeId?: string;
  localityVerified: boolean;
  locationSource: LocationSourceType;
  updatedAt: string;
}

/**
 * Immutable, booking-scoped private address snapshot stored at
 * `serviceRequests/{requestId}/private/addressSnapshot`.
 * Updating the customer's profile address never mutates historical booking snapshots.
 */
export interface BookingAddressSnapshot {
  requestId: string;
  customerUid: string;
  snapshotVersion: number;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  buildingNumber: string;
  streetRoad: string;
  landmark: string;
  completeAddress: string;
  latitude?: number;
  longitude?: number;
  eLoc?: string;
  placeId?: string;
  localityVerified: boolean;
  locationSource: LocationSourceType;
  capturedAt: string;
}

export type AddressShareConsentStatus =
  | 'NOT_GRANTED'
  | 'GRANTED'
  | 'REVOKED'
  | 'INVALIDATED'
  | 'EXPIRED';

export interface AddressShareConsentState {
  status: AddressShareConsentStatus;
  consentId?: string;
  grantedByUid?: string;
  assignedProId?: string;
  slotVersion?: number;
  agreementVersion?: number;
  snapshotVersion?: number;
  grantedAt?: string;
  revokedAt?: string;
  invalidatedAt?: string;
  invalidatedReason?: string;
  expiresAt?: string;
}

/**
 * Safe approximate request preview shown to nearby eligible professionals (5–7 km max).
 * Strictly excludes house/flat/building number, street, landmark, complete address, and exact coords.
 */
export interface SafeNearbyRequestCard {
  requestId: string;
  repairId: string;
  categoryId: string;
  subtypeId?: string;
  issueTitle: string;
  status: string;
  urgency?: string;
  approxLocality: string;
  approxCity: string;
  approxState: string;
  displaySubtitle: 'Nearby service request · Within your service area';
  distanceBand: 'Within 5 km' | '5–7 km';
  approxDistanceLabel: 'Within 5 km' | '5–7 km';
  createdAt: string;
}

export interface SavedAddress extends StructuredLocation {
  id: string;
  label: string;
  addressLabel?: AddressLabelType;
  fullAddress: string;
  landmark?: string;
  isDefault?: boolean;
}

export interface UserProfile {
  uid: string;
  role: AccountRole;
  displayName: string;
  email: string;
  mobile: string;
  preferredLanguage: string;
  preferredLocality: string;
  photoUrl?: string;
  verificationStatus: CustomerVerificationStatus;
  savedAddresses: SavedAddress[];
  savedProfessionalIds?: string[];
  termsAcceptedAt?: string;
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationDocumentRecord {
  id: string;
  type: 'IDENTITY_COMPLIANT' | 'ADDRESS_PROOF' | 'TRADE_CERTIFICATE' | 'LICENSE' | 'TRAINING_EXPERIENCE' | 'POLICE_CERTIFICATE';
  label: string;
  fileName: string;
  status: 'SUBMITTED' | 'REVIEWED_APPROVED' | 'NEEDS_RESUBMISSION' | 'REJECTED';
  referenceLast4?: string;
  uploadedAt: string;
  reviewerNote?: string;
}

export interface ProfessionalProfile {
  uid: string;
  displayName: string;
  legalName?: string;
  email?: string;
  mobile?: string;
  photoUrl: string;
  primaryCategory: string;
  secondaryCategories: string[];
  subcategories: string[];
  skills: string[];
  specializations: string[];
  yearsExperience: number;
  description: string;
  serviceAreas: string[];
  locality: string;
  lat: number;
  lng: number;
  formattedAddress?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  placeId?: string;
  eLoc?: string;
  serviceRadiusKm?: number;
  geohash?: string;
  locationUpdatedAt?: string;
  distanceKm: number;
  visitCharge: number;
  expectedArrivalMin: number;
  availability: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  workingDays: string[];
  workingHours: string;
  verificationStatus: ProfessionalVerificationStatus;
  verificationSnapshotLabel: string;
  isEligible: boolean;
  completedJobs: number;
  confirmedResolutions: number;
  rating: number;
  responseRate: number;
  cancellationRate: number;
  disputeCount: number;
  residentialAddress?: string;
  policeCheckStatus?: string;
  licenseRef?: string;
  reviewNotes?: string;
  documents?: VerificationDocumentRecord[];
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiClassificationResult {
  categoryId: string;
  categoryName: string;
  subcategory: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  symptoms: string[];
  reason: string;
  missingDetails?: string[];
  followUpQuestions: string[];
  structuredSummary: string;
  safetyNote?: string;
  source: 'GEMINI_BACKEND' | 'DEMO_FALLBACK';
}

export interface ProviderInvitation {
  proId: string;
  proName: string;
  requestId: string;
  userId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CLOSED_OTHER_ACCEPTED' | 'CANCELLED';
  visitCharge: number;
  respondedAt?: string;
}

export interface AgreementVersion {
  version: number;
  proposedBy: string;
  proposedByRole: 'USER' | 'SERVICE_PROFESSIONAL';
  visitCharge: number;
  inspectionTerms: string;
  initialEstimate: number;
  expectedArrival: string;
  materialPartsTerms?: string;
  additionalRequirements: string;
  additionalConditions?: string;
  notes: string;
  userConfirmed: boolean;
  proConfirmed: boolean;
  createdAt: string;
  updatedAt: string;
}

export type WeekdayShort = 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export interface BlockedTimePeriod {
  id: string;
  date: string; // YYYY-MM-DD in provider timezone
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  reason?: string;
}

export interface ProviderAvailabilitySchedule {
  proId: string;
  timezone: string; // IANA timezone, default Asia/Kolkata
  workingDays: WeekdayShort[];
  startHour: number; // 6..20
  endHour: number; // 7..21
  blockedDates: string[]; // YYYY-MM-DD[]
  blockedPeriods: BlockedTimePeriod[];
  updatedAt: string;
}

export interface TimeSlotWindow {
  date: string; // YYYY-MM-DD in `timezone`
  startTime: string; // HH:00 (06:00..20:00)
  endTime: string; // HH:00 (07:00..21:00)
  timezone: string; // IANA timezone, default Asia/Kolkata
  startUtc: string; // ISO-8601 UTC timestamp
  endUtc: string; // ISO-8601 UTC timestamp
}

export type SlotProposalStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SUPERSEDED' | 'CONFIRMED' | 'EXPIRED';

export interface SlotProposalRecord extends TimeSlotWindow {
  id: string;
  requestId: string;
  repairId: string;
  proposedBy: string;
  proposedByName: string;
  proposedByRole: 'USER' | 'SERVICE_PROFESSIONAL';
  version: number;
  status: SlotProposalStatus;
  userConfirmed: boolean;
  proConfirmed: boolean;
  note?: string;
  respondedBy?: string;
  respondedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'SYSTEM';
  body: string;
  messageType?: 'TEXT' | 'SLOT_PROPOSAL';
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
    status: SlotProposalStatus;
    note?: string;
  };
  createdAt: string;
}

export interface EvidenceRecord {
  id: string;
  repairId: string;
  stage: 'BEFORE' | 'AFTER';
  uploaderId: string;
  mediaType: 'video' | 'image' | 'skipped';
  fileName?: string;
  durationSec?: number;
  storageProvider: 'CLOUDINARY' | 'LOCAL_PREVIEW_ONLY' | 'EXCEPTION_LOGGED';
  url?: string;
  skippedReason?: string;
  createdAt: string;
}

export interface EstimateItem {
  id: string;
  description: string;
  amount: number;
  kind: 'INITIAL' | 'ADDITIONAL';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';
  createdAt: string;
}

export interface TimelineEntry {
  at: string;
  actor: string;
  label: string;
  status: BookingStatus;
}

export interface ServiceRequestRecord {
  id: string;
  repairId: string;
  userId: string;
  userName: string;
  assignedProId: string | null;
  assignedProName: string | null;
  categoryId: string;
  subcategory: string;
  problemText: string;
  discoveryMediaName?: string;
  aiSummary?: string;
  aiRecommendedCategory?: string;
  status: BookingStatus;
  visitCharge: number;
  initialEstimate: number;
  approvedEstimate: number;
  additionalWork: EstimateItem[];
  finalReportedPrice?: number;
  customerConfirmedPaid?: number;
  agreementVersion: number;
  userAgreedVersion: number;
  proAgreedVersion: number;
  requestedSlot?: TimeSlotWindow;
  scheduledSlot?: TimeSlotWindow & {
    version: number;
    proposalId: string;
    status: 'PENDING' | 'MUTUAL_ACCEPTED' | 'CONFIRMED';
    userConfirmedVersion: number;
    proConfirmedVersion: number;
    confirmedAt?: string;
  };
  slotProposalVersion?: number;
  slotProposals?: SlotProposalRecord[];
  agreements: AgreementVersion[];
  invitations: ProviderInvitation[];
  messages: ChatMessage[];
  /** Public approximate locality summary ONLY (never street, flat, building, landmark, or exact coords). */
  approxLocality?: string;
  approxCity?: string;
  approxState?: string;
  approxGeohash?: string;
  addressShareConsent?: AddressShareConsentState;
  privateAddress?: {
    fullAddress: string;
    buildingNumber?: string;
    streetRoad?: string;
    landmark?: string;
    contactPhone?: string;
    latitude?: number;
    longitude?: number;
    locality?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    eLoc?: string;
    placeId?: string;
  };
  startOtp?: string;
  completionOtp?: string;
  startCodeVerifiedAt?: string;
  startCodeVerifiedByProId?: string;
  completionCodeVerifiedAt?: string;
  completionCodeVerifiedByProId?: string;
  proReportedCompletionAt?: string;
  evidence: EvidenceRecord[];
  resolution?: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED';
  warrantyNote?: string;
  feedback?: {
    rating: number;
    comment: string;
    submittedAt: string;
  };
  complaintRef?: string;
  timeline: TimelineEntry[];
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RepairCardRecord {
  id: string;
  requestId: string;
  userId: string;
  proId: string;
  proName: string;
  proVerificationSnapshot: string;
  categoryId: string;
  subcategory: string;
  problemText: string;
  aiRecommendedCategory?: string;
  visitCharge: number;
  initialEstimate: number;
  approvedEstimate: number;
  additionalWorkTotal: number;
  finalReportedPrice: number;
  customerConfirmedPaid: number;
  hasPriceDiscrepancy: boolean;
  beforeEvidenceSummary: string;
  afterEvidenceSummary: string;
  startVerificationStatus?: 'PENDING' | 'VERIFIED' | 'NOT_APPLICABLE';
  startVerifiedAt?: string;
  completionVerificationStatus?: 'PENDING' | 'VERIFIED' | 'NOT_APPLICABLE';
  completionVerifiedAt?: string;
  proReportedCompletionAt?: string;
  completionStatus: string;
  resolutionStatus: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED';
  warrantyNote?: string;
  feedback?: { rating: number; comment: string };
  complaintRef?: string;
  complaintResolution?: string;
  timeline: TimelineEntry[];
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ComplaintCategory =
  | 'Service Not Completed'
  | 'Poor or Unsatisfactory Work'
  | 'Unexpected Charges'
  | 'Professional Did Not Arrive'
  | 'Customer Unavailable / Dispute'
  | 'Misconduct or Inappropriate Behaviour'
  | 'Damage to Property'
  | 'Payment Dispute'
  | 'Safety Concern'
  | 'Verification or Identity Concern'
  | 'Platform Technical Issue'
  | 'Other';

export type ComplaintSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ComplaintStatus =
  | 'SUBMITTED'
  | 'ACKNOWLEDGED'
  | 'UNDER_REVIEW'
  | 'WAITING_FOR_CUSTOMER'
  | 'WAITING_FOR_PROFESSIONAL'
  | 'ACTION_REQUIRED'
  | 'RESOLVED'
  | 'REJECTED'
  | 'APPEALED'
  | 'CLOSED'
  // Legacy compatibility statuses retained for older existing sample/Firestore documents
  | 'OPEN'
  | 'PRO_RESPONDED';

export interface ComplaintMessageRecord {
  id: string;
  complaintId: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  visibility: 'PARTICIPANTS' | 'INTERNAL_ADMIN';
  body: string;
  createdAt: string;
}

export interface ComplaintEvidenceRecord {
  id: string;
  complaintId: string;
  uploaderId: string;
  uploaderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  fileName: string;
  mediaType: 'image' | 'video' | 'document';
  cloudinaryPublicId?: string;
  note?: string;
  createdAt: string;
}

export interface ComplaintTimelineEntry {
  at: string;
  actorId: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  action: string;
  fromStatus?: string;
  toStatus?: string;
  note: string;
}

export interface ComplaintRecord {
  id: string;
  requestId: string;
  repairId: string;
  raisedBy: string;
  raisedByName: string;
  raisedByRole?: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  againstProId: string;
  againstProName: string;
  customerUid?: string;
  assignedProId?: string;
  status: ComplaintStatus;
  category?: ComplaintCategory;
  subject?: string;
  reason: string;
  details: string;
  severity?: ComplaintSeverity;
  priorityReview?: boolean;
  preferredContactMethod?: 'IN_APP' | 'EMAIL' | 'PHONE';
  consentGiven?: boolean;
  proResponse?: string;
  adminNotes?: string;
  assignedReviewer?: string;
  resolutionNote?: string;
  rejectionReason?: string;
  appealReason?: string;
  appealEligible?: boolean;
  appealedAt?: string;
  nextExpectedAction?: string;
  legalHold?: boolean;
  evidenceCount?: number;
  evidenceRefs?: ComplaintEvidenceRecord[];
  messages?: ComplaintMessageRecord[];
  auditHistory?: ComplaintTimelineEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  recipientId: string;
  recipientRole: AccountRole;
  title: string;
  body: string;
  read: boolean;
  refId?: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorId: string;
  actorRole: AccountRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

// ---- Privacy, Consent & India Regulatory Compliance Types ----
export type ComplianceControlStatus =
  | 'IMPLEMENTED'
  | 'TESTED AND PASSED'
  | 'IMPLEMENTED BUT NOT LIVE-VERIFIED'
  | 'REQUIRES CREDENTIALS'
  | 'REQUIRES DEPLOYMENT'
  | 'REQUIRES LEGAL REVIEW'
  | 'NOT IMPLEMENTED'
  | 'NOT APPLICABLE';

export type ConsentPurposeId =
  | 'TERMS_OF_SERVICE'
  | 'CORE_BOOKING_FULFILLMENT'
  | 'PRECISE_LOCATION_POST_CONFIRM'
  | 'AI_PROBLEM_CLASSIFICATION'
  | 'EVIDENCE_MEDIA_RECORDING'
  | 'SERVICE_NOTIFICATIONS'
  | 'MARKETING_COMMUNICATIONS';

export interface ConsentRecord {
  id: string;
  userId: string;
  purposeId: ConsentPurposeId;
  granted: boolean;
  noticeVersion: string;
  source: 'PRIVACY_CENTER' | 'SIGNUP_NOTICE' | 'BOOKING_PROMPT';
  recordedAt: string;
  withdrawnAt?: string;
}

export type PrivacyRequestType =
  | 'ACCESS_SUMMARY'
  | 'DATA_EXPORT'
  | 'CORRECTION'
  | 'ERASURE'
  | 'CONSENT_WITHDRAWAL'
  | 'NOMINATION'
  | 'GRIEVANCE';

export type PrivacyRequestStatus =
  | 'RECEIVED'
  | 'ACKNOWLEDGED'
  | 'IN_REVIEW'
  | 'HOLD_LEGAL_RETENTION'
  | 'COMPLETED'
  | 'REJECTED_WITH_REASON';

export interface PrivacyRequestRecord {
  id: string;
  userId: string;
  userRole: AccountRole;
  requestType: PrivacyRequestType;
  status: PrivacyRequestStatus;
  subject: string;
  details: string;
  nomineeName?: string;
  nomineeContact?: string;
  acknowledgementDueAt: string;
  resolutionDueAt: string;
  responseNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type IncidentFramework = 'CERT_IN_CYBER' | 'DPDP_PERSONAL_DATA_BREACH' | 'DUAL_TRACK';

export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface IncidentRegisterRecord {
  id: string;
  title: string;
  framework: IncidentFramework;
  severity: IncidentSeverity;
  category: string;
  status: 'OPEN' | 'CONTAINED' | 'REPORTED_INITIAL' | 'REPORTED_DETAILED' | 'CLOSED';
  detectedAt: string;
  certInRequired: boolean;
  certInDueAt?: string;
  certInReportedAt?: string;
  dpdpBreachRequired: boolean;
  dpdpInitialNoticeStatus?: 'PENDING' | 'NOT_APPLICABLE' | 'SENT_WITHOUT_DELAY';
  dpdpDetailedDueAt?: string;
  dpdpDetailedReportedAt?: string;
  affectedPrincipalCount?: number;
  containmentSummary: string;
  evidencePreserved: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DataRetentionRunRecord {
  id: string;
  runMode: 'DRY_RUN' | 'MANUAL_REVIEW';
  scope: string;
  evaluatedCount: number;
  eligibleForAnonymisation: number;
  heldForLegalException: number;
  summary: string;
  executedBy: string;
  createdAt: string;
}

export interface OptionalPrivacyPrefs {
  aiAssistance: boolean;
  locationEnhancement: boolean;
  evidenceMetadata: boolean;
  productUpdates: boolean;
}

export interface FirstVisitPrivacyPreferences {
  version: string;
  decision: 'ACCEPT_ALL' | 'REJECT_ALL' | 'CUSTOM';
  optional: OptionalPrivacyPrefs;
  decidedAt: string;
}

export type ProductFeedbackCategory =
  | 'BUG_OR_UI'
  | 'FEATURE_IDEA'
  | 'ACCESSIBILITY'
  | 'HELP_OR_POLICY'
  | 'GENERAL';

export interface ProductFeedbackRecord {
  id: string;
  userId: string;
  userRole: AccountRole;
  category: ProductFeedbackCategory;
  rating?: number;
  subject: string;
  message: string;
  pagePath?: string;
  status: 'NEW';
  isDemo?: boolean;
  createdAt: string;
}
