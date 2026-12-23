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
  locationUpdatedAt?: string;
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
  termsAcceptedAt: string;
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

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'SYSTEM';
  body: string;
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
  agreements: AgreementVersion[];
  invitations: ProviderInvitation[];
  messages: ChatMessage[];
  privateAddress?: {
    fullAddress: string;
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
  completionStatus: string;
  resolutionStatus: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED';
  warrantyNote?: string;
  feedback?: { rating: number; comment: string };
  complaintRef?: string;
  timeline: TimelineEntry[];
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ComplaintRecord {
  id: string;
  requestId: string;
  repairId: string;
  raisedBy: string;
  raisedByName: string;
  againstProId: string;
  againstProName: string;
  status: 'OPEN' | 'UNDER_REVIEW' | 'PRO_RESPONDED' | 'RESOLVED' | 'APPEALED' | 'CLOSED';
  reason: string;
  details: string;
  proResponse?: string;
  adminNotes?: string;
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
