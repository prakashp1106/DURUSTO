import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import proAvatarPlumberImg from '../assets/images/pro_avatar_plumber_1798021946113.jpg';
import { auth, googleProvider, testFirestoreConnection } from '../lib/firebase';
import { authorizedFetch } from '../lib/apiClient';
import { mapFirebaseAuthError } from '../lib/firebaseAuthErrors';
import { canRevealExactAddress, canTransition } from '../lib/bookingStateMachine';
import {
  buildDefaultAvailabilitySchedule,
  checkSlotAgainstAvailability,
  formatSlotSummary,
  validateOneHourSlot,
} from '../lib/scheduling';
import {
  acceptRequestSchedulingApi,
  addEvidenceMetadataFs,
  adminUpdateComplaintFs,
  adminUpdateProVerificationFs,
  appendAuditLogFs,
  cancelScheduledBookingApi,
  checkAdminAuthorization,
  checkDeterministicTermsRecordFs,
  classifyConsentReadError,
  clearClientSchedulingIdempotencyKeys,
  closeCompetingInvitationsFs,
  confirmAgreementTx,
  confirmScheduledBookingApi,
  createAndDispatchRequestFs,
  createComplaintFs,
  createProductFeedbackFs,
  createSlotProposalApi,
  ensureAndHydrateAccount,
  getPrivateAddressFs,
  linkComplaintToRepairCardFs,
  markNotificationReadFs,
  proposeAgreementTx,
  recordTermsAcceptanceFs,
  rejectInvitationFs,
  respondSlotProposalApi,
  respondToComplaintFs,
  saveConsentRecordFs,
  saveCustomerOnboardingFs,
  savePrivateAddressFs,
  saveProfessionalApplicationFs,
  saveRepairCardFs,
  sendChatMessageFs,
  submitProVerificationDocFs,
  subscribeAllRequestsAdmin,
  subscribeAuditLogsAdmin,
  subscribeComplaints,
  subscribeNotifications,
  subscribeOwnProductFeedback,
  subscribeProAssignedRequests,
  subscribeProfessionals,
  subscribeProInvitationGroup,
  subscribeProInvitedRequests,
  subscribeProviderAvailabilityFs,
  subscribeRepairCards,
  subscribeRequestSubcollections,
  subscribeUserConsents,
  subscribeUserRequests,
  transitionBookingTx,
  updateProviderAvailabilityApi,
  updateProProfileFs,
  updateUserProfileFs,
} from '../lib/firestoreService';
import {
  isCustomerOnboardingComplete,
  needsProfessionalOnboarding,
  type RoleMismatchInfo,
} from '../lib/onboarding';
import { clearAiConsentHint, setAiConsentHint } from '../lib/apiClient';
import {
  buildFirstVisitPreferences,
  FIRST_VISIT_PREFS_KEY,
  OPTIONAL_PURPOSE_MAPPINGS,
  parseFirstVisitPreferences,
  shouldShowFirstVisitBanner,
} from '../lib/firstVisitPrefs';
import { navigateTo } from '../lib/routing';
import {
  buildDeterministicTermsRecordId,
  evaluateAiConsentStatus,
  evaluateTermsAcceptance,
  type AiConsentStatus,
  type TermsAcceptanceStatus,
} from '../lib/privacyEngine';
import { PRIVACY_NOTICE_VERSION, TERMS_VERSION, type PolicyDocId } from '../data/policyContent';
import { detectSuggestedLanguage, getLanguageMeta } from '../data/i18n';
import {
  getPackLoadError,
  getPackLoadState,
  loadLanguagePack,
  subscribePackChanges,
  type LanguagePackLoadState,
} from '../lib/languagePackManager';
import { stopAllVoiceActivity } from '../lib/voiceAssist';
import {
  generateDemoOtp,
  generateRepairId,
  INITIAL_AUDIT_LOGS,
  INITIAL_SAMPLE_COMPLAINTS,
  INITIAL_SAMPLE_REPAIR_CARDS,
  INITIAL_SAMPLE_REQUESTS,
  SAMPLE_PROFESSIONALS,
  USER_AVATAR_IMAGE,
} from '../data/sampleData';
import type {
  AccountRole,
  AgreementVersion,
  AuditLogRecord,
  BookingStatus,
  ChatMessage,
  ComplaintRecord,
  ConsentPurposeId,
  ConsentRecord,
  EstimateItem,
  EvidenceRecord,
  FirstVisitPrivacyPreferences,
  NotificationRecord,
  OptionalPrivacyPrefs,
  ProductFeedbackCategory,
  ProductFeedbackRecord,
  ProfessionalProfile,
  ProfessionalVerificationStatus,
  ProviderAvailabilitySchedule,
  ProviderInvitation,
  RepairCardRecord,
  SavedAddress,
  ServiceRequestRecord,
  SlotProposalRecord,
  TimeSlotWindow,
  UserProfile,
  VerificationDocumentRecord,
} from '../types';

export interface IntegrationStatus {
  firebaseConnected: boolean;
  geminiConfigured: boolean;
  cloudinaryConfigured: boolean;
}

interface RegisterUserInput {
  displayName: string;
  email: string;
  mobile: string;
  preferredLanguage: string;
  preferredLocality: string;
  termsAccepted?: boolean;
  aiConsentOptIn?: boolean;
}

interface RegisterProInput {
  legalName: string;
  displayName: string;
  email: string;
  mobile: string;
  residentialAddress: string;
  locality: string;
  primaryCategory: string;
  subcategories: string[];
  skills: string[];
  yearsExperience: number;
  description: string;
  visitCharge: number;
  workingDays: string[];
  workingHours: string;
  preferredLanguage: string;
  termsAccepted?: boolean;
  aiConsentOptIn?: boolean;
}

type AgreementTermsInput = Pick<
  AgreementVersion,
  | 'visitCharge'
  | 'inspectionTerms'
  | 'initialEstimate'
  | 'expectedArrival'
  | 'materialPartsTerms'
  | 'additionalRequirements'
  | 'additionalConditions'
  | 'notes'
>;

export interface AdminSessionMeta {
  authMode: 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';
  hasCustomClaim: boolean;
  mfaVerified: boolean;
  mfaStatus: 'VERIFIED_ON_TOKEN' | 'UNAVAILABLE_STARTER_TIER' | 'REQUIRED_NOT_VERIFIED';
  revocationCheckEnabled: boolean;
  directFirestoreAdminEnabled: boolean;
  privateCustomerAddressesExposed: boolean;
  authAgeSec: number;
  reauthMaxAgeSec: number;
  authFresh: boolean;
}

export interface ConsentDiagnostic {
  code: string;
  operation: string;
  path: string;
  requestId?: string;
  message: string;
}

interface DurustoContextValue {
  // Environment & theme
  lang: string;
  setLang: (code: string) => void;
  hasSelectedLanguage: boolean;
  confirmInitialLanguage: (code: string) => void;
  languagePickerOpen: boolean;
  openLanguagePicker: () => void;
  closeLanguagePicker: () => void;
  langPackState: LanguagePackLoadState;
  langPackError: string | null;
  retryLangPackLoad: () => void;
  isDark: boolean;
  toggleDark: () => void;
  integrations: IntegrationStatus;

  // Auth & Role
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  activeRole: AccountRole | null;
  isSandboxMode: boolean;
  isAuthorizedAdmin: boolean;
  adminSessionMeta: AdminSessionMeta | null;
  dbLoading: boolean;
  dbError: string | null;
  clearDbError: () => void;
  setActiveRequestId: (id: string | null) => void;
  currentUserProfile: UserProfile | null;
  currentProProfile: ProfessionalProfile | null;
  roleMismatchNotice: RoleMismatchInfo | null;
  clearRoleMismatchNotice: () => void;
  needsOnboarding: boolean;
  saveCustomerOnboarding: (input: {
    displayName: string;
    mobile: string;
    preferredLanguage: string;
    preferredLocality: string;
    termsAccepted: boolean;
    aiConsentOptIn?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  saveProfessionalApplication: (
    input: {
      displayName: string;
      legalName: string;
      mobile: string;
      residentialAddress: string;
      licenseRef?: string;
      primaryCategory: string;
      subcategories: string[];
      skills: string[];
      yearsExperience: number;
      description: string;
      locality: string;
      lat?: number;
      lng?: number;
      formattedAddress?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      placeId?: string;
      eLoc?: string;
      serviceRadiusKm?: number;
      visitCharge: number;
      workingDays: string[];
      workingHours: string;
      termsAccepted: boolean;
    },
    mode: 'DRAFT' | 'SUBMIT'
  ) => Promise<{ ok: boolean; error?: string; status?: ProfessionalVerificationStatus }>;
  signInWithGoogle: (intendedRole: AccountRole) => Promise<void>;
  verifyDeveloperIdentity: () => Promise<{
    ok: boolean;
    uid?: string;
    emailVerified?: boolean;
    mfaVerified?: boolean;
    mfaStatus?: 'VERIFIED_ON_TOKEN' | 'UNAVAILABLE_STARTER_TIER' | 'REQUIRED_NOT_VERIFIED';
    authMode?: 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';
    hasCustomClaim?: boolean;
    adminAuthorized: boolean;
    authAgeSec?: number;
    reauthMaxAgeSec?: number;
    authFresh?: boolean;
    error?: string;
    code?: string;
  }>;
  signInWithEmailPassword: (
    email: string,
    password: string,
    intendedRole: AccountRole
  ) => Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string }>;
  signUpCustomerWithEmailPassword: (input: {
    displayName: string;
    email: string;
    password: string;
    mobile: string;
    preferredLanguage: string;
    preferredLocality: string;
    termsAccepted: boolean;
    aiConsentOptIn?: boolean;
  }) => Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string; verificationEmailSent?: boolean }>;
  signUpProWithEmailPassword: (input: {
    legalName: string;
    displayName: string;
    email: string;
    password: string;
    mobile: string;
    residentialAddress: string;
    licenseRef?: string;
    locality: string;
    lat?: number;
    lng?: number;
    formattedAddress?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    placeId?: string;
    eLoc?: string;
    serviceRadiusKm?: number;
    primaryCategory: string;
    subcategories: string[];
    skills: string[];
    yearsExperience: number;
    description: string;
    visitCharge: number;
    workingDays: string[];
    workingHours: string;
    preferredLanguage: string;
    termsAccepted: boolean;
  }) => Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string; verificationEmailSent?: boolean }>;
  sendPasswordReset: (email: string) => Promise<{ ok: boolean; error?: string; code?: string }>;
  resendVerificationEmail: () => Promise<{ ok: boolean; error?: string }>;
  registerUserAccount: (input: RegisterUserInput, useSandbox: boolean) => Promise<void>;
  registerProAccount: (input: RegisterProInput, useSandbox: boolean) => Promise<void>;
  enterSandboxRole: (role: AccountRole) => void;
  signOut: () => Promise<void>;

  // Data collections
  professionals: ProfessionalProfile[];
  requests: ServiceRequestRecord[];
  repairCards: RepairCardRecord[];
  complaints: ComplaintRecord[];
  notifications: NotificationRecord[];
  auditLogs: AuditLogRecord[];

  // Authoritative privacy, consent & policy state
  consentRecords: ConsentRecord[];
  consentLoading: boolean;
  consentError: string | null;
  consentDiagnostic: ConsentDiagnostic | null;
  retryConsentSync: () => void;
  aiConsentStatus: AiConsentStatus | 'LOADING' | 'ERROR';
  termsStatus: TermsAcceptanceStatus | 'LOADING' | 'ERROR';
  grantOrWithdrawConsent: (
    purposeId: ConsentPurposeId,
    granted: boolean,
    source: ConsentRecord['source']
  ) => Promise<{ ok: boolean; error?: string }>;
  acceptCurrentTerms: (
    source?: ConsentRecord['source']
  ) => Promise<{ ok: boolean; error?: string }>;
  activePolicyDoc: PolicyDocId | null;
  openPolicyViewer: (docId: PolicyDocId) => void;
  closePolicyViewer: () => void;

  // First-visit browser privacy preferences (strictly separate from Terms & live consent proof)
  firstVisitPrefs: FirstVisitPrivacyPreferences | null;
  showFirstVisitBanner: boolean;
  privacyPrefsModalOpen: boolean;
  openPrivacyPreferences: () => void;
  closePrivacyPreferences: () => void;
  saveFirstVisitPreferences: (
    decision: FirstVisitPrivacyPreferences['decision'],
    optional?: OptionalPrivacyPrefs
  ) => Promise<{ ok: boolean; error?: string; syncedLiveCount: number }>;

  // Global navigation drawer, Help Centre & separate Product Feedback workflow
  guestView: 'home' | 'find-pros' | 'services';
  setGuestView: (view: 'home' | 'find-pros' | 'services') => void;
  navigatePortalTab: (tab: string) => void;
  globalNavOpen: boolean;
  openGlobalNav: () => void;
  closeGlobalNav: () => void;
  helpCenterOpen: boolean;
  openHelpCenter: () => void;
  closeHelpCenter: () => void;
  feedbackModalOpen: boolean;
  openFeedbackModal: () => void;
  closeFeedbackModal: () => void;
  contactUsOpen: boolean;
  openContactUs: () => void;
  closeContactUs: () => void;
  diagnosticsCoverageOpen: boolean;
  openDiagnosticsCoverage: () => void;
  closeDiagnosticsCoverage: () => void;
  openOfficialSupport: () => void;
  productFeedbackList: ProductFeedbackRecord[];
  submitProductFeedback: (input: {
    category: ProductFeedbackCategory;
    rating?: number;
    subject: string;
    message: string;
    pagePath?: string;
  }) => Promise<{ ok: boolean; error?: string; isDemo: boolean }>;

  // Profile actions
  updateUserProfile: (patch: Partial<Pick<UserProfile, 'displayName' | 'mobile' | 'preferredLocality' | 'preferredLanguage'>>) => void;
  toggleSavedProfessional: (proId: string) => void;
  addSavedAddress: (addr: Omit<SavedAddress, 'id'>) => void;
  removeSavedAddress: (id: string) => void;
  setDefaultSavedAddress: (id: string) => void;
  updateProProfile: (patch: Partial<ProfessionalProfile>) => void;
  submitProVerificationDoc: (docInput: Omit<VerificationDocumentRecord, 'id' | 'status' | 'uploadedAt'>) => void;

  // Admin actions
  adminUpdateProVerification: (proId: string, status: ProfessionalVerificationStatus, isEligible: boolean, note?: string) => void;
  adminUpdateComplaint: (complaintId: string, status: ComplaintRecord['status'], adminNotes: string) => void;

  // Booking Engine actions
  providerAvailabilityMap: Record<string, ProviderAvailabilitySchedule>;
  updateProviderAvailability: (
    schedule: ProviderAvailabilitySchedule
  ) => Promise<{ ok: boolean; message?: string }>;
  createAndDispatchRequest: (payload: {
    categoryId: string;
    subcategory: string;
    problemText: string;
    aiSummary?: string;
    aiRecommendedCategory?: string;
    discoveryMediaName?: string;
    selectedProIds: string[];
    requestedSlot?: TimeSlotWindow;
  }) => Promise<ServiceRequestRecord | null>;
  acceptInvitation: (requestId: string, proId: string) => Promise<{ ok: boolean; reason?: string }>;
  rejectInvitation: (requestId: string, proId: string) => void;
  sendChatMessage: (requestId: string, body: string, senderRole: 'USER' | 'SERVICE_PROFESSIONAL') => void;
  proposeSlot: (
    requestId: string,
    slotInput: { date: string; startTime: string; endTime: string; timezone?: string; note?: string },
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ) => Promise<{ ok: boolean; message?: string }>;
  respondSlotProposal: (
    requestId: string,
    proposalId: string,
    decision: 'ACCEPT' | 'REJECT',
    expectedVersion: number,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ) => Promise<{ ok: boolean; message?: string }>;
  confirmScheduledBooking: (
    requestId: string,
    expectedSlotVersion: number,
    expectedAgreementVersion: number,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ) => Promise<{ ok: boolean; message?: string }>;
  proposeAgreement: (
    requestId: string,
    terms: AgreementTermsInput,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ) => Promise<{ ok: boolean; message?: string }>;
  confirmAgreementVersion: (requestId: string, version: number, byRole: 'USER' | 'SERVICE_PROFESSIONAL') => void;
  savePrivateAddress: (
    requestId: string,
    addr: NonNullable<ServiceRequestRecord['privateAddress']>
  ) => void;
  cancelRequest: (requestId: string, reason?: string) => void;
  markProviderArrived: (requestId: string) => void;
  verifyStartOtp: (requestId: string, entered: string) => boolean;
  addEvidenceRecord: (requestId: string, record: Omit<EvidenceRecord, 'id' | 'createdAt' | 'repairId' | 'uploaderId'>) => void;
  submitEstimate: (requestId: string, amount: number, description: string, kind: 'INITIAL' | 'ADDITIONAL') => void;
  respondToEstimate: (requestId: string, itemId: string, decision: 'APPROVED' | 'REJECTED') => void;
  startWorkInProgress: (requestId: string) => void;
  advanceToCompletionOtp: (requestId: string) => void;
  verifyCompletionAndReport: (requestId: string, enteredOtp: string, finalPrice: number, warrantyNote?: string) => boolean;
  confirmCustomerResolution: (
    requestId: string,
    resolution: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED',
    paidAmount: number,
    feedback?: { rating: number; comment: string }
  ) => RepairCardRecord | null;
  raiseComplaint: (payload: { requestId: string; repairId: string; againstProId: string; againstProName: string; reason: string; details: string }) => ComplaintRecord;
  respondToComplaint: (complaintId: string, responseText: string) => void;
  markNotificationRead: (id: string) => void;
  resetSandboxData: () => void;
}

const DurustoContext = createContext<DurustoContextValue | null>(null);
const SANDBOX_KEY = 'durusto_sandbox_state_v2';
const DEMO_CONSENTS_KEY = 'durusto_demo_consents_v1';
const DEMO_FEEDBACK_KEY = 'durusto_demo_feedback_v1';

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createInitialSandboxUser(): UserProfile {
  return {
    uid: 'demo_user_anita',
    role: 'USER',
    displayName: 'Anita Rao',
    email: 'anita.rao@example.com',
    mobile: '+91 98450 11223',
    preferredLanguage: 'en',
    preferredLocality: 'Indiranagar, Bengaluru',
    photoUrl: USER_AVATAR_IMAGE,
    verificationStatus: 'Basic Profile Complete',
    savedAddresses: [
      {
        id: 'addr_home',
        label: 'Home',
        fullAddress: 'Flat 302, Banyan Court, 12th Main, Indiranagar, Bengaluru 560038',
        landmark: 'Opposite Metro Pillar 64',
        locality: 'Indiranagar',
      },
    ],
    savedProfessionalIds: ['demo_pro_ramesh'],
    termsAcceptedAt: '2026-12-01T09:00:00.000Z',
    isDemo: true,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: nowIso(),
  };
}

function createInitialSandboxNotifications(): NotificationRecord[] {
  return [
    {
      id: 'notif_welcome',
      recipientId: 'demo_user_anita',
      recipientRole: 'USER',
      title: 'Welcome to DURUSTO Demo Experience',
      body: 'Every sample profile and booking action here is clearly labeled so you can explore the full trust workflow safely.',
      read: false,
      createdAt: nowIso(),
    },
    {
      id: 'notif_pro_welcome',
      recipientId: 'demo_pro_ramesh',
      recipientRole: 'SERVICE_PROFESSIONAL',
      title: 'Verification record active (Sample)',
      body: 'Your sample profile is marked Fully Eligible for Plumbing requests in Indiranagar.',
      read: false,
      createdAt: nowIso(),
    },
  ];
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message);
      if (parsed && typeof parsed.error === 'string') return parsed.error;
    } catch {
      // plain Error message
    }
    return err.message;
  }
  return String(err || 'Database operation failed.');
}

function mergeRequests(base: ServiceRequestRecord[], incoming: ServiceRequestRecord[]): ServiceRequestRecord[] {
  const map = new Map<string, ServiceRequestRecord>();
  base.forEach((r) => map.set(r.id, r));
  incoming.forEach((r) => map.set(r.id, r));
  return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const DurustoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<string>(() => {
    try {
      return localStorage.getItem('durusto_lang') || detectSuggestedLanguage();
    } catch {
      return 'en';
    }
  });
  const [hasSelectedLanguage, setHasSelectedLanguage] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem('durusto_lang_selected_v1') === '1' &&
        Boolean(localStorage.getItem('durusto_lang'))
      );
    } catch {
      return false;
    }
  });
  const [languagePickerOpen, setLanguagePickerOpen] = useState<boolean>(false);
  const [, setLocaleBundleTick] = useState<number>(0);
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('durusto_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [integrations, setIntegrations] = useState<IntegrationStatus>({
    firebaseConnected: false,
    geminiConfigured: false,
    cloudinaryConfigured: false,
  });

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [activeRole, setActiveRole] = useState<AccountRole | null>(null);
  const [isSandboxMode, setIsSandboxMode] = useState(false);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  // Strictly in-memory server-verified developer admin posture (NEVER persisted to localStorage/sessionStorage).
  const [adminSessionMeta, setAdminSessionMeta] = useState<AdminSessionMeta | null>(null);
  const hasDirectFirestoreAdmin = isAuthorizedAdmin && (adminSessionMeta ? adminSessionMeta.hasCustomClaim : true);
  const [dbLoading, setDbLoading] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  // Separate Sandbox state vs Live Firestore state so mock and real records NEVER mix.
  const [sandboxUser, setSandboxUser] = useState<UserProfile | null>(null);
  const [sandboxPros, setSandboxPros] = useState<ProfessionalProfile[]>(SAMPLE_PROFESSIONALS);
  const [activeSandboxProUid, setActiveSandboxProUid] = useState<string>('demo_pro_ramesh');
  const [sandboxRequests, setSandboxRequests] = useState<ServiceRequestRecord[]>(INITIAL_SAMPLE_REQUESTS);
  const [sandboxRepairCards, setSandboxRepairCards] = useState<RepairCardRecord[]>(INITIAL_SAMPLE_REPAIR_CARDS);
  const [sandboxComplaints, setSandboxComplaints] = useState<ComplaintRecord[]>(INITIAL_SAMPLE_COMPLAINTS);
  const [sandboxNotifications, setSandboxNotifications] = useState<NotificationRecord[]>(createInitialSandboxNotifications);
  const [sandboxAuditLogs, setSandboxAuditLogs] = useState<AuditLogRecord[]>(INITIAL_AUDIT_LOGS);

  const [liveUser, setLiveUser] = useState<UserProfile | null>(null);
  const [liveOwnPro, setLiveOwnPro] = useState<ProfessionalProfile | null>(null);
  const [livePros, setLivePros] = useState<ProfessionalProfile[]>([]);
  const [liveAssignedReqs, setLiveAssignedReqs] = useState<ServiceRequestRecord[]>([]);
  const [liveInvitedReqs, setLiveInvitedReqs] = useState<ServiceRequestRecord[]>([]);
  const [liveUserReqs, setLiveUserReqs] = useState<ServiceRequestRecord[]>([]);
  const [liveAdminReqs, setLiveAdminReqs] = useState<ServiceRequestRecord[]>([]);
  const [liveProInvitations, setLiveProInvitations] = useState<ProviderInvitation[]>([]);
  const [liveRepairCards, setLiveRepairCards] = useState<RepairCardRecord[]>([]);
  const [liveComplaints, setLiveComplaints] = useState<ComplaintRecord[]>([]);
  const [liveNotifications, setLiveNotifications] = useState<NotificationRecord[]>([]);
  const [liveAuditLogs, setLiveAuditLogs] = useState<AuditLogRecord[]>([]);

  // Global policy viewer state (available on EntryScreen, AuthPortal, and Dashboards)
  const [activePolicyDoc, setActivePolicyDoc] = useState<PolicyDocId | null>(null);

  // First-visit browser privacy preferences (UI preference ONLY — never proof of live consent)
  const [firstVisitPrefs, setFirstVisitPrefs] = useState<FirstVisitPrivacyPreferences | null>(() => {
    try {
      return parseFirstVisitPreferences(localStorage.getItem(FIRST_VISIT_PREFS_KEY));
    } catch {
      return null;
    }
  });
  const [privacyPrefsModalOpen, setPrivacyPrefsModalOpen] = useState(false);

  // Global navigation drawer, Help Centre, and separate Product Feedback state
  const [guestView, setGuestView] = useState<'home' | 'find-pros' | 'services'>('home');
  const [globalNavOpen, setGlobalNavOpen] = useState(false);
  const [helpCenterOpen, setHelpCenterOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [contactUsOpen, setContactUsOpen] = useState(false);
  const [diagnosticsCoverageOpen, setDiagnosticsCoverageOpen] = useState(false);
  const [roleMismatchNotice, setRoleMismatchNotice] = useState<RoleMismatchInfo | null>(null);
  const clearRoleMismatchNotice = useCallback(() => setRoleMismatchNotice(null), []);
  const [demoFeedbackList, setDemoFeedbackList] = useState<ProductFeedbackRecord[]>(() => {
    try {
      const raw = localStorage.getItem(DEMO_FEEDBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as ProductFeedbackRecord[];
      }
    } catch {
      // ignore corrupt cache
    }
    return [];
  });
  const [liveFeedbackList, setLiveFeedbackList] = useState<ProductFeedbackRecord[]>([]);

  // Strictly separated Demo consents (localStorage) vs Live authoritative Firestore consents
  const [demoConsents, setDemoConsents] = useState<ConsentRecord[]>(() => {
    try {
      const raw = localStorage.getItem(DEMO_CONSENTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as ConsentRecord[];
      }
    } catch {
      // ignore corrupt cache
    }
    return [];
  });
  const [liveConsents, setLiveConsents] = useState<ConsentRecord[]>([]);
  const [liveConsentOwnerUid, setLiveConsentOwnerUid] = useState<string | null>(null);
  const [liveConsentLoadedUid, setLiveConsentLoadedUid] = useState<string | null>(null);
  const [liveConsentError, setLiveConsentError] = useState<string | null>(null);
  const [liveConsentDiagnostic, setLiveConsentDiagnostic] = useState<ConsentDiagnostic | null>(null);
  const [serverTermsFallback, setServerTermsFallback] = useState<{
    uid: string;
    status: TermsAcceptanceStatus;
  } | null>(null);
  const [consentRetryTick, setConsentRetryTick] = useState(0);

  // Refs synced synchronously so onIdTokenChanged never downgrades a server-verified
  // UID_ALLOWLIST_ONLY developer admin session due to absent custom claims.
  const adminSessionMetaRef = useRef<AdminSessionMeta | null>(null);
  adminSessionMetaRef.current = adminSessionMeta;
  const firebaseUserUidRef = useRef<string | null>(null);
  firebaseUserUidRef.current = firebaseUser?.uid ?? null;
  const activeRoleRef = useRef<AccountRole | null>(null);
  activeRoleRef.current = activeRole;

  // Active request subcollection caches (live only)
  const [subMessages, setSubMessages] = useState<Record<string, ChatMessage[]>>({});
  const [subAgreements, setSubAgreements] = useState<Record<string, AgreementVersion[]>>({});
  const [subInvitations, setSubInvitations] = useState<Record<string, ProviderInvitation[]>>({});
  const [subEvidence, setSubEvidence] = useState<Record<string, EvidenceRecord[]>>({});
  const [subSlotProposals, setSubSlotProposals] = useState<Record<string, SlotProposalRecord[]>>({});
  const [subPrivateAddr, setSubPrivateAddr] = useState<Record<string, ServiceRequestRecord['privateAddress']>>({});
  const [providerAvailabilityMap, setProviderAvailabilityMap] = useState<Record<string, ProviderAvailabilitySchedule>>(() => {
    const seeded: Record<string, ProviderAvailabilitySchedule> = {};
    SAMPLE_PROFESSIONALS.forEach((p) => {
      seeded[p.uid] = buildDefaultAvailabilitySchedule({
        proId: p.uid,
        workingDays: p.workingDays,
        workingHours: p.workingHours,
      });
    });
    return seeded;
  });

  // Avoid duplicate competing-invitation cleanup calls
  const syncedClosedReqIds = useRef<Set<string>>(new Set());
  // Guard to prevent onAuthStateChanged from overwriting explicit signInWithGoogle role hydration
  const signingInRef = useRef(false);
  // Ignore stale asynchronous hydration when the authenticated account changes.
  const authHydrationGenerationRef = useRef(0);
  // Keep latest language without tearing down Firebase Auth listener on language switch.
  const langRef = useRef(lang);
  // Deduplicate concurrent Terms acceptance clicks/submissions for the active user+version.
  const inFlightTermsRef = useRef<Promise<{ ok: boolean; error?: string }> | null>(null);

  const isLive = !isSandboxMode && Boolean(firebaseUser);

  const clearDbError = useCallback(() => setDbError(null), []);
  const reportDbError = useCallback((err: unknown) => {
    const msg = extractErrorMessage(err);
    setDbError(msg);
    console.warn('DURUSTO Firestore error:', msg);
  }, []);

  // Derived active collections
  const currentUserProfile = isLive ? liveUser : sandboxUser;
  const professionals = useMemo(() => {
    if (!isLive) return sandboxPros;
    if (liveOwnPro && !livePros.some((p) => p.uid === liveOwnPro.uid)) {
      return [liveOwnPro, ...livePros];
    }
    return livePros.map((p) => (liveOwnPro && p.uid === liveOwnPro.uid ? { ...p, ...liveOwnPro } : p));
  }, [isLive, liveOwnPro, livePros, sandboxPros]);

  const currentProProfile = isLive
    ? liveOwnPro ?? (firebaseUser ? livePros.find((p) => p.uid === firebaseUser.uid) ?? null : null)
    : sandboxPros.find((p) => p.uid === activeSandboxProUid) ?? sandboxPros[0] ?? null;

  const requests = useMemo(() => {
    if (!isLive) return sandboxRequests;
    let combined: ServiceRequestRecord[] = [];
    if (activeRole === 'ADMIN') combined = liveAdminReqs;
    else if (activeRole === 'SERVICE_PROFESSIONAL') combined = mergeRequests(liveAssignedReqs, liveInvitedReqs);
    else combined = liveUserReqs;

    return combined.map((req) => {
      const ownInv = liveProInvitations.filter((i) => i.requestId === req.id);
      const reqInvs = subInvitations[req.id] ?? (ownInv.length > 0 ? ownInv : req.invitations);
      // Reflect competing invitations closed accurately on the pro view without reading sibling docs
      const normalizedInvs = reqInvs.map((inv) =>
        req.assignedProId && req.assignedProId !== inv.proId && inv.status === 'PENDING'
          ? { ...inv, status: 'CLOSED_OTHER_ACCEPTED' as const }
          : inv
      );
      return {
        ...req,
        messages: subMessages[req.id] ?? req.messages,
        agreements: subAgreements[req.id] ?? req.agreements,
        invitations: normalizedInvs,
        evidence: subEvidence[req.id] ?? req.evidence,
        slotProposals: subSlotProposals[req.id] ?? req.slotProposals ?? [],
        privateAddress: subPrivateAddr[req.id] ?? req.privateAddress,
      };
    });
  }, [
    isLive,
    activeRole,
    liveAdminReqs,
    liveAssignedReqs,
    liveInvitedReqs,
    liveUserReqs,
    liveProInvitations,
    sandboxRequests,
    subMessages,
    subAgreements,
    subInvitations,
    subEvidence,
    subSlotProposals,
    subPrivateAddr,
  ]);

  const repairCards = isLive ? liveRepairCards : sandboxRepairCards;
  const complaints = isLive ? liveComplaints : sandboxComplaints;
  const notifications = isLive ? liveNotifications : sandboxNotifications;
  const auditLogs = isLive ? liveAuditLogs : sandboxAuditLogs;

  // Apply theme
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('durusto_theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  // Subscribe to downloadable language pack state updates for instant app-wide re-rendering
  useEffect(() => {
    return subscribePackChanges(() => {
      setLocaleBundleTick((n) => n + 1);
    });
  }, []);

  // Apply language, locale, text direction (RTL/LTR), and script font stack immediately
  useEffect(() => {
    langRef.current = lang;
    const meta = getLanguageMeta(lang);
    document.documentElement.lang = meta.locale || meta.code;
    document.documentElement.dir = meta.dir;
    document.documentElement.style.setProperty('--durusto-font-active', meta.fontStack);
    void loadLanguagePack(lang);
    try {
      localStorage.setItem('durusto_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const langPackState = getPackLoadState(lang);
  const langPackError = getPackLoadError(lang);
  const retryLangPackLoad = () => {
    void loadLanguagePack(lang);
  };

  // Persist ONLY isolated Demo consent records in localStorage (never live Firestore records)
  useEffect(() => {
    try {
      localStorage.setItem(DEMO_CONSENTS_KEY, JSON.stringify(demoConsents.slice(0, 120)));
    } catch {
      // ignore quota errors
    }
  }, [demoConsents]);

  // Persist ONLY isolated Demo/visitor product feedback in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(DEMO_FEEDBACK_KEY, JSON.stringify(demoFeedbackList.slice(0, 50)));
    } catch {
      // ignore quota errors
    }
  }, [demoFeedbackList]);

  // Hydrate sandbox data strictly for sandbox mode
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SANDBOX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.professionals) && parsed.professionals.length) setSandboxPros(parsed.professionals);
        if (Array.isArray(parsed.requests) && parsed.requests.length > 0) {
          setSandboxRequests(parsed.requests);
        }
        if (Array.isArray(parsed.repairCards) && parsed.repairCards.length > 0) {
          setSandboxRepairCards(parsed.repairCards);
        }
        if (Array.isArray(parsed.complaints) && parsed.complaints.length > 0) setSandboxComplaints(parsed.complaints);
        if (Array.isArray(parsed.auditLogs) && parsed.auditLogs.length > 0) setSandboxAuditLogs(parsed.auditLogs);
      }
    } catch {
      // ignore corrupt cache
    }
  }, []);

  // Persist ONLY sandbox updates to localStorage (never real Firebase user data)
  useEffect(() => {
    try {
      localStorage.setItem(
        SANDBOX_KEY,
        JSON.stringify({
          professionals: sandboxPros,
          requests: sandboxRequests,
          repairCards: sandboxRepairCards,
          complaints: sandboxComplaints,
          auditLogs: sandboxAuditLogs,
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [sandboxPros, sandboxRequests, sandboxRepairCards, sandboxComplaints, sandboxAuditLogs]);

  // Boot backend health & Firestore connection checks
  useEffect(() => {
    let mounted = true;
    testFirestoreConnection().then((res) => {
      if (mounted) {
        setIntegrations((prev) => ({ ...prev, firebaseConnected: res.connected }));
      }
    });
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => {
        // backend unavailable
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Firebase Auth listener — reliably hydrates USER, SERVICE_PROFESSIONAL, and ADMIN
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const hydrationGeneration = ++authHydrationGenerationRef.current;
      setFirebaseUser(user);
      if (user && !signingInRef.current) {
        setDbLoading(true);
        try {
          const session = await ensureAndHydrateAccount(user, null, langRef.current);
          // Do not let an earlier account's delayed Firestore read overwrite a newer session.
          if (hydrationGeneration !== authHydrationGenerationRef.current || auth.currentUser?.uid !== user.uid) return;
          setIsAuthorizedAdmin(session.isAuthorizedAdmin);
          if (session.userProfile) {
            setLiveUser(session.userProfile);
            setLiveOwnPro(session.proProfile);
            setActiveRole(session.role);
            setIsSandboxMode(false);
            if (session.userProfile.preferredLanguage) {
              setLangState(session.userProfile.preferredLanguage);
            }
          }
        } catch (err) {
          if (hydrationGeneration === authHydrationGenerationRef.current && auth.currentUser?.uid === user.uid) reportDbError(err);
        } finally {
          if (hydrationGeneration === authHydrationGenerationRef.current) setDbLoading(false);
        }
      } else if (!user) {
        setLiveUser(null);
        setLiveOwnPro(null);
        setActiveRole(null);
        setIsAuthorizedAdmin(false);
        setAdminSessionMeta(null);
        setLivePros([]);
        setLiveUserReqs([]);
        setLiveAssignedReqs([]);
        setLiveInvitedReqs([]);
        setLiveAdminReqs([]);
        setLiveProInvitations([]);
        setLiveRepairCards([]);
        setLiveComplaints([]);
        setLiveNotifications([]);
        setLiveAuditLogs([]);
        setLiveConsents([]);
        setLiveConsentOwnerUid(null);
        setLiveConsentLoadedUid(null);
        setLiveConsentError(null);
        setLiveConsentDiagnostic(null);
        setServerTermsFallback(null);
        setLiveFeedbackList([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [reportDbError]);

  // Global authoritative Firestore consent subscription for signed-in live users
  useEffect(() => {
    if (!isLive || !firebaseUser?.uid) {
      setLiveConsents([]);
      setLiveConsentOwnerUid(null);
      setLiveConsentLoadedUid(null);
      setLiveConsentError(null);
      setLiveConsentDiagnostic(null);
      setServerTermsFallback(null);
      return;
    }
    const uid = firebaseUser.uid;
    // Wait until Firebase Auth currentUser matches the React state UID before issuing rules-gated reads.
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      return;
    }
    let active = true;
    // Immediately clear prior account's records before subscribing for the new UID
    setLiveConsents([]);
    setLiveConsentOwnerUid(uid);
    setLiveConsentLoadedUid(null);
    setLiveConsentError(null);
    setLiveConsentDiagnostic(null);
    setServerTermsFallback(null);

    const runTermsFallback = async (listErr: unknown) => {
      const listErrInfo = classifyConsentReadError(listErr);
      // 1) Try direct owner-scoped deterministic document read (`getDoc` on `consentRecords/terms_<uid>_...`)
      try {
        const directCheck = await checkDeterministicTermsRecordFs(uid, TERMS_VERSION);
        if (!active || auth.currentUser?.uid !== uid) return;
        if (directCheck.found) {
          setLiveConsents([directCheck.record]);
          setLiveConsentOwnerUid(uid);
          setLiveConsentError(null);
          setLiveConsentDiagnostic(null);
          setServerTermsFallback(null);
          setLiveConsentLoadedUid(uid);
          return;
        }
        // Firestore confirmed the deterministic Terms record truly does not exist -> show real Terms dialog.
        setLiveConsents([]);
        setLiveConsentOwnerUid(uid);
        setLiveConsentError(null);
        setLiveConsentDiagnostic(null);
        setServerTermsFallback({ uid, status: 'REQUIRED' });
        setLiveConsentLoadedUid(uid);
        return;
      } catch (getErr) {
        if (!active || auth.currentUser?.uid !== uid) return;
        // 2) Try secure server endpoint scoped strictly to the verified Firebase ID token.
        const endpoint =
          activeRoleRef.current === 'ADMIN' ? '/api/admin/terms-status' : '/api/auth/terms-status';
        try {
          const res = await authorizedFetch(endpoint, { method: 'GET', cache: 'no-store' });
          const reqId = res.headers.get('x-request-id') || undefined;
          const body = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            status?: TermsAcceptanceStatus | 'ERROR';
            code?: string;
            requestId?: string;
            message?: string;
          };
          if (!active || auth.currentUser?.uid !== uid) return;
          if (
            res.ok &&
            body.ok &&
            (body.status === 'ACCEPTED' || body.status === 'REQUIRED' || body.status === 'UPDATE_REQUIRED')
          ) {
            setServerTermsFallback({ uid, status: body.status });
            setLiveConsentError(null);
            setLiveConsentDiagnostic(null);
            setLiveConsentLoadedUid(uid);
            return;
          }
          const getErrInfo = classifyConsentReadError(getErr);
          const diagCode = body.code || getErrInfo.code || listErrInfo.code;
          const diagMsg = listErrInfo.isPermissionDenied
            ? 'Firestore denied reading your consentRecords and server-side verification is unavailable. Deploy updated firestore.rules (owner read on /consentRecords) and retry.'
            : body.message || getErrInfo.message || listErrInfo.message;
          setLiveConsentError(diagMsg);
          setLiveConsentDiagnostic({
            code: diagCode,
            operation: 'list / get consentRecords',
            path: 'consentRecords (userId == self)',
            requestId: body.requestId || reqId,
            message: diagMsg,
          });
          setLiveConsentLoadedUid(uid);
          clearAiConsentHint(uid);
        } catch {
          if (!active || auth.currentUser?.uid !== uid) return;
          setLiveConsentError(listErrInfo.message);
          setLiveConsentDiagnostic({
            code: listErrInfo.code,
            operation: 'list / get consentRecords',
            path: 'consentRecords (userId == self)',
            message: listErrInfo.message,
          });
          setLiveConsentLoadedUid(uid);
          clearAiConsentHint(uid);
        }
      }
    };

    const unsub = subscribeUserConsents(
      uid,
      (records) => {
        if (!active || auth.currentUser?.uid !== uid) return;
        setLiveConsents(records);
        setLiveConsentOwnerUid(uid);
        setLiveConsentLoadedUid(uid);
        setLiveConsentError(null);
        setLiveConsentDiagnostic(null);
        setServerTermsFallback(null);
        // Mirror strictly as non-authoritative UX hint (never read as proof of consent)
        const aiEval = evaluateAiConsentStatus(records, PRIVACY_NOTICE_VERSION);
        if (aiEval.status === 'GRANTED' && aiEval.latestRecord) {
          setAiConsentHint(uid, true, aiEval.latestRecord.noticeVersion);
        } else {
          clearAiConsentHint(uid);
        }
      },
      (err) => {
        if (!active || auth.currentUser?.uid !== uid) return;
        void runTermsFallback(err);
      }
    );

    return () => {
      active = false;
      unsub();
    };
  }, [isLive, firebaseUser?.uid, consentRetryTick]);

  // Keep client admin authorization synchronized when Firebase ID tokens refresh or custom claims change
  useEffect(() => {
    const unsub = onIdTokenChanged(auth, async (user) => {
      if (!user) {
        setIsAuthorizedAdmin(false);
        setAdminSessionMeta(null);
        return;
      }
      if (signingInRef.current) return;
      // Preserve active server-verified UID_ALLOWLIST_ONLY developer session across token refreshes
      // for the exact same signed-in Firebase UID (no custom claim exists on Starter Tier).
      if (
        adminSessionMetaRef.current?.authMode === 'UID_ALLOWLIST_ONLY' &&
        firebaseUserUidRef.current === user.uid &&
        activeRoleRef.current === 'ADMIN'
      ) {
        return;
      }
      const nextIsAdmin = await checkAdminAuthorization(user);
      if (auth.currentUser?.uid !== user.uid) return;
      setIsAuthorizedAdmin(nextIsAdmin);
      if (!nextIsAdmin) {
        setActiveRole((prev) => (prev === 'ADMIN' ? 'USER' : prev));
        setLiveUser((prev) => (prev?.role === 'ADMIN' ? { ...prev, role: 'USER' } : prev));
      }
    });
    return unsub;
  }, []);

  // Scoped Firestore real-time listeners when authenticated in live mode
  useEffect(() => {
    if (!isLive || !firebaseUser || !activeRole) return;
    setDbLoading(true);
    const unsubs: Array<() => void> = [];

    unsubs.push(subscribeProfessionals((pros) => {
      setLivePros(pros);
      const mine = pros.find((p) => p.uid === firebaseUser.uid);
      if (mine) {
        setLiveOwnPro((prev) =>
          prev
            ? {
                ...prev,
                ...mine,
                documents: prev.documents,
                residentialAddress: prev.residentialAddress,
                legalName: prev.legalName,
                email: prev.email,
                mobile: prev.mobile,
                policeCheckStatus: prev.policeCheckStatus,
                licenseRef: prev.licenseRef,
                reviewNotes: prev.reviewNotes,
              }
            : mine
        );
      }
    }));

    if (activeRole === 'ADMIN' && hasDirectFirestoreAdmin) {
      unsubs.push(subscribeAllRequestsAdmin((list) => {
        setLiveAdminReqs(list);
        setDbLoading(false);
      }));
      unsubs.push(subscribeAuditLogsAdmin((logs) => setLiveAuditLogs(logs)));
    } else if (activeRole === 'ADMIN') {
      setDbLoading(false);
    } else if (activeRole === 'SERVICE_PROFESSIONAL') {
      unsubs.push(subscribeProAssignedRequests(firebaseUser.uid, (list) => {
        setLiveAssignedReqs(list);
        setDbLoading(false);
      }));
      unsubs.push(subscribeProInvitedRequests(firebaseUser.uid, (list) => {
        setLiveInvitedReqs(list);
        setDbLoading(false);
      }));
      unsubs.push(subscribeProInvitationGroup(firebaseUser.uid, (invs) => setLiveProInvitations(invs)));
    } else {
      unsubs.push(subscribeUserRequests(firebaseUser.uid, (list) => {
        setLiveUserReqs(list);
        setDbLoading(false);
      }));
    }

    unsubs.push(subscribeRepairCards(activeRole, firebaseUser.uid, (cards) => setLiveRepairCards(cards)));
    unsubs.push(subscribeComplaints(activeRole, firebaseUser.uid, (list) => setLiveComplaints(list)));
    unsubs.push(subscribeNotifications(firebaseUser.uid, (list) => setLiveNotifications(list)));
    unsubs.push(subscribeOwnProductFeedback(firebaseUser.uid, (items) => setLiveFeedbackList(items)));

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [isLive, firebaseUser, activeRole, isAuthorizedAdmin, hasDirectFirestoreAdmin]);

  // Customer auto-syncs competing PENDING invitations -> CLOSED_OTHER_ACCEPTED once a pro accepts
  useEffect(() => {
    if (!isLive || activeRole !== 'USER') return;
    liveUserReqs.forEach((req) => {
      if (req.assignedProId && !syncedClosedReqIds.current.has(req.id)) {
        syncedClosedReqIds.current.add(req.id);
        closeCompetingInvitationsFs(req.id, req.assignedProId).catch(() => {});
      }
    });
  }, [isLive, activeRole, liveUserReqs]);

  // Subscribe to subcollections + gated private address for the active request (live only)
  useEffect(() => {
    if (!isLive || !firebaseUser || !activeRequestId) return;
    const req =
      liveAdminReqs.find((r) => r.id === activeRequestId) ??
      liveUserReqs.find((r) => r.id === activeRequestId) ??
      liveAssignedReqs.find((r) => r.id === activeRequestId) ??
      liveInvitedReqs.find((r) => r.id === activeRequestId);
    if (!req) {
      setSubPrivateAddr((prev) => {
        if (!(activeRequestId in prev)) return prev;
        const next = { ...prev };
        delete next[activeRequestId];
        return next;
      });
      return;
    }

    const isOwner = req.userId === firebaseUser.uid;
    const isAssigned = req.assignedProId === firebaseUser.uid;
    const canViewPrivateThread = isOwner || isAssigned || (activeRole === 'ADMIN' && hasDirectFirestoreAdmin);
    const canListInvitations = isOwner || (activeRole === 'ADMIN' && hasDirectFirestoreAdmin);

    const unsub = subscribeRequestSubcollections(
      activeRequestId,
      { canViewPrivateThread, canListInvitations },
      {
        onMessages: (msgs) => setSubMessages((prev) => ({ ...prev, [activeRequestId]: msgs })),
        onAgreements: (agrs) => setSubAgreements((prev) => ({ ...prev, [activeRequestId]: agrs })),
        onInvitations: (invs) => setSubInvitations((prev) => ({ ...prev, [activeRequestId]: invs })),
        onEvidence: (evs) => setSubEvidence((prev) => ({ ...prev, [activeRequestId]: evs })),
        onSlotProposals: (proposals) => setSubSlotProposals((prev) => ({ ...prev, [activeRequestId]: proposals })),
      }
    );
    let unsubAvail: (() => void) | undefined;
    if (req.assignedProId) {
      unsubAvail = subscribeProviderAvailabilityFs(req.assignedProId, (sched) => {
        if (sched) setProviderAvailabilityMap((prev) => ({ ...prev, [sched.proId]: sched }));
      });
    }

    // Mission 04.1/04.3: Direct Firestore reads of `private/address` require owner or custom-claim admin.
    // Billing-free UID_ALLOWLIST_ONLY admins NEVER attempt direct reads of customer private addresses.
    const allowedDirectPrivateAddressRead = isOwner || (activeRole === 'ADMIN' && hasDirectFirestoreAdmin);
    if (allowedDirectPrivateAddressRead) {
      getPrivateAddressFs(activeRequestId).then((addr) => {
        if (addr) setSubPrivateAddr((prev) => ({ ...prev, [activeRequestId]: addr }));
      });
    } else {
      setSubPrivateAddr((prev) => {
        if (!(activeRequestId in prev)) return prev;
        const copy = { ...prev };
        delete copy[activeRequestId];
        return copy;
      });
    }

    return () => {
      unsub();
      if (unsubAvail) unsubAvail();
    };
  }, [
    isLive,
    firebaseUser,
    activeRequestId,
    activeRole,
    isAuthorizedAdmin,
    hasDirectFirestoreAdmin,
    liveAdminReqs,
    liveUserReqs,
    liveAssignedReqs,
    liveInvitedReqs,
  ]);

  const appendAudit = useCallback(
    (actorId: string, actorRole: AccountRole, action: string, targetType: string, targetId: string, summary: string) => {
      const entry: AuditLogRecord = {
        id: uid('log'),
        actorId,
        actorRole,
        action,
        targetType,
        targetId,
        summary,
        createdAt: nowIso(),
      };
      if (isLive) {
        appendAuditLogFs(entry).catch(() => {});
      } else {
        setSandboxAuditLogs((prev) => [entry, ...prev].slice(0, 80));
      }
    },
    [isLive]
  );

  const pushSandboxNotification = useCallback(
    (recipientId: string, recipientRole: AccountRole, title: string, body: string, refId?: string) => {
      setSandboxNotifications((prev) => [
        { id: uid('ntf'), recipientId, recipientRole, title, body, read: false, refId, createdAt: nowIso() },
        ...prev,
      ]);
    },
    []
  );

  const setLang = (code: string) => {
    stopAllVoiceActivity();
    setLangState(code);
    try {
      localStorage.setItem('durusto_lang', code);
      localStorage.setItem('durusto_lang_selected_v1', '1');
    } catch {
      // ignore
    }
    setHasSelectedLanguage(true);
  };
  const confirmInitialLanguage = (code: string) => {
    setLang(code);
  };
  const openLanguagePicker = () => setLanguagePickerOpen(true);
  const closeLanguagePicker = () => setLanguagePickerOpen(false);
  const toggleDark = () => setIsDark((d) => !d);

  // ---- Auth Actions ----
  const signInWithGoogle = async (intendedRole: AccountRole) => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      const session = await ensureAndHydrateAccount(user, intendedRole, lang, {
        forceTokenRefresh: intendedRole === 'ADMIN',
      });

      setFirebaseUser(user);
      setIsAuthorizedAdmin(session.isAuthorizedAdmin);
      setAdminSessionMeta(null);
      setLiveUser(session.userProfile);
      setLiveOwnPro(session.proProfile);
      setActiveRole(session.role);
      setIsSandboxMode(false);
      if (session.userProfile?.preferredLanguage) {
        setLangState(session.userProfile.preferredLanguage);
      }

      if (session.roleMismatch) {
        setRoleMismatchNotice(session.roleMismatch);
        setDbError(session.roleMismatch.message);
      } else {
        setRoleMismatchNotice(null);
      }

      appendAuditLogFs({
        id: uid('log'),
        actorId: user.uid,
        actorRole: session.role,
        action: 'GOOGLE_SIGN_IN',
        targetType: 'ACCOUNT',
        targetId: user.uid,
        summary: `Authenticated via Google Sign-In as ${session.role}. Identity/professional checks remain separate.`,
        createdAt: nowIso(),
      }).catch(() => {});
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setDbError(mapped.message);
      throw new Error(mapped.message);
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  /**
   * Dedicated developer-only identity verification workflow (used on `/auth/admin/login`).
   * - Retrieves the authenticated Firebase UID from server-verified `GET /api/auth/identity`.
   * - Never uses email or display name for authorization.
   * - Never exposes ID tokens.
   * - Never auto-promotes the first or arbitrary Google account.
   * - Signs out immediately and creates zero Firestore docs if adminAuthorized is false.
   */
  const verifyDeveloperIdentity = async (): Promise<{
    ok: boolean;
    uid?: string;
    emailVerified?: boolean;
    mfaVerified?: boolean;
    mfaStatus?: 'VERIFIED_ON_TOKEN' | 'UNAVAILABLE_STARTER_TIER' | 'REQUIRED_NOT_VERIFIED';
    authMode?: 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';
    hasCustomClaim?: boolean;
    adminAuthorized: boolean;
    authAgeSec?: number;
    reauthMaxAgeSec?: number;
    authFresh?: boolean;
    error?: string;
    code?: string;
  }> => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      // Force refresh so newly issued custom claims are included (never logged or returned).
      await user.getIdToken(true);

      const res = await authorizedFetch('/api/auth/identity', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        await fbSignOut(auth).catch(() => {});
        setAdminSessionMeta(null);
        const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        return {
          ok: false,
          adminAuthorized: false,
          code: body.code || 'IDENTITY_VERIFY_FAILED',
          error: body.error || 'Could not verify developer identity with the server.',
        };
      }

      const identity = (await res.json()) as {
        uid: string;
        emailVerified: boolean;
        mfaVerified: boolean;
        mfaStatus?: 'VERIFIED_ON_TOKEN' | 'UNAVAILABLE_STARTER_TIER' | 'REQUIRED_NOT_VERIFIED';
        authMode?: 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';
        hasCustomClaim?: boolean;
        revocationCheckEnabled?: boolean;
        directFirestoreAdminEnabled?: boolean;
        privateCustomerAddressesExposed?: boolean;
        adminAuthorized: boolean;
        authAgeSec: number;
        reauthMaxAgeSec?: number;
        authFresh: boolean;
      };

      const nextAuthMode = identity.authMode ?? 'CLAIMS_AND_UID';
      const nextHasCustomClaim = Boolean(identity.hasCustomClaim);
      const nextMfaStatus =
        identity.mfaStatus ??
        (identity.mfaVerified
          ? 'VERIFIED_ON_TOKEN'
          : nextAuthMode === 'UID_ALLOWLIST_ONLY'
            ? 'UNAVAILABLE_STARTER_TIER'
            : 'REQUIRED_NOT_VERIFIED');

      if (!identity.adminAuthorized) {
        // Deny-by-default: zero privileges granted, zero Firestore docs created, sign out cleanly.
        await fbSignOut(auth).catch(() => {});
        setIsAuthorizedAdmin(false);
        setAdminSessionMeta(null);
        setActiveRole(null);
        setLiveUser(null);
        setLiveOwnPro(null);
        return {
          ok: true,
          uid: identity.uid,
          emailVerified: identity.emailVerified,
          mfaVerified: identity.mfaVerified,
          mfaStatus: nextMfaStatus,
          authMode: nextAuthMode,
          hasCustomClaim: nextHasCustomClaim,
          adminAuthorized: false,
          authAgeSec: identity.authAgeSec,
          reauthMaxAgeSec: identity.reauthMaxAgeSec,
          authFresh: identity.authFresh,
        };
      }

      const sessionMeta: AdminSessionMeta = {
        authMode: nextAuthMode,
        hasCustomClaim: nextHasCustomClaim,
        mfaVerified: Boolean(identity.mfaVerified),
        mfaStatus: nextMfaStatus,
        revocationCheckEnabled: Boolean(identity.revocationCheckEnabled),
        directFirestoreAdminEnabled: Boolean(identity.directFirestoreAdminEnabled && nextHasCustomClaim),
        privateCustomerAddressesExposed: false,
        authAgeSec: identity.authAgeSec,
        reauthMaxAgeSec: identity.reauthMaxAgeSec ?? 900,
        authFresh: identity.authFresh,
      };

      if (nextHasCustomClaim) {
        // Full claim mode: verify client claim matches before enabling direct Firestore admin reads.
        const session = await ensureAndHydrateAccount(user, 'ADMIN', lang, {
          forceTokenRefresh: false,
        });
        if (!session.isAuthorizedAdmin) {
          await fbSignOut(auth).catch(() => {});
          setAdminSessionMeta(null);
          return {
            ok: false,
            uid: identity.uid,
            emailVerified: identity.emailVerified,
            mfaVerified: identity.mfaVerified,
            mfaStatus: nextMfaStatus,
            authMode: nextAuthMode,
            hasCustomClaim: false,
            adminAuthorized: false,
            code: 'CLAIM_SYNC_PENDING',
            error: 'Token claim synchronization is pending. Sign in again to refresh.',
          };
        }
        setLiveUser(session.userProfile);
        appendAuditLogFs({
          id: uid('log'),
          actorId: user.uid,
          actorRole: 'ADMIN',
          action: 'DEVELOPER_ADMIN_SIGN_IN',
          targetType: 'ACCOUNT',
          targetId: user.uid,
          summary: 'Developer administrator authenticated via server-verified UID allowlist + custom claim.',
          createdAt: nowIso(),
        }).catch(() => {});
      } else {
        // Billing-free UID_ALLOWLIST_ONLY Starter Tier mode:
        // Do NOT create/write any client-side `/users` or `/admins` role document.
        // Direct Firestore admin reads/writes remain locked by `firestore.rules`.
        setLiveUser(null);
      }

      setFirebaseUser(user);
      setIsAuthorizedAdmin(true);
      setAdminSessionMeta(sessionMeta);
      setLiveOwnPro(null);
      setActiveRole('ADMIN');
      setIsSandboxMode(false);
      setRoleMismatchNotice(null);

      return {
        ok: true,
        uid: identity.uid,
        emailVerified: identity.emailVerified,
        mfaVerified: identity.mfaVerified,
        mfaStatus: nextMfaStatus,
        authMode: nextAuthMode,
        hasCustomClaim: nextHasCustomClaim,
        adminAuthorized: true,
        authAgeSec: identity.authAgeSec,
        reauthMaxAgeSec: identity.reauthMaxAgeSec,
        authFresh: identity.authFresh,
      };
    } catch (err) {
      await fbSignOut(auth).catch(() => {});
      const mapped = mapFirebaseAuthError(err);
      setDbError(mapped.message);
      return {
        ok: false,
        adminAuthorized: false,
        code: mapped.code,
        error: mapped.message,
      };
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  const signInWithEmailPassword = async (
    email: string,
    password: string,
    intendedRole: AccountRole
  ): Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string }> => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const user = cred.user;
      const session = await ensureAndHydrateAccount(user, intendedRole, lang, {
        forceTokenRefresh: intendedRole === 'ADMIN',
      });

      setFirebaseUser(user);
      setIsAuthorizedAdmin(session.isAuthorizedAdmin);
      setAdminSessionMeta(null);
      setLiveUser(session.userProfile);
      setLiveOwnPro(session.proProfile);
      setActiveRole(session.role);
      setIsSandboxMode(false);
      if (session.userProfile?.preferredLanguage) {
        setLangState(session.userProfile.preferredLanguage);
      }

      if (session.roleMismatch) {
        setRoleMismatchNotice(session.roleMismatch);
        setDbError(session.roleMismatch.message);
      } else {
        setRoleMismatchNotice(null);
      }

      appendAuditLogFs({
        id: uid('log'),
        actorId: user.uid,
        actorRole: session.role,
        action: 'EMAIL_PASSWORD_SIGN_IN',
        targetType: 'ACCOUNT',
        targetId: user.uid,
        summary: `Authenticated via Email/Password as ${session.role}.`,
        createdAt: nowIso(),
      }).catch(() => {});
      return { ok: true };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { ok: false, error: mapped.message, code: mapped.code, actionRequired: mapped.actionRequired };
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  const signUpCustomerWithEmailPassword = async (input: {
    displayName: string;
    email: string;
    password: string;
    mobile: string;
    preferredLanguage: string;
    preferredLocality: string;
    termsAccepted: boolean;
    aiConsentOptIn?: boolean;
  }): Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string; verificationEmailSent?: boolean }> => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, input.email.trim(), input.password);
      const user = cred.user;
      const cleanName = input.displayName.trim();
      await updateProfile(user, { displayName: cleanName }).catch(() => {});

      let verificationEmailSent = false;
      try {
        await sendEmailVerification(user);
        verificationEmailSent = true;
      } catch {
        verificationEmailSent = false;
      }

      const session = await ensureAndHydrateAccount(user, 'USER', input.preferredLanguage);
      const acceptedAt = input.termsAccepted ? nowIso() : undefined;

      await saveCustomerOnboardingFs(
        user.uid,
        {
          displayName: cleanName,
          preferredLanguage: input.preferredLanguage,
          mobile: input.mobile.trim(),
          preferredLocality: input.preferredLocality.trim(),
          termsAcceptedAt: acceptedAt,
        },
        user.email || input.email.trim()
      );

      if (input.termsAccepted) {
        await recordTermsAcceptanceFs(user.uid, TERMS_VERSION, 'SIGNUP_NOTICE').catch(() => {});
      }
      if (input.aiConsentOptIn) {
        await saveConsentRecordFs({
          id: uid('consent'),
          userId: user.uid,
          purposeId: 'AI_PROBLEM_CLASSIFICATION',
          granted: true,
          noticeVersion: PRIVACY_NOTICE_VERSION,
          source: 'SIGNUP_NOTICE',
          recordedAt: nowIso(),
        }).catch(() => {});
      }

      const now = nowIso();
      setFirebaseUser(user);
      setIsAuthorizedAdmin(session.isAuthorizedAdmin);
      setLiveUser({
        ...(session.userProfile || {
          uid: user.uid,
          role: 'USER',
          displayName: cleanName,
          email: user.email || input.email.trim(),
          mobile: '',
          preferredLanguage: input.preferredLanguage,
          preferredLocality: '',
          photoUrl: '',
          verificationStatus: user.emailVerified ? 'Email Verified' : 'Email Verification Pending',
          savedAddresses: [],
          savedProfessionalIds: [],
          isDemo: false,
          createdAt: now,
          updatedAt: now,
        }),
        displayName: cleanName,
        mobile: input.mobile.trim(),
        preferredLanguage: input.preferredLanguage,
        preferredLocality: input.preferredLocality.trim(),
        termsAcceptedAt: acceptedAt,
        updatedAt: now,
      });
      setLiveOwnPro(null);
      setLangState(input.preferredLanguage);
      setActiveRole('USER');
      setIsSandboxMode(false);
      setRoleMismatchNotice(null);

      appendAuditLogFs({
        id: uid('log'),
        actorId: user.uid,
        actorRole: 'USER',
        action: 'USER_REGISTERED',
        targetType: 'ACCOUNT',
        targetId: user.uid,
        summary: 'Customer account created with Firebase Email/Password and onboarding saved to Firestore.',
        createdAt: now,
      }).catch(() => {});

      return { ok: true, verificationEmailSent };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { ok: false, error: mapped.message, code: mapped.code, actionRequired: mapped.actionRequired };
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  const signUpProWithEmailPassword = async (input: {
    legalName: string;
    displayName: string;
    email: string;
    password: string;
    mobile: string;
    residentialAddress: string;
    licenseRef?: string;
    locality: string;
    lat?: number;
    lng?: number;
    formattedAddress?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    placeId?: string;
    eLoc?: string;
    serviceRadiusKm?: number;
    primaryCategory: string;
    subcategories: string[];
    skills: string[];
    yearsExperience: number;
    description: string;
    visitCharge: number;
    workingDays: string[];
    workingHours: string;
    preferredLanguage: string;
    termsAccepted: boolean;
  }): Promise<{ ok: boolean; error?: string; code?: string; actionRequired?: string; verificationEmailSent?: boolean }> => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, input.email.trim(), input.password);
      const user = cred.user;
      const cleanDisplay = (input.displayName || input.legalName).trim();
      await updateProfile(user, { displayName: cleanDisplay }).catch(() => {});

      let verificationEmailSent = false;
      try {
        await sendEmailVerification(user);
        verificationEmailSent = true;
      } catch {
        verificationEmailSent = false;
      }

      const session = await ensureAndHydrateAccount(user, 'SERVICE_PROFESSIONAL', input.preferredLanguage);
      const currentStatus = session.proProfile?.verificationStatus || 'Registration Incomplete';
      const nextStatus = await saveProfessionalApplicationFs(user.uid, {
        displayName: cleanDisplay,
        legalName: input.legalName.trim(),
        email: user.email || input.email.trim(),
        mobile: input.mobile.trim(),
        residentialAddress: input.residentialAddress.trim(),
        licenseRef: input.licenseRef?.trim(),
        primaryCategory: input.primaryCategory,
        subcategories: input.subcategories,
        skills: input.skills,
        yearsExperience: input.yearsExperience,
        description: input.description,
        locality: input.locality.trim(),
        lat: input.lat,
        lng: input.lng,
        formattedAddress: input.formattedAddress,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        placeId: input.placeId,
        eLoc: input.eLoc,
        serviceRadiusKm: input.serviceRadiusKm,
        visitCharge: input.visitCharge,
        workingDays: input.workingDays,
        workingHours: input.workingHours,
        currentStatus,
        isCurrentlyEligible: false,
        mode: 'SUBMIT',
      });

      const acceptedAt = input.termsAccepted ? nowIso() : undefined;
      if (input.termsAccepted) {
        await recordTermsAcceptanceFs(user.uid, TERMS_VERSION, 'SIGNUP_NOTICE').catch(() => {});
      }
      await saveCustomerOnboardingFs(
        user.uid,
        {
          displayName: cleanDisplay,
          preferredLanguage: input.preferredLanguage,
          mobile: input.mobile.trim(),
          preferredLocality: input.locality.trim(),
          termsAcceptedAt: acceptedAt,
        },
        user.email || input.email.trim()
      ).catch(() => {});

      const now = nowIso();
      setFirebaseUser(user);
      setIsAuthorizedAdmin(session.isAuthorizedAdmin);
      setLiveUser(
        session.userProfile
          ? {
              ...session.userProfile,
              displayName: cleanDisplay,
              mobile: input.mobile.trim(),
              preferredLanguage: input.preferredLanguage,
              preferredLocality: input.locality.trim(),
              termsAcceptedAt: acceptedAt,
              updatedAt: now,
            }
          : null
      );
      setLiveOwnPro(
        session.proProfile
          ? {
              ...session.proProfile,
              displayName: cleanDisplay,
              legalName: input.legalName.trim(),
              mobile: input.mobile.trim(),
              residentialAddress: input.residentialAddress.trim(),
              licenseRef: input.licenseRef?.trim(),
              primaryCategory: input.primaryCategory,
              subcategories: input.subcategories,
              skills: input.skills,
              yearsExperience: input.yearsExperience,
              description: input.description,
              locality: input.locality.trim(),
              lat: input.lat ?? session.proProfile.lat,
              lng: input.lng ?? session.proProfile.lng,
              formattedAddress: input.formattedAddress,
              city: input.city,
              state: input.state,
              postalCode: input.postalCode,
              placeId: input.placeId,
              eLoc: input.eLoc,
              serviceRadiusKm: input.serviceRadiusKm,
              visitCharge: input.visitCharge,
              workingDays: input.workingDays,
              workingHours: input.workingHours,
              verificationStatus: nextStatus,
              isEligible: false,
              updatedAt: now,
            }
          : null
      );
      setLangState(input.preferredLanguage);
      setActiveRole('SERVICE_PROFESSIONAL');
      setIsSandboxMode(false);
      setRoleMismatchNotice(null);

      appendAuditLogFs({
        id: uid('log'),
        actorId: user.uid,
        actorRole: 'SERVICE_PROFESSIONAL',
        action: 'PRO_REGISTERED_PENDING_VERIFICATION',
        targetType: 'PROFESSIONAL',
        targetId: user.uid,
        summary: 'Professional application created with Firebase Email/Password and held in Verification Pending.',
        createdAt: now,
      }).catch(() => {});

      return { ok: true, verificationEmailSent };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { ok: false, error: mapped.message, code: mapped.code, actionRequired: mapped.actionRequired };
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  const sendPasswordReset = async (
    email: string
  ): Promise<{ ok: boolean; error?: string; code?: string }> => {
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { ok: true };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { ok: false, error: mapped.message, code: mapped.code };
    }
  };

  const resendVerificationEmail = async (): Promise<{ ok: boolean; error?: string }> => {
    if (!auth.currentUser) {
      return { ok: false, error: 'Please sign in first to request a verification email.' };
    }
    try {
      await sendEmailVerification(auth.currentUser);
      return { ok: true };
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      return { ok: false, error: mapped.message };
    }
  };

  const enterSandboxRole = (role: AccountRole) => {
    if (role === 'ADMIN') {
      setDbError('Administrator portal is restricted to verified developer accounts and cannot be opened in demo mode.');
      return;
    }
    setDbError(null);
    setIsSandboxMode(true);
    setActiveRole(role);
    if (role === 'USER' && !sandboxUser) {
      setSandboxUser(createInitialSandboxUser());
    }
    if (role === 'SERVICE_PROFESSIONAL') {
      setActiveSandboxProUid('demo_pro_ramesh');
    }
  };

  const registerUserAccount = async (input: RegisterUserInput, useSandbox: boolean) => {
    const now = nowIso();
    const newUid = useSandbox ? `demo_user_${Math.random().toString(36).slice(2, 7)}` : firebaseUser?.uid || uid('user');
    const profile: UserProfile = {
      uid: newUid,
      role: 'USER',
      displayName: input.displayName,
      email: input.email,
      mobile: input.mobile,
      preferredLanguage: input.preferredLanguage,
      preferredLocality: input.preferredLocality || 'Indiranagar, Bengaluru',
      photoUrl: USER_AVATAR_IMAGE,
      verificationStatus: 'Email Verification Pending',
      savedAddresses: [],
      termsAcceptedAt: input.termsAccepted ? now : undefined,
      isDemo: useSandbox,
      createdAt: now,
      updatedAt: now,
    };
    setLangState(input.preferredLanguage);
    setSandboxUser(profile);
    if (useSandbox) {
      const seededConsents: ConsentRecord[] = [];
      if (input.termsAccepted === true) {
        seededConsents.push({
          id: buildDeterministicTermsRecordId(newUid, TERMS_VERSION),
          userId: newUid,
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: TERMS_VERSION,
          source: 'SIGNUP_NOTICE',
          recordedAt: now,
        });
      }
      if (input.aiConsentOptIn === true) {
        seededConsents.push({
          id: uid('consent'),
          userId: newUid,
          purposeId: 'AI_PROBLEM_CLASSIFICATION',
          granted: true,
          noticeVersion: PRIVACY_NOTICE_VERSION,
          source: 'SIGNUP_NOTICE',
          recordedAt: now,
        });
      }
      if (seededConsents.length > 0) {
        setDemoConsents((prev) => [...seededConsents, ...prev]);
      }
    }
    setActiveRole('USER');
    setIsSandboxMode(useSandbox);
    appendAudit(profile.uid, 'USER', 'USER_REGISTERED', 'USER', profile.uid, `User account created (${useSandbox ? 'sandbox' : 'firebase'}).`);
  };

  const registerProAccount = async (input: RegisterProInput, useSandbox: boolean) => {
    const now = nowIso();
    const proId = useSandbox ? `demo_pro_${Math.random().toString(36).slice(2, 7)}` : firebaseUser?.uid || uid('pro');
    const newPro: ProfessionalProfile = {
      uid: proId,
      displayName: input.displayName || input.legalName,
      legalName: input.legalName,
      email: input.email,
      mobile: input.mobile,
      photoUrl: proAvatarPlumberImg,
      primaryCategory: input.primaryCategory,
      secondaryCategories: [],
      subcategories: input.subcategories,
      skills: input.skills,
      specializations: input.subcategories.slice(0, 2),
      yearsExperience: input.yearsExperience,
      description: input.description,
      serviceAreas: [input.locality],
      locality: input.locality,
      lat: 12.9716,
      lng: 77.6412,
      distanceKm: 1.5,
      visitCharge: input.visitCharge,
      expectedArrivalMin: 35,
      availability: 'OFFLINE',
      workingDays: input.workingDays,
      workingHours: input.workingHours,
      verificationStatus: 'Verification Pending',
      verificationSnapshotLabel: 'Documents Pending — Not eligible for requests until reviewed',
      isEligible: false,
      completedJobs: 0,
      confirmedResolutions: 0,
      rating: 0,
      responseRate: 0,
      cancellationRate: 0,
      disputeCount: 0,
      residentialAddress: input.residentialAddress,
      documents: [],
      isDemo: useSandbox,
      createdAt: now,
      updatedAt: now,
    };
    setSandboxPros((prev) => [newPro, ...prev]);
    setActiveSandboxProUid(proId);
    if (useSandbox && input.termsAccepted === true) {
      setDemoConsents((prev) => [
        {
          id: buildDeterministicTermsRecordId(proId, TERMS_VERSION),
          userId: proId,
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: TERMS_VERSION,
          source: 'SIGNUP_NOTICE',
          recordedAt: now,
        },
        ...prev,
      ]);
    }
    setLangState(input.preferredLanguage);
    setActiveRole('SERVICE_PROFESSIONAL');
    setIsSandboxMode(useSandbox);
    appendAudit(
      proId,
      'SERVICE_PROFESSIONAL',
      'PRO_REGISTERED_PENDING_VERIFICATION',
      'PROFESSIONAL',
      proId,
      `New professional application submitted by ${newPro.displayName}. Held ineligible until admin review.`
    );
  };

  const signOut = async () => {
    setDbError(null);
    const departingUid = firebaseUser?.uid;
    clearClientSchedulingIdempotencyKeys();
    clearAiConsentHint(departingUid);
    setLiveConsents([]);
    setLiveConsentOwnerUid(null);
    setLiveConsentLoadedUid(null);
    setLiveConsentError(null);
    if (firebaseUser) {
      await fbSignOut(auth);
    }
    setActiveRole(null);
    setIsAuthorizedAdmin(false);
    setAdminSessionMeta(null);
    setIsSandboxMode(false);
    setActiveRequestId(null);
    setSubMessages({});
    setSubAgreements({});
    setSubInvitations({});
    setSubEvidence({});
    setSubSlotProposals({});
    setSubPrivateAddr({});
  };

  // ---- Authoritative Consent & Policy Actions ----
  const activeActorUid = isLive
    ? firebaseUser?.uid || ''
    : activeRole === 'SERVICE_PROFESSIONAL'
      ? currentProProfile?.uid || 'demo_pro_ramesh'
      : currentUserProfile?.uid || 'demo_user_anita';

  const scopedConsentRecords = useMemo<ConsentRecord[]>(() => {
    if (isLive) {
      if (!firebaseUser?.uid || liveConsentOwnerUid !== firebaseUser.uid) return [];
      return liveConsents;
    }
    if (isSandboxMode && activeActorUid) {
      return demoConsents.filter((r) => r.userId === activeActorUid);
    }
    return [];
  }, [isLive, firebaseUser?.uid, liveConsentOwnerUid, liveConsents, isSandboxMode, activeActorUid, demoConsents]);

  const consentLoading = Boolean(
    isLive && firebaseUser?.uid && liveConsentLoadedUid !== firebaseUser.uid
  );
  const consentError = isLive ? liveConsentError : null;
  const consentDiagnostic = isLive ? liveConsentDiagnostic : null;

  const retryConsentSync = useCallback(() => {
    setConsentRetryTick((n) => n + 1);
  }, []);

  const aiConsentStatus = useMemo<AiConsentStatus | 'LOADING' | 'ERROR'>(() => {
    if (isLive) {
      if (consentLoading) return 'LOADING';
      if (consentError) return 'ERROR';
    }
    return evaluateAiConsentStatus(scopedConsentRecords, PRIVACY_NOTICE_VERSION).status;
  }, [isLive, consentLoading, consentError, scopedConsentRecords]);

  const termsStatus = useMemo<TermsAcceptanceStatus | 'LOADING' | 'ERROR'>(() => {
    if (isLive) {
      if (consentLoading) return 'LOADING';
      if (serverTermsFallback && serverTermsFallback.uid === firebaseUser?.uid) {
        return serverTermsFallback.status;
      }
      if (consentError) return 'ERROR';
    }
    const legacyAcceptedAt = isLive ? liveUser?.termsAcceptedAt : undefined;
    return evaluateTermsAcceptance(scopedConsentRecords, TERMS_VERSION, legacyAcceptedAt).status;
  }, [isLive, consentLoading, consentError, serverTermsFallback, firebaseUser?.uid, scopedConsentRecords, liveUser?.termsAcceptedAt]);

  const needsOnboarding = useMemo<boolean>(() => {
    if (!isLive || !firebaseUser || !activeRole || activeRole === 'ADMIN') return false;
    if (activeRole === 'USER') {
      if (termsStatus === 'LOADING') return !liveUser?.mobile || !liveUser?.preferredLocality;
      return !isCustomerOnboardingComplete(liveUser, termsStatus);
    }
    if (activeRole === 'SERVICE_PROFESSIONAL') {
      return needsProfessionalOnboarding(liveOwnPro, termsStatus);
    }
    return false;
  }, [isLive, firebaseUser, activeRole, liveUser, liveOwnPro, termsStatus]);

  const grantOrWithdrawConsent = useCallback(
    async (
      purposeId: ConsentPurposeId,
      granted: boolean,
      source: ConsentRecord['source']
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!activeActorUid) {
        return { ok: false, error: 'Please sign in before updating privacy preferences.' };
      }
      const now = nowIso();
      const record: ConsentRecord = {
        id: `cns_${purposeId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        userId: activeActorUid,
        purposeId,
        granted,
        noticeVersion: purposeId === 'TERMS_OF_SERVICE' ? TERMS_VERSION : PRIVACY_NOTICE_VERSION,
        source,
        recordedAt: now,
        ...(granted ? {} : { withdrawnAt: now }),
      };

      if (isLive && firebaseUser?.uid) {
        try {
          await saveConsentRecordFs({ ...record, userId: firebaseUser.uid });
          // Optimistically append only AFTER Firestore confirms persistence so UI stays responsive
          setLiveConsents((prev) => [
            { ...record, userId: firebaseUser.uid },
            ...prev.filter((r) => r.id !== record.id),
          ]);
          setLiveConsentOwnerUid(firebaseUser.uid);
          setLiveConsentLoadedUid(firebaseUser.uid);
          setLiveConsentError(null);
          if (purposeId === 'AI_PROBLEM_CLASSIFICATION') {
            if (granted) setAiConsentHint(firebaseUser.uid, true, PRIVACY_NOTICE_VERSION);
            else clearAiConsentHint(firebaseUser.uid);
          }
          return { ok: true };
        } catch (err) {
          if (purposeId === 'AI_PROBLEM_CLASSIFICATION') {
            clearAiConsentHint(firebaseUser.uid);
          }
          return {
            ok: false,
            error: extractErrorMessage(err) || 'Could not save your privacy preference right now. Please try again.',
          };
        }
      }

      if (isSandboxMode) {
        setDemoConsents((prev) => [record, ...prev]);
        return { ok: true };
      }

      return { ok: false, error: 'Please sign in before updating privacy preferences.' };
    },
    [activeActorUid, isLive, firebaseUser?.uid, isSandboxMode]
  );

  const acceptCurrentTerms = useCallback(
    async (source: ConsentRecord['source'] = 'SIGNUP_NOTICE'): Promise<{ ok: boolean; error?: string }> => {
      if (!activeActorUid) {
        return { ok: false, error: 'Please sign in before accepting Terms of Service.' };
      }
      if (inFlightTermsRef.current) {
        return inFlightTermsRef.current;
      }

      const task = (async (): Promise<{ ok: boolean; error?: string }> => {
        const now = nowIso();
        const id = buildDeterministicTermsRecordId(activeActorUid, TERMS_VERSION);
        const record: ConsentRecord = {
          id,
          userId: activeActorUid,
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: TERMS_VERSION,
          source,
          recordedAt: now,
        };

        if (isLive && firebaseUser?.uid) {
          try {
            await recordTermsAcceptanceFs(firebaseUser.uid, TERMS_VERSION, source);
            setLiveConsents((prev) => [
              { ...record, userId: firebaseUser.uid },
              ...prev.filter((r) => r.id !== id),
            ]);
            setLiveConsentOwnerUid(firebaseUser.uid);
            setLiveConsentLoadedUid(firebaseUser.uid);
            setLiveConsentError(null);
            setLiveConsentDiagnostic(null);
            setServerTermsFallback(null);
            return { ok: true };
          } catch (err) {
            const info = classifyConsentReadError(err);
            return {
              ok: false,
              error: info.message || 'Could not record Terms acceptance. Please try again.',
            };
          }
        }

        if (isSandboxMode) {
          setDemoConsents((prev) => [record, ...prev.filter((r) => r.id !== id)]);
          return { ok: true };
        }

        return { ok: false, error: 'Please sign in before accepting Terms of Service.' };
      })();

      inFlightTermsRef.current = task;
      try {
        return await task;
      } finally {
        inFlightTermsRef.current = null;
      }
    },
    [activeActorUid, isLive, firebaseUser?.uid, isSandboxMode]
  );

  const saveCustomerOnboarding = useCallback(
    async (input: {
      displayName: string;
      mobile: string;
      preferredLanguage: string;
      preferredLocality: string;
      termsAccepted: boolean;
      aiConsentOptIn?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!isLive || !firebaseUser?.uid) {
        return { ok: false, error: 'Please sign in with Google before saving your live customer profile.' };
      }
      try {
        const now = nowIso();
        let acceptedAt = liveUser?.termsAcceptedAt;
        if (input.termsAccepted && termsStatus !== 'ACCEPTED') {
          const termsRes = await acceptCurrentTerms('SIGNUP_NOTICE');
          if (!termsRes.ok) {
            return { ok: false, error: termsRes.error || 'Could not record Terms of Service acceptance.' };
          }
          acceptedAt = now;
        }
        await saveCustomerOnboardingFs(
          firebaseUser.uid,
          {
            displayName: input.displayName,
            mobile: input.mobile,
            preferredLanguage: input.preferredLanguage,
            preferredLocality: input.preferredLocality,
            termsAcceptedAt: acceptedAt,
          },
          liveUser?.email || firebaseUser.email || ''
        );
        if (input.aiConsentOptIn === true && aiConsentStatus !== 'GRANTED') {
          await grantOrWithdrawConsent('AI_PROBLEM_CLASSIFICATION', true, 'SIGNUP_NOTICE');
        }
        setLangState(input.preferredLanguage);
        setLiveUser((prev) =>
          prev
            ? {
                ...prev,
                displayName: input.displayName.trim(),
                mobile: input.mobile.trim(),
                preferredLanguage: input.preferredLanguage,
                preferredLocality: input.preferredLocality.trim(),
                termsAcceptedAt: acceptedAt,
                updatedAt: now,
              }
            : prev
        );
        appendAudit(
          firebaseUser.uid,
          'USER',
          'CUSTOMER_ONBOARDING_COMPLETED',
          'USER',
          firebaseUser.uid,
          'Customer completed persistent live onboarding profile.'
        );
        return { ok: true };
      } catch (err) {
        return { ok: false, error: extractErrorMessage(err) || 'Could not save your profile right now.' };
      }
    },
    [isLive, firebaseUser, liveUser, termsStatus, acceptCurrentTerms, aiConsentStatus, grantOrWithdrawConsent, appendAudit]
  );

  const saveProfessionalApplication = useCallback(
    async (
      input: {
        displayName: string;
        legalName: string;
        mobile: string;
        residentialAddress: string;
        licenseRef?: string;
        primaryCategory: string;
        subcategories: string[];
        skills: string[];
        yearsExperience: number;
        description: string;
        locality: string;
        lat?: number;
        lng?: number;
        formattedAddress?: string;
        city?: string;
        state?: string;
        postalCode?: string;
        placeId?: string;
        eLoc?: string;
        serviceRadiusKm?: number;
        visitCharge: number;
        workingDays: string[];
        workingHours: string;
        termsAccepted: boolean;
      },
      mode: 'DRAFT' | 'SUBMIT'
    ): Promise<{ ok: boolean; error?: string; status?: ProfessionalVerificationStatus }> => {
      if (!isLive || !firebaseUser?.uid || !liveOwnPro) {
        return { ok: false, error: 'Please sign in with Google before saving your professional application.' };
      }
      try {
        const now = nowIso();
        if (input.termsAccepted && termsStatus !== 'ACCEPTED') {
          const termsRes = await acceptCurrentTerms('SIGNUP_NOTICE');
          if (!termsRes.ok) {
            return { ok: false, error: termsRes.error || 'Could not record Terms of Service acceptance.' };
          }
        }
        const nextStatus = await saveProfessionalApplicationFs(firebaseUser.uid, {
          ...input,
          email: liveOwnPro.email || firebaseUser.email || '',
          currentStatus: liveOwnPro.verificationStatus,
          isCurrentlyEligible: liveOwnPro.isEligible,
          mode,
        });
        setLiveOwnPro((prev) =>
          prev
            ? {
                ...prev,
                displayName: input.displayName.trim() || input.legalName.trim(),
                legalName: input.legalName.trim(),
                mobile: input.mobile.trim(),
                residentialAddress: input.residentialAddress.trim(),
                licenseRef: (input.licenseRef || '').trim(),
                primaryCategory: input.primaryCategory,
                subcategories: input.subcategories,
                skills: input.skills,
                specializations: input.subcategories.slice(0, 2),
                yearsExperience: input.yearsExperience,
                description: input.description.trim(),
                locality: input.locality.trim(),
                serviceAreas: [input.locality.trim()].filter(Boolean),
                lat: input.lat ?? prev.lat,
                lng: input.lng ?? prev.lng,
                formattedAddress: input.formattedAddress ?? prev.formattedAddress,
                city: input.city ?? prev.city,
                state: input.state ?? prev.state,
                postalCode: input.postalCode ?? prev.postalCode,
                placeId: input.placeId ?? prev.placeId,
                eLoc: input.eLoc ?? prev.eLoc,
                serviceRadiusKm: input.serviceRadiusKm ?? prev.serviceRadiusKm,
                visitCharge: input.visitCharge,
                workingDays: input.workingDays,
                workingHours: input.workingHours,
                verificationStatus: nextStatus,
                updatedAt: now,
              }
            : prev
        );
        appendAudit(
          firebaseUser.uid,
          'SERVICE_PROFESSIONAL',
          mode === 'SUBMIT' ? 'PRO_APPLICATION_SUBMITTED' : 'PRO_APPLICATION_DRAFT_SAVED',
          'PROFESSIONAL',
          firebaseUser.uid,
          `Professional application ${mode === 'SUBMIT' ? 'submitted for review' : 'saved as draft'} (status=${nextStatus}, isEligible=${liveOwnPro.isEligible}).`
        );
        return { ok: true, status: nextStatus };
      } catch (err) {
        return { ok: false, error: extractErrorMessage(err) || 'Could not save your application right now.' };
      }
    },
    [isLive, firebaseUser, liveOwnPro, termsStatus, acceptCurrentTerms, appendAudit]
  );

  const openPolicyViewer = useCallback((docId: PolicyDocId) => {
    setActivePolicyDoc(docId);
  }, []);

  const closePolicyViewer = useCallback(() => {
    setActivePolicyDoc(null);
  }, []);

  const showFirstVisitBanner = shouldShowFirstVisitBanner(firstVisitPrefs, PRIVACY_NOTICE_VERSION);

  const openPrivacyPreferences = useCallback(() => setPrivacyPrefsModalOpen(true), []);
  const closePrivacyPreferences = useCallback(() => setPrivacyPrefsModalOpen(false), []);

  const saveFirstVisitPreferences = useCallback(
    async (
      decision: FirstVisitPrivacyPreferences['decision'],
      optional?: OptionalPrivacyPrefs
    ): Promise<{ ok: boolean; error?: string; syncedLiveCount: number }> => {
      const nextPrefs = buildFirstVisitPreferences(decision, PRIVACY_NOTICE_VERSION, optional);
      setFirstVisitPrefs(nextPrefs);
      try {
        localStorage.setItem(FIRST_VISIT_PREFS_KEY, JSON.stringify(nextPrefs));
      } catch {
        // ignore storage quota errors; React state still reflects user decision
      }

      // Live authenticated session: explicitly write changed OPTIONAL consent records to Firestore.
      // Never touches TERMS_OF_SERVICE or CORE_BOOKING_FULFILLMENT; pre-login choices NEVER auto-sync later.
      if (isLive && firebaseUser?.uid) {
        let syncedLiveCount = 0;
        const errors: string[] = [];
        for (const mapping of OPTIONAL_PURPOSE_MAPPINGS) {
          const desired = nextPrefs.optional[mapping.key];
          const existing = liveConsents
            .filter((r) => r.purposeId === mapping.purposeId && r.noticeVersion === PRIVACY_NOTICE_VERSION)
            .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
          const currentGranted = existing ? existing.granted : false;
          if (existing && currentGranted === desired) continue;
          if (!existing && !desired) continue;
          const res = await grantOrWithdrawConsent(mapping.purposeId, desired, 'PRIVACY_CENTER');
          if (res.ok) syncedLiveCount += 1;
          else if (res.error) errors.push(res.error);
        }
        if (errors.length > 0) {
          return {
            ok: false,
            error: `Browser preferences saved, but some account privacy records could not be updated: ${errors[0]}`,
            syncedLiveCount,
          };
        }
        return { ok: true, syncedLiveCount };
      }

      // Demo sandbox session: keep optional records strictly isolated in localStorage demoConsents
      if (isSandboxMode && activeActorUid) {
        const now = nowIso();
        const additions: ConsentRecord[] = OPTIONAL_PURPOSE_MAPPINGS.map((mapping) => ({
          id: `cns_demo_${mapping.purposeId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          userId: activeActorUid,
          purposeId: mapping.purposeId,
          granted: nextPrefs.optional[mapping.key],
          noticeVersion: PRIVACY_NOTICE_VERSION,
          source: 'PRIVACY_CENTER',
          recordedAt: now,
          ...(nextPrefs.optional[mapping.key] ? {} : { withdrawnAt: now }),
        }));
        setDemoConsents((prev) => [...additions, ...prev]);
      }

      return { ok: true, syncedLiveCount: 0 };
    },
    [isLive, firebaseUser?.uid, liveConsents, grantOrWithdrawConsent, isSandboxMode, activeActorUid]
  );

  // ---- Global Nav Drawer, Help Centre & Product Feedback ----
  const openGlobalNav = useCallback(() => setGlobalNavOpen(true), []);
  const closeGlobalNav = useCallback(() => setGlobalNavOpen(false), []);
  const openHelpCenter = useCallback(() => setHelpCenterOpen(true), []);
  const closeHelpCenter = useCallback(() => setHelpCenterOpen(false), []);
  const openFeedbackModal = useCallback(() => setFeedbackModalOpen(true), []);
  const closeFeedbackModal = useCallback(() => setFeedbackModalOpen(false), []);
  const openContactUs = useCallback(() => setContactUsOpen(true), []);
  const closeContactUs = useCallback(() => setContactUsOpen(false), []);
  const openDiagnosticsCoverage = useCallback(() => setDiagnosticsCoverageOpen(true), []);
  const closeDiagnosticsCoverage = useCallback(() => setDiagnosticsCoverageOpen(false), []);

  const navigatePortalTab = useCallback(
    (tab: string) => {
      setGlobalNavOpen(false);
      setHelpCenterOpen(false);
      setFeedbackModalOpen(false);
      setContactUsOpen(false);
      if (activeRole === 'USER') {
        navigateTo(`/user?tab=${encodeURIComponent(tab)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else if (activeRole === 'SERVICE_PROFESSIONAL') {
        navigateTo(`/pro?tab=${encodeURIComponent(tab)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else if (activeRole === 'ADMIN') {
        navigateTo(`/admin?tab=${encodeURIComponent(tab)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [activeRole]
  );

  const openOfficialSupport = useCallback(() => {
    setGlobalNavOpen(false);
    setHelpCenterOpen(false);
    setFeedbackModalOpen(false);
    setContactUsOpen(false);
    if (activeRole === 'USER') {
      navigateTo('/user?tab=support');
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else if (activeRole === 'SERVICE_PROFESSIONAL') {
      navigateTo('/pro?tab=appeals');
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else if (activeRole === 'ADMIN') {
      navigateTo('/admin?tab=support');
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else {
      setActivePolicyDoc('grievance');
    }
  }, [activeRole]);

  const productFeedbackList = isLive ? liveFeedbackList : demoFeedbackList;

  const submitProductFeedback = useCallback(
    async (input: {
      category: ProductFeedbackCategory;
      rating?: number;
      subject: string;
      message: string;
      pagePath?: string;
    }): Promise<{ ok: boolean; error?: string; isDemo: boolean }> => {
      const subject = input.subject.trim();
      const message = input.message.trim();
      if (subject.length < 2 || subject.length > 120) {
        return { ok: false, error: 'Please enter a short subject (2 to 120 characters).', isDemo: !isLive };
      }
      if (message.length < 5 || message.length > 2000) {
        return { ok: false, error: 'Please share a bit more detail (5 to 2,000 characters).', isDemo: !isLive };
      }
      const id = `fbk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const pagePath = (input.pagePath ?? (typeof window !== 'undefined' ? window.location.pathname : '/')).slice(0, 120);
      const role: AccountRole = activeRole ?? 'USER';
      const validRating =
        typeof input.rating === 'number' && Number.isFinite(input.rating) && input.rating >= 1 && input.rating <= 5
          ? Math.round(input.rating)
          : undefined;

      if (isLive && firebaseUser?.uid) {
        try {
          await createProductFeedbackFs({
            id,
            userId: firebaseUser.uid,
            userRole: role,
            category: input.category,
            rating: validRating,
            subject,
            message,
            pagePath,
          });
          return { ok: true, isDemo: false };
        } catch (err) {
          return {
            ok: false,
            error: extractErrorMessage(err) || 'Could not submit product feedback right now. Please try again.',
            isDemo: false,
          };
        }
      }

      const demoItem: ProductFeedbackRecord = {
        id,
        userId: activeActorUid || 'demo_visitor',
        userRole: role,
        category: input.category,
        rating: validRating,
        subject,
        message,
        pagePath,
        status: 'NEW',
        isDemo: true,
        createdAt: nowIso(),
      };
      setDemoFeedbackList((prev) => [demoItem, ...prev].slice(0, 50));
      return { ok: true, isDemo: true };
    },
    [isLive, firebaseUser?.uid, activeRole, activeActorUid]
  );

  // ---- Profile Actions ----
  const updateUserProfile = (patch: Partial<Pick<UserProfile, 'displayName' | 'mobile' | 'preferredLocality' | 'preferredLanguage'>>) => {
    if (patch.preferredLanguage) setLangState(patch.preferredLanguage);
    if (isLive && firebaseUser && liveUser) {
      setLiveUser((prev) => (prev ? { ...prev, ...patch, updatedAt: nowIso() } : prev));
      updateUserProfileFs(firebaseUser.uid, patch, liveUser.email || firebaseUser.email || '').catch(reportDbError);
      return;
    }
    setSandboxUser((prev) => (prev ? { ...prev, ...patch, updatedAt: nowIso() } : prev));
  };

  const toggleSavedProfessional = (proId: string) => {
    const cleanId = proId.trim();
    if (!cleanId) return;
    const toggle = (existing: string[] = []) =>
      existing.includes(cleanId)
        ? existing.filter((id) => id !== cleanId)
        : [cleanId, ...existing].slice(0, 50);

    if (isLive && firebaseUser && liveUser) {
      const next = toggle(liveUser.savedProfessionalIds);
      setLiveUser((prev) => (prev ? { ...prev, savedProfessionalIds: next, updatedAt: nowIso() } : prev));
      updateUserProfileFs(
        firebaseUser.uid,
        { savedProfessionalIds: next },
        liveUser.email || firebaseUser.email || ''
      ).catch(reportDbError);
      return;
    }
    setSandboxUser((prev) =>
      prev
        ? { ...prev, savedProfessionalIds: toggle(prev.savedProfessionalIds), updatedAt: nowIso() }
        : prev
    );
  };

  const addSavedAddress = (addr: Omit<SavedAddress, 'id'>) => {
    const newAddr: SavedAddress = { ...addr, id: uid('addr') };
    const mergeList = (prevList: SavedAddress[]) => {
      const normalized = newAddr.isDefault
        ? prevList.map((a) => ({ ...a, isDefault: false }))
        : prevList;
      const merged = [newAddr, ...normalized].slice(0, 10);
      if (!merged.some((a) => a.isDefault) && merged.length > 0) merged[0] = { ...merged[0], isDefault: true };
      return merged;
    };
    if (isLive && firebaseUser && liveUser) {
      const next = mergeList(liveUser.savedAddresses);
      setLiveUser((prev) => (prev ? { ...prev, savedAddresses: next, updatedAt: nowIso() } : prev));
      updateUserProfileFs(firebaseUser.uid, { savedAddresses: next }, liveUser.email || firebaseUser.email || '').catch(reportDbError);
      return;
    }
    setSandboxUser((prev) =>
      prev ? { ...prev, savedAddresses: mergeList(prev.savedAddresses), updatedAt: nowIso() } : prev
    );
  };

  const setDefaultSavedAddress = (id: string) => {
    const apply = (list: SavedAddress[]) => list.map((a) => ({ ...a, isDefault: a.id === id }));
    if (isLive && firebaseUser && liveUser) {
      const next = apply(liveUser.savedAddresses);
      setLiveUser((prev) => (prev ? { ...prev, savedAddresses: next, updatedAt: nowIso() } : prev));
      updateUserProfileFs(firebaseUser.uid, { savedAddresses: next }, liveUser.email || firebaseUser.email || '').catch(reportDbError);
      return;
    }
    setSandboxUser((prev) => (prev ? { ...prev, savedAddresses: apply(prev.savedAddresses), updatedAt: nowIso() } : prev));
  };

  const removeSavedAddress = (id: string) => {
    if (isLive && firebaseUser && liveUser) {
      const next = liveUser.savedAddresses.filter((a) => a.id !== id);
      setLiveUser((prev) => (prev ? { ...prev, savedAddresses: next, updatedAt: nowIso() } : prev));
      updateUserProfileFs(firebaseUser.uid, { savedAddresses: next }, liveUser.email || firebaseUser.email || '').catch(reportDbError);
      return;
    }
    setSandboxUser((prev) =>
      prev ? { ...prev, savedAddresses: prev.savedAddresses.filter((a) => a.id !== id), updatedAt: nowIso() } : prev
    );
  };

  const updateProProfile = (patch: Partial<ProfessionalProfile>) => {
    const safePatch: Partial<ProfessionalProfile> = { ...patch };
    delete safePatch.isEligible;
    delete safePatch.verificationStatus;

    if (isLive && firebaseUser) {
      setLiveOwnPro((prev) => (prev ? { ...prev, ...safePatch, updatedAt: nowIso() } : prev));
      updateProProfileFs(firebaseUser.uid, safePatch).catch(reportDbError);
      return;
    }
    setSandboxPros((prev) =>
      prev.map((p) => (p.uid === activeSandboxProUid ? { ...p, ...safePatch, updatedAt: nowIso() } : p))
    );
  };

  const submitProVerificationDoc = (docInput: Omit<VerificationDocumentRecord, 'id' | 'status' | 'uploadedAt'>) => {
    const newDoc: VerificationDocumentRecord = {
      ...docInput,
      id: uid('doc'),
      status: 'SUBMITTED',
      uploadedAt: nowIso(),
    };
    if (isLive && firebaseUser && liveOwnPro) {
      const docs = [...(liveOwnPro.documents || []), newDoc].slice(0, 15);
      const nextStatus =
        !liveOwnPro.isEligible &&
        (liveOwnPro.verificationStatus === 'Registration Incomplete' ||
          liveOwnPro.verificationStatus === 'Reverification Required')
          ? 'Documents Submitted'
          : liveOwnPro.verificationStatus;
      setLiveOwnPro((prev) => (prev ? { ...prev, documents: docs, verificationStatus: nextStatus, updatedAt: nowIso() } : prev));
      submitProVerificationDocFs(
        firebaseUser.uid,
        liveOwnPro.legalName || liveOwnPro.displayName,
        liveOwnPro.documents || [],
        newDoc,
        liveOwnPro.isEligible,
        liveOwnPro.verificationStatus
      ).catch(reportDbError);
      appendAudit(
        firebaseUser.uid,
        'SERVICE_PROFESSIONAL',
        'VERIFICATION_DOC_SUBMITTED',
        'PROFESSIONAL',
        firebaseUser.uid,
        `Submitted ${docInput.label} (${docInput.fileName}). Authenticity pending admin review.`
      );
      return;
    }

    setSandboxPros((prev) =>
      prev.map((p) => {
        if (p.uid !== activeSandboxProUid) return p;
        const docs = [...(p.documents || []), newDoc];
        return {
          ...p,
          documents: docs,
          verificationStatus: p.isEligible ? p.verificationStatus : 'Documents Submitted',
          verificationSnapshotLabel: p.isEligible
            ? p.verificationSnapshotLabel
            : 'Documents Submitted — Pending Admin Review (Not yet verified)',
          updatedAt: nowIso(),
        };
      })
    );
    appendAudit(
      activeSandboxProUid,
      'SERVICE_PROFESSIONAL',
      'VERIFICATION_DOC_SUBMITTED',
      'PROFESSIONAL',
      activeSandboxProUid,
      `Submitted ${docInput.label} (${docInput.fileName}). Authenticity pending human review.`
    );
  };

  // ---- Admin Actions ----
  const adminUpdateProVerification = (
    proId: string,
    status: ProfessionalVerificationStatus,
    isEligible: boolean,
    note?: string
  ) => {
    if (isLive && firebaseUser && hasDirectFirestoreAdmin) {
      adminUpdateProVerificationFs(proId, status, isEligible, note || '', firebaseUser.uid).catch(reportDbError);
      return;
    }
    if (isLive && isAuthorizedAdmin && !hasDirectFirestoreAdmin) {
      setDbError('Limited billing-free mode: modifying Firestore professional records requires Firebase Auth custom claims.');
      return;
    }
    if (isLive && !isAuthorizedAdmin) {
      setDbError('Unauthorized: Only verified Admin accounts can change professional eligibility.');
      return;
    }

    setSandboxPros((prev) =>
      prev.map((p) =>
        p.uid === proId
          ? {
              ...p,
              verificationStatus: status,
              isEligible,
              verificationSnapshotLabel: `${status}${isEligible ? ' · Eligible for matching' : ' · Restricted from new requests'}${p.isDemo ? ' (Sample)' : ''}`,
              availability: isEligible ? p.availability : 'OFFLINE',
              documents: p.documents?.map((d) => ({
                ...d,
                status: isEligible ? 'REVIEWED_APPROVED' : status === 'Verification Rejected' ? 'REJECTED' : d.status,
                reviewerNote: note || d.reviewerNote,
              })),
              updatedAt: nowIso(),
            }
          : p
      )
    );
    pushSandboxNotification(
      proId,
      'SERVICE_PROFESSIONAL',
      `Verification status updated: ${status}`,
      note || (isEligible ? 'You are now eligible to receive matching requests.' : 'New requests remain paused pending compliance.')
    );
    appendAudit(
      'admin_sandbox',
      'ADMIN',
      'PRO_VERIFICATION_UPDATED',
      'PROFESSIONAL',
      proId,
      `Admin set status=${status}, isEligible=${isEligible}. ${note || ''}`
    );
  };

  const adminUpdateComplaint = (complaintId: string, status: ComplaintRecord['status'], adminNotes: string) => {
    if (isLive && firebaseUser && hasDirectFirestoreAdmin) {
      adminUpdateComplaintFs(complaintId, status, adminNotes, firebaseUser.uid).catch(reportDbError);
      return;
    }
    if (isLive && isAuthorizedAdmin && !hasDirectFirestoreAdmin) {
      setDbError('Limited billing-free mode: direct Firestore complaint mutations require Firebase Auth custom claims.');
      return;
    }
    if (isLive && !isAuthorizedAdmin) {
      setDbError('Unauthorized: Only verified Admin accounts can review complaints.');
      return;
    }
    setSandboxComplaints((prev) =>
      prev.map((c) => (c.id === complaintId ? { ...c, status, adminNotes, updatedAt: nowIso() } : c))
    );
    appendAudit('admin_sandbox', 'ADMIN', 'COMPLAINT_REVIEWED', 'COMPLAINT', complaintId, `Complaint ${complaintId} marked ${status}.`);
  };

  // ---- Booking Engine & Phase 2 Milestone 1 Scheduling ----
  const updateProviderAvailability = async (
    schedule: ProviderAvailabilitySchedule
  ): Promise<{ ok: boolean; message?: string }> => {
    const previousSchedule = providerAvailabilityMap[schedule.proId];
    setProviderAvailabilityMap((prev) => ({ ...prev, [schedule.proId]: schedule }));
    if (isLive && firebaseUser) {
      try {
        const res = await updateProviderAvailabilityApi({
          proId: schedule.proId,
          timezone: schedule.timezone,
          workingDays: schedule.workingDays,
          startHour: schedule.startHour,
          endHour: schedule.endHour,
          blockedDates: schedule.blockedDates,
          blockedPeriods: schedule.blockedPeriods,
        });
        if (!res.ok) {
          setProviderAvailabilityMap((prev) => {
            const next = { ...prev };
            if (previousSchedule) next[schedule.proId] = previousSchedule;
            else delete next[schedule.proId];
            return next;
          });
          const msg = res.message || `Could not save availability (HTTP ${res.status}).`;
          setDbError(msg);
          return { ok: false, message: msg };
        }
        const saved = res.data?.schedule || schedule;
        setProviderAvailabilityMap((prev) => ({ ...prev, [saved.proId]: saved }));
        return { ok: true, message: 'Availability schedule saved.' };
      } catch (err) {
        // Roll back optimistic state so the UI never displays an unsaved schedule as saved.
        setProviderAvailabilityMap((prev) => {
          const next = { ...prev };
          if (previousSchedule) next[schedule.proId] = previousSchedule;
          else delete next[schedule.proId];
          return next;
        });
        const msg = extractErrorMessage(err);
        reportDbError(err);
        return { ok: false, message: msg };
      }
    }
    appendAudit(
      schedule.proId,
      'SERVICE_PROFESSIONAL',
      'PROVIDER_AVAILABILITY_UPDATED',
      'AVAILABILITY',
      schedule.proId,
      `Updated working schedule (${schedule.timezone}, ${schedule.startHour}:00–${schedule.endHour}:00).`
    );
    return { ok: true, message: 'Availability schedule saved.' };
  };

  const createAndDispatchRequest = async (payload: {
    categoryId: string;
    subcategory: string;
    problemText: string;
    aiSummary?: string;
    aiRecommendedCategory?: string;
    discoveryMediaName?: string;
    selectedProIds: string[];
    requestedSlot?: TimeSlotWindow;
  }): Promise<ServiceRequestRecord | null> => {
    const user = currentUserProfile ?? createInitialSandboxUser();
    const requestId = uid('req');
    const repairId = generateRepairId();
    const now = nowIso();
    const eligiblePros = payload.selectedProIds
      .map((pid) => professionals.find((p) => p.uid === pid))
      .filter((p): p is ProfessionalProfile => Boolean(p && p.isEligible));

    const invitations: ProviderInvitation[] = eligiblePros.map((p) => ({
      proId: p.uid,
      proName: p.displayName,
      requestId,
      userId: user.uid,
      status: 'PENDING',
      visitCharge: p.visitCharge,
    }));

    const rec: ServiceRequestRecord = {
      id: requestId,
      repairId,
      userId: user.uid,
      userName: user.displayName,
      assignedProId: null,
      assignedProName: null,
      categoryId: payload.categoryId,
      subcategory: payload.subcategory,
      problemText: payload.problemText,
      discoveryMediaName: payload.discoveryMediaName,
      aiSummary: payload.aiSummary,
      aiRecommendedCategory: payload.aiRecommendedCategory,
      status: 'SENT_TO_PROVIDERS',
      visitCharge: invitations[0]?.visitCharge ?? 150,
      initialEstimate: 0,
      approvedEstimate: 0,
      additionalWork: [],
      agreementVersion: 0,
      userAgreedVersion: 0,
      proAgreedVersion: 0,
      requestedSlot: payload.requestedSlot,
      slotProposalVersion: 0,
      slotProposals: [],
      agreements: [],
      invitations,
      messages: [],
      evidence: [],
      timeline: [
        {
          at: now,
          actor: user.displayName,
          label: `Confirmed recommendation & sent to ${invitations.length} eligible professional(s)${
            payload.requestedSlot ? ` — preferred slot ${formatSlotSummary(payload.requestedSlot)}` : ''
          }`,
          status: 'SENT_TO_PROVIDERS',
        },
      ],
      isDemo: !isLive,
      createdAt: now,
      updatedAt: now,
    };

    if (isLive && firebaseUser) {
      try {
        await createAndDispatchRequestFs({
          requestId,
          repairId,
          userId: firebaseUser.uid,
          userName: user.displayName,
          categoryId: payload.categoryId,
          subcategory: payload.subcategory,
          problemText: payload.problemText,
          aiSummary: payload.aiSummary,
          aiRecommendedCategory: payload.aiRecommendedCategory,
          discoveryMediaName: payload.discoveryMediaName,
          requestedSlot: payload.requestedSlot,
          invitedPros: eligiblePros.map((p) => ({ uid: p.uid, displayName: p.displayName, visitCharge: p.visitCharge })),
        });
        appendAudit(firebaseUser.uid, 'USER', 'REQUEST_DISPATCHED', 'REQUEST', requestId, `Dispatched ${repairId} to ${eligiblePros.length} eligible pros.`);
        return rec;
      } catch (err) {
        reportDbError(err);
        return null;
      }
    }

    setSandboxRequests((prev) => [rec, ...prev]);
    invitations.forEach((inv) => {
      pushSandboxNotification(
        inv.proId,
        'SERVICE_PROFESSIONAL',
        'New eligible service request',
        `${payload.subcategory} — ${payload.problemText.slice(0, 80)}`,
        requestId
      );
    });
    appendAudit(user.uid, 'USER', 'REQUEST_DISPATCHED', 'REQUEST', requestId, `Dispatched ${repairId} to ${invitations.length} pros.`);
    return rec;
  };

  // Atomic first-eligible-acceptance
  const acceptInvitation = async (requestId: string, proId: string): Promise<{ ok: boolean; reason?: string }> => {
    const pro = professionals.find((p) => p.uid === proId);
    if (!pro || !pro.isEligible) {
      return { ok: false, reason: 'Only eligible, verified professionals can accept requests.' };
    }

    if (isLive && firebaseUser) {
      if (proId !== firebaseUser.uid) {
        return { ok: false, reason: 'Simulated cross-account acceptance is disabled for live Firestore requests.' };
      }
      // Live mode is strictly server-authoritative: surface 503/401/403/409/network failures honestly, never fall back to client tx.
      try {
        const apiRes = await acceptRequestSchedulingApi(requestId);
        if (apiRes.ok) {
          appendAudit(pro.uid, 'SERVICE_PROFESSIONAL', 'PROVISIONAL_ACCEPTANCE', 'REQUEST', requestId, `${pro.displayName} won server-authoritative provisional reservation.`);
          return { ok: true };
        }
        const reason =
          apiRes.message ||
          `Could not accept request (HTTP ${apiRes.status}). Scheduling service may be unavailable.`;
        setDbError(reason);
        return { ok: false, reason };
      } catch (err) {
        const reason = extractErrorMessage(err) || 'Scheduling server is unreachable. Please retry later.';
        setDbError(reason);
        return { ok: false, reason };
      }
    }

    let accepted = false;
    let rejectionReason = 'Request is no longer open for acceptance.';

    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        if (r.assignedProId !== null || r.status !== 'SENT_TO_PROVIDERS') {
          rejectionReason = `Already provisionally accepted by ${r.assignedProName || 'another professional'}.`;
          return r;
        }
        const inv = r.invitations.find((i) => i.proId === proId);
        if (!inv || inv.status !== 'PENDING') {
          rejectionReason = 'Your invitation is no longer pending.';
          return r;
        }
        accepted = true;
        const now = nowIso();
        const defaultTerms: AgreementVersion = {
          version: 1,
          proposedBy: pro.uid,
          proposedByRole: 'SERVICE_PROFESSIONAL',
          visitCharge: pro.visitCharge,
          inspectionTerms: 'Visit charge covers on-site inspection & diagnosis. Final repair work starts only after estimate approval.',
          initialEstimate: 0,
          expectedArrival: `Approx. ${pro.expectedArrivalMin} mins after mutual confirmation`,
          materialPartsTerms: 'Parts billed transparently with prior approval.',
          additionalRequirements: 'Ensure water/power isolation valve is reachable if applicable.',
          additionalConditions: 'Exact address is released only after both parties confirm this version.',
          notes: 'Please confirm terms before your exact residential address is shared.',
          userConfirmed: false,
          proConfirmed: true,
          createdAt: now,
          updatedAt: now,
        };
        const hasRequestedSlot = Boolean(r.requestedSlot);
        const slotPropId = hasRequestedSlot ? uid('sp') : '';
        const initialProposal: SlotProposalRecord | null =
          hasRequestedSlot && r.requestedSlot
            ? {
                id: slotPropId,
                requestId: r.id,
                repairId: r.repairId,
                ...r.requestedSlot,
                proposedBy: r.userId,
                proposedByName: r.userName,
                proposedByRole: 'USER',
                version: 1,
                status: 'PENDING',
                userConfirmed: true,
                proConfirmed: false,
                note: 'Customer preferred appointment slot included with request.',
                createdAt: now,
                updatedAt: now,
              }
            : null;
        return {
          ...r,
          assignedProId: pro.uid,
          assignedProName: pro.displayName,
          visitCharge: pro.visitCharge,
          status: hasRequestedSlot ? 'SLOT_NEGOTIATION' : 'MUTUAL_AGREEMENT_PENDING',
          agreementVersion: 1,
          proAgreedVersion: 1,
          userAgreedVersion: 0,
          agreements: [defaultTerms],
          slotProposalVersion: initialProposal ? 1 : 0,
          slotProposals: initialProposal ? [initialProposal] : [],
          scheduledSlot:
            initialProposal && r.requestedSlot
              ? {
                  ...r.requestedSlot,
                  version: 1,
                  proposalId: initialProposal.id,
                  status: 'PENDING',
                  userConfirmedVersion: 1,
                  proConfirmedVersion: 0,
                }
              : r.scheduledSlot,
          invitations: r.invitations.map((item) =>
            item.proId === proId
              ? { ...item, status: 'ACCEPTED', respondedAt: now }
              : item.status === 'PENDING'
                ? { ...item, status: 'CLOSED_OTHER_ACCEPTED', respondedAt: now }
                : item
          ),
          messages: [
            ...r.messages,
            {
              id: uid('msg'),
              senderId: 'system',
              senderName: 'DURUSTO',
              senderRole: 'SYSTEM',
              body: `${pro.displayName} received a provisional reservation. Exact address stays hidden until both parties confirm the same slot and agreement version.`,
              createdAt: now,
            },
            ...(initialProposal
              ? [
                  {
                    id: uid('msg_sp'),
                    senderId: r.userId,
                    senderName: r.userName,
                    senderRole: 'USER' as const,
                    body: `Requested appointment slot v1: ${formatSlotSummary(initialProposal)}`,
                    messageType: 'SLOT_PROPOSAL' as const,
                    slotProposal: {
                      proposalId: initialProposal.id,
                      requestId: r.id,
                      date: initialProposal.date,
                      startTime: initialProposal.startTime,
                      endTime: initialProposal.endTime,
                      timezone: initialProposal.timezone,
                      startUtc: initialProposal.startUtc,
                      endUtc: initialProposal.endUtc,
                      proposedBy: r.userId,
                      proposedByName: r.userName,
                      proposedByRole: 'USER' as const,
                      version: 1,
                      status: 'PENDING' as const,
                      note: initialProposal.note,
                    },
                    createdAt: now,
                  },
                ]
              : []),
          ],
          timeline: [
            ...r.timeline,
            { at: now, actor: pro.displayName, label: 'Provisionally accepted (competing invitations closed)', status: 'PROVISIONALLY_ACCEPTED' },
            ...(initialProposal
              ? [{ at: now, actor: pro.displayName, label: `Reviewing requested slot v1: ${formatSlotSummary(initialProposal)}`, status: 'SLOT_NEGOTIATION' as BookingStatus }]
              : []),
            { at: now, actor: pro.displayName, label: 'Proposed agreement v1', status: hasRequestedSlot ? 'SLOT_NEGOTIATION' : 'MUTUAL_AGREEMENT_PENDING' },
          ],
          updatedAt: now,
        };
      })
    );

    if (accepted) {
      appendAudit(pro.uid, 'SERVICE_PROFESSIONAL', 'PROVISIONAL_ACCEPTANCE', 'REQUEST', requestId, `${pro.displayName} won atomic provisional reservation.`);
      return { ok: true };
    }
    return { ok: false, reason: rejectionReason };
  };

  const rejectInvitation = (requestId: string, proId: string) => {
    if (isLive && firebaseUser) {
      rejectInvitationFs(requestId, proId).catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              invitations: r.invitations.map((i) =>
                i.proId === proId && i.status === 'PENDING' ? { ...i, status: 'REJECTED', respondedAt: now } : i
              ),
              updatedAt: now,
            }
      )
    );
  };

  const sendChatMessage = (requestId: string, body: string, senderRole: 'USER' | 'SERVICE_PROFESSIONAL') => {
    const clean = body.trim();
    if (!clean) return;
    const senderName =
      senderRole === 'USER'
        ? currentUserProfile?.displayName || 'Customer'
        : currentProProfile?.displayName || 'Professional';
    const senderId = senderRole === 'USER' ? currentUserProfile?.uid || 'user' : currentProProfile?.uid || 'pro';

    if (isLive && firebaseUser) {
      sendChatMessageFs(requestId, firebaseUser.uid, senderName, senderRole, clean).catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              messages: [...r.messages, { id: uid('msg'), senderId, senderName, senderRole, body: clean, createdAt: now }],
              updatedAt: now,
            }
      )
    );
  };

  const proposeSlot = async (
    requestId: string,
    slotInput: { date: string; startTime: string; endTime: string; timezone?: string; note?: string },
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ): Promise<{ ok: boolean; message?: string }> => {
    const check = validateOneHourSlot(slotInput);
    if (!check.valid || !check.slot) {
      return { ok: false, message: check.message || 'Invalid 1-hour appointment slot.' };
    }
    if (isLive && firebaseUser) {
      const res = await createSlotProposalApi(requestId, slotInput);
      if (!res.ok) {
        const msg = res.message || `Slot proposal failed (${res.status}).`;
        setDbError(msg);
        return { ok: false, message: msg };
      }
      return { ok: true, message: 'Appointment slot proposal sent.' };
    }
    const slot = check.slot;
    const req = sandboxRequests.find((r) => r.id === requestId);
    if (!req || !req.assignedProId) {
      return { ok: false, message: 'A professional must provisionally accept before scheduling.' };
    }
    const pro = sandboxPros.find((p) => p.uid === req.assignedProId);
    if (!pro) return { ok: false, message: 'Assigned professional not found.' };
    const schedule =
      providerAvailabilityMap[pro.uid] ||
      buildDefaultAvailabilitySchedule({ proId: pro.uid, workingDays: pro.workingDays, workingHours: pro.workingHours });
    const confirmedLocks = sandboxRequests
      .filter((other) => other.id !== req.id && other.assignedProId === pro.uid && other.scheduledSlot?.status === 'CONFIRMED')
      .map((other) => ({
        requestId: other.id,
        startUtc: other.scheduledSlot!.startUtc,
        endUtc: other.scheduledSlot!.endUtc,
        status: 'LOCKED' as const,
      }));
    const availCheck = checkSlotAgainstAvailability({
      slot,
      schedule,
      availabilityStatus: pro.availability,
      existingLocks: confirmedLocks,
      ignoreRequestId: req.id,
    });
    if (!availCheck.available) {
      return { ok: false, message: availCheck.message || 'Selected slot is unavailable.' };
    }

    const now = nowIso();
    const actorName = byRole === 'USER' ? req.userName : req.assignedProName || 'Professional';
    const actorUid = byRole === 'USER' ? req.userId : req.assignedProId;
    const nextVersion = Math.max(req.slotProposalVersion || 0, ...(req.slotProposals || []).map((p) => p.version), 0) + 1;
    const proposalId = uid('sp');
    const cleanNote = slotInput.note?.trim().slice(0, 300);
    const proposal: SlotProposalRecord = {
      id: proposalId,
      requestId: req.id,
      repairId: req.repairId,
      ...slot,
      proposedBy: actorUid,
      proposedByName: actorName,
      proposedByRole: byRole,
      version: nextVersion,
      status: 'PENDING',
      userConfirmed: byRole === 'USER',
      proConfirmed: byRole === 'SERVICE_PROFESSIONAL',
      ...(cleanNote ? { note: cleanNote } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const hadConfirmed = req.status === 'CONFIRMED' || req.scheduledSlot?.status === 'CONFIRMED';

    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        const prior = (r.slotProposals || []).map((p) =>
          p.status === 'PENDING' || p.status === 'ACCEPTED' || p.status === 'CONFIRMED'
            ? { ...p, status: 'SUPERSEDED' as const, updatedAt: now }
            : p
        );
        return {
          ...r,
          status: 'SLOT_NEGOTIATION',
          slotProposalVersion: nextVersion,
          slotProposals: [proposal, ...prior],
          scheduledSlot: {
            ...slot,
            version: nextVersion,
            proposalId,
            status: 'PENDING',
            userConfirmedVersion: byRole === 'USER' ? nextVersion : 0,
            proConfirmedVersion: byRole === 'SERVICE_PROFESSIONAL' ? nextVersion : 0,
          },
          userAgreedVersion: hadConfirmed ? 0 : r.userAgreedVersion,
          proAgreedVersion: hadConfirmed ? 0 : r.proAgreedVersion,
          messages: [
            ...r.messages,
            {
              id: uid('msg_sp'),
              senderId: actorUid,
              senderName: actorName,
              senderRole: byRole,
              body: `Slot proposal v${nextVersion}: ${formatSlotSummary(slot)}${cleanNote ? ` — ${cleanNote}` : ''}`,
              messageType: 'SLOT_PROPOSAL',
              slotProposal: {
                proposalId,
                requestId: r.id,
                date: slot.date,
                startTime: slot.startTime,
                endTime: slot.endTime,
                timezone: slot.timezone,
                startUtc: slot.startUtc,
                endUtc: slot.endUtc,
                proposedBy: actorUid,
                proposedByName: actorName,
                proposedByRole: byRole,
                version: nextVersion,
                status: 'PENDING',
                ...(cleanNote ? { note: cleanNote } : {}),
              },
              createdAt: now,
            },
          ],
          timeline: [
            ...r.timeline,
            {
              at: now,
              actor: actorName,
              label: `Proposed slot v${nextVersion}: ${formatSlotSummary(slot)}${hadConfirmed ? ' — prior confirmations invalidated' : ''}`,
              status: 'SLOT_NEGOTIATION',
            },
          ],
          updatedAt: now,
        };
      })
    );
    appendAudit(
      actorUid,
      byRole,
      hadConfirmed ? 'BOOKING_CONFIRMATION_INVALIDATED' : 'SLOT_PROPOSAL_CREATED',
      'SLOT_PROPOSAL',
      proposalId,
      `Proposed slot v${nextVersion} (${formatSlotSummary(slot)}) on ${req.repairId}.`
    );
    return { ok: true, message: `Slot proposal v${nextVersion} sent.` };
  };

  const respondSlotProposal = async (
    requestId: string,
    proposalId: string,
    decision: 'ACCEPT' | 'REJECT',
    expectedVersion: number,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ): Promise<{ ok: boolean; message?: string }> => {
    if (isLive && firebaseUser) {
      const res = await respondSlotProposalApi(requestId, proposalId, { decision, expectedVersion });
      if (!res.ok) {
        const msg = res.message || `Could not update slot proposal (${res.status}).`;
        setDbError(msg);
        return { ok: false, message: msg };
      }
      return { ok: true, message: decision === 'ACCEPT' ? 'Slot mutually accepted.' : 'Slot rejected.' };
    }

    const req = sandboxRequests.find((r) => r.id === requestId);
    const proposal = req?.slotProposals?.find((p) => p.id === proposalId);
    if (!req || !proposal) return { ok: false, message: 'Slot proposal not found.' };
    if (proposal.version !== expectedVersion || proposal.version !== (req.slotProposalVersion || proposal.version)) {
      return { ok: false, message: 'A newer slot proposal exists. Please review the latest version.' };
    }
    if (proposal.proposedByRole === byRole) {
      return { ok: false, message: 'You cannot accept your own slot proposal.' };
    }
    if (proposal.status !== 'PENDING') {
      return { ok: false, message: 'This slot proposal is no longer pending.' };
    }
    if (decision === 'ACCEPT' && req.assignedProId) {
      const pro = sandboxPros.find((p) => p.uid === req.assignedProId);
      if (!pro) return { ok: false, message: 'Professional not found.' };
      const schedule =
        providerAvailabilityMap[pro.uid] ||
        buildDefaultAvailabilitySchedule({ proId: pro.uid, workingDays: pro.workingDays, workingHours: pro.workingHours });
      const confirmedLocks = sandboxRequests
        .filter((other) => other.id !== req.id && other.assignedProId === pro.uid && other.scheduledSlot?.status === 'CONFIRMED')
        .map((other) => ({
          requestId: other.id,
          startUtc: other.scheduledSlot!.startUtc,
          endUtc: other.scheduledSlot!.endUtc,
          status: 'LOCKED' as const,
        }));
      const availCheck = checkSlotAgainstAvailability({
        slot: proposal,
        schedule,
        availabilityStatus: pro.availability,
        existingLocks: confirmedLocks,
        ignoreRequestId: req.id,
      });
      if (!availCheck.available) {
        return { ok: false, message: availCheck.message || 'Slot is no longer available.' };
      }
    }

    const now = nowIso();
    const actorName = byRole === 'USER' ? req.userName : req.assignedProName || 'Professional';
    const nextStatus: BookingStatus = decision === 'ACCEPT' ? 'MUTUAL_SLOT_ACCEPTED' : 'SLOT_NEGOTIATION';

    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        return {
          ...r,
          status: nextStatus,
          slotProposals: (r.slotProposals || []).map((p) =>
            p.id === proposalId
              ? {
                  ...p,
                  status: decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED',
                  userConfirmed: decision === 'ACCEPT' ? true : p.userConfirmed,
                  proConfirmed: decision === 'ACCEPT' ? true : p.proConfirmed,
                  respondedAt: now,
                  updatedAt: now,
                }
              : p
          ),
          scheduledSlot: {
            date: proposal.date,
            startTime: proposal.startTime,
            endTime: proposal.endTime,
            timezone: proposal.timezone,
            startUtc: proposal.startUtc,
            endUtc: proposal.endUtc,
            version: proposal.version,
            proposalId: proposal.id,
            status: decision === 'ACCEPT' ? 'MUTUAL_ACCEPTED' : 'PENDING',
            userConfirmedVersion: decision === 'ACCEPT' ? proposal.version : 0,
            proConfirmedVersion: decision === 'ACCEPT' ? proposal.version : 0,
          },
          messages: r.messages.map((m) =>
            m.messageType === 'SLOT_PROPOSAL' && m.slotProposal?.proposalId === proposalId
              ? { ...m, slotProposal: { ...m.slotProposal, status: decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED' } }
              : m
          ),
          timeline: [
            ...r.timeline,
            {
              at: now,
              actor: actorName,
              label:
                decision === 'ACCEPT'
                  ? `Mutually accepted slot v${proposal.version}: ${formatSlotSummary(proposal)}`
                  : `Rejected slot v${proposal.version}: ${formatSlotSummary(proposal)}`,
              status: nextStatus,
            },
          ],
          updatedAt: now,
        };
      })
    );
    return {
      ok: true,
      message: decision === 'ACCEPT' ? 'Time slot accepted by both parties. Confirm agreement to finalize booking.' : 'Slot rejected. Propose an alternate 1-hour slot.',
    };
  };

  const confirmScheduledBooking = async (
    requestId: string,
    expectedSlotVersion: number,
    expectedAgreementVersion: number,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ): Promise<{ ok: boolean; message?: string }> => {
    if (isLive && firebaseUser) {
      const res = await confirmScheduledBookingApi(requestId, { expectedSlotVersion, expectedAgreementVersion });
      if (!res.ok) {
        const msg = res.message || `Could not confirm booking (${res.status}).`;
        setDbError(msg);
        return { ok: false, message: msg };
      }
      return { ok: true, message: 'Appointment confirmed by server.' };
    }
    const req = sandboxRequests.find((r) => r.id === requestId);
    if (!req || !req.assignedProId) return { ok: false, message: 'Booking or professional missing.' };
    const slot = req.scheduledSlot;
    if (!slot || slot.status !== 'MUTUAL_ACCEPTED' || slot.version !== expectedSlotVersion) {
      return { ok: false, message: 'Both parties must mutually accept the same latest time slot first.' };
    }
    if (
      req.agreementVersion <= 0 ||
      req.agreementVersion !== expectedAgreementVersion ||
      req.userAgreedVersion !== req.agreementVersion ||
      req.proAgreedVersion !== req.agreementVersion
    ) {
      return { ok: false, message: 'Both parties must confirm the exact same latest service agreement version first.' };
    }
    const pro = sandboxPros.find((p) => p.uid === req.assignedProId);
    if (!pro) return { ok: false, message: 'Professional not found.' };
    const schedule =
      providerAvailabilityMap[pro.uid] ||
      buildDefaultAvailabilitySchedule({ proId: pro.uid, workingDays: pro.workingDays, workingHours: pro.workingHours });
    const confirmedLocks = sandboxRequests
      .filter((other) => other.id !== req.id && other.assignedProId === pro.uid && other.scheduledSlot?.status === 'CONFIRMED')
      .map((other) => ({
        requestId: other.id,
        startUtc: other.scheduledSlot!.startUtc,
        endUtc: other.scheduledSlot!.endUtc,
        status: 'LOCKED' as const,
      }));
    const availCheck = checkSlotAgainstAvailability({
      slot,
      schedule,
      availabilityStatus: pro.availability,
      existingLocks: confirmedLocks,
      ignoreRequestId: req.id,
    });
    if (!availCheck.available) {
      return { ok: false, message: availCheck.message || 'Slot conflict detected.' };
    }

    const now = nowIso();
    const actorName = byRole === 'USER' ? req.userName : req.assignedProName || 'Professional';
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              status: 'CONFIRMED',
              startOtp: r.startOtp || generateDemoOtp(),
              scheduledSlot: { ...slot, status: 'CONFIRMED', confirmedAt: now },
              slotProposals: (r.slotProposals || []).map((p) =>
                p.id === slot.proposalId ? { ...p, status: 'CONFIRMED', updatedAt: now } : p
              ),
              messages: r.messages.map((m) =>
                m.messageType === 'SLOT_PROPOSAL' && m.slotProposal?.proposalId === slot.proposalId
                  ? { ...m, slotProposal: { ...m.slotProposal, status: 'CONFIRMED' } }
                  : m
              ),
              timeline: [
                ...r.timeline,
                {
                  at: now,
                  actor: actorName,
                  label: `Appointment CONFIRMED for ${formatSlotSummary(slot)} (slot v${slot.version}, agreement v${r.agreementVersion})`,
                  status: 'CONFIRMED',
                },
              ],
              updatedAt: now,
            }
      )
    );
    return { ok: true, message: 'Appointment confirmed! Exact address access is now unlocked.' };
  };

  const proposeAgreement = async (
    requestId: string,
    terms: AgreementTermsInput,
    byRole: 'USER' | 'SERVICE_PROFESSIONAL'
  ): Promise<{ ok: boolean; message?: string }> => {
    if (isLive && firebaseUser) {
      const actorName = byRole === 'USER' ? currentUserProfile?.displayName || 'Customer' : currentProProfile?.displayName || 'Professional';
      try {
        await proposeAgreementTx(requestId, firebaseUser.uid, actorName, byRole, terms);
        return { ok: true, message: 'Agreement updated to a new version. Both parties must reconfirm before confirmation.' };
      } catch (err) {
        const msg = extractErrorMessage(err);
        reportDbError(err);
        return { ok: false, message: msg || 'Could not update agreement terms.' };
      }
    }
    const existingReq = sandboxRequests.find((r) => r.id === requestId);
    if (existingReq?.status === 'CONFIRMED') {
      return { ok: false, message: 'Propose an alternate slot or cancel before changing terms on a confirmed booking.' };
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        const nextVer = r.agreementVersion + 1;
        const newAgreement: AgreementVersion = {
          version: nextVer,
          proposedBy: byRole === 'USER' ? r.userId : r.assignedProId || activeSandboxProUid,
          proposedByRole: byRole,
          ...terms,
          userConfirmed: byRole === 'USER',
          proConfirmed: byRole === 'SERVICE_PROFESSIONAL',
          createdAt: now,
          updatedAt: now,
        };
        const scheduledStatus = r.scheduledSlot?.status;
        const hadConfirmedSlot = scheduledStatus === 'CONFIRMED';
        const nextStatus: BookingStatus =
          scheduledStatus === 'MUTUAL_ACCEPTED' || hadConfirmedSlot
            ? 'AGREEMENT_CONFIRMATION'
            : scheduledStatus === 'PENDING'
              ? 'SLOT_NEGOTIATION'
              : 'MUTUAL_AGREEMENT_PENDING';
        return {
          ...r,
          agreementVersion: nextVer,
          userAgreedVersion: byRole === 'USER' ? nextVer : 0,
          proAgreedVersion: byRole === 'SERVICE_PROFESSIONAL' ? nextVer : 0,
          visitCharge: terms.visitCharge,
          initialEstimate: terms.initialEstimate,
          status: nextStatus,
          scheduledSlot: hadConfirmedSlot && r.scheduledSlot
            ? { ...r.scheduledSlot, status: 'MUTUAL_ACCEPTED', confirmedAt: undefined }
            : r.scheduledSlot,
          slotProposals: hadConfirmedSlot
            ? (r.slotProposals || []).map((p) =>
                p.id === r.scheduledSlot?.proposalId ? { ...p, status: 'ACCEPTED' as const, updatedAt: now } : p
              )
            : r.slotProposals,
          agreements: [newAgreement, ...r.agreements],
          timeline: [
            ...r.timeline,
            {
              at: now,
              actor: byRole === 'USER' ? r.userName : r.assignedProName || 'Professional',
              label: `Updated terms to agreement v${nextVer} — both confirmations required${hadConfirmedSlot ? ' (prior booking confirmation cleared)' : ''}`,
              status: nextStatus,
            },
          ],
          updatedAt: now,
        };
      })
    );
    return { ok: true, message: 'Agreement updated to a new version. Both parties must reconfirm before confirmation.' };
  };

  const confirmAgreementVersion = (requestId: string, version: number, byRole: 'USER' | 'SERVICE_PROFESSIONAL') => {
    if (isLive && firebaseUser) {
      const actorName = byRole === 'USER' ? currentUserProfile?.displayName || 'Customer' : currentProProfile?.displayName || 'Professional';
      confirmAgreementTx(requestId, version, actorName, byRole).catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId || version !== r.agreementVersion) return r;
        const userAgreed = byRole === 'USER' ? version : r.userAgreedVersion;
        const proAgreed = byRole === 'SERVICE_PROFESSIONAL' ? version : r.proAgreedVersion;
        const bothAgreed = userAgreed === version && proAgreed === version;
        const hasPendingSlot = Boolean(r.scheduledSlot && r.scheduledSlot.status !== 'MUTUAL_ACCEPTED' && r.scheduledSlot.status !== 'CONFIRMED');
        const nextStatus: BookingStatus = bothAgreed
          ? hasPendingSlot
            ? 'SLOT_NEGOTIATION'
            : r.scheduledSlot?.status === 'MUTUAL_ACCEPTED'
              ? 'AGREEMENT_CONFIRMATION'
              : 'CONFIRMED'
          : r.scheduledSlot?.status === 'MUTUAL_ACCEPTED'
            ? 'AGREEMENT_CONFIRMATION'
            : 'MUTUAL_AGREEMENT_PENDING';

        return {
          ...r,
          userAgreedVersion: userAgreed,
          proAgreedVersion: proAgreed,
          status: nextStatus,
          startOtp: nextStatus === 'CONFIRMED' ? r.startOtp || generateDemoOtp() : r.startOtp,
          agreements: r.agreements.map((a) =>
            a.version === version
              ? {
                  ...a,
                  userConfirmed: byRole === 'USER' ? true : a.userConfirmed,
                  proConfirmed: byRole === 'SERVICE_PROFESSIONAL' ? true : a.proConfirmed,
                  updatedAt: now,
                }
              : a
          ),
          timeline: [
            ...r.timeline,
            {
              at: now,
              actor: byRole === 'USER' ? r.userName : r.assignedProName || 'Professional',
              label:
                nextStatus === 'CONFIRMED'
                  ? `Mutual agreement v${version} confirmed — booking CONFIRMED & address access enabled`
                  : bothAgreed
                    ? `Mutual agreement v${version} confirmed by both parties — finalize appointment slot to confirm booking`
                    : `${byRole === 'USER' ? 'Customer' : 'Professional'} confirmed agreement v${version}`,
              status: nextStatus,
            },
          ],
          updatedAt: now,
        };
      })
    );
  };

  const savePrivateAddress = (
    requestId: string,
    addr: NonNullable<ServiceRequestRecord['privateAddress']>
  ) => {
    if (isLive && firebaseUser) {
      const previousAddr = subPrivateAddr[requestId];
      setSubPrivateAddr((prev) => ({ ...prev, [requestId]: addr }));
      savePrivateAddressFs(requestId, addr).catch((err) => {
        setSubPrivateAddr((prev) => {
          const next = { ...prev };
          if (previousAddr) next[requestId] = previousAddr;
          else delete next[requestId];
          return next;
        });
        reportDbError(err);
      });
      return;
    }
    setSandboxRequests((prev) => prev.map((r) => (r.id === requestId ? { ...r, privateAddress: addr, updatedAt: nowIso() } : r)));
  };

  const cancelRequest = (requestId: string, reason?: string) => {
    if (isLive && firebaseUser) {
      cancelScheduledBookingApi(requestId, { reason })
        .then((res) => {
          if (!res.ok) {
            setDbError(
              res.message || `Could not cancel booking (HTTP ${res.status}). Slot lock was not modified.`
            );
          }
        })
        .catch((err) => {
          setDbError(extractErrorMessage(err) || 'Cancellation service is unreachable. Please retry.');
        });
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        return {
          ...r,
          status: 'CANCELLED',
          userAgreedVersion: 0,
          proAgreedVersion: 0,
          privateAddress: undefined,
          scheduledSlot: r.scheduledSlot
            ? { ...r.scheduledSlot, status: 'PENDING', userConfirmedVersion: 0, proConfirmedVersion: 0 }
            : undefined,
          slotProposals: (r.slotProposals || []).map((p) =>
            p.status === 'PENDING' || p.status === 'ACCEPTED' || p.status === 'CONFIRMED'
              ? { ...p, status: 'EXPIRED' as const, updatedAt: now }
              : p
          ),
          invitations: r.invitations.map((i) => ({ ...i, status: i.status === 'PENDING' ? 'CANCELLED' : i.status })),
          timeline: [
            ...r.timeline,
            { at: now, actor: activeRole || 'USER', label: `Cancelled${reason ? `: ${reason}` : ''} (slot lock released, address access revoked)`, status: 'CANCELLED' },
          ],
          updatedAt: now,
        };
      })
    );
  };

  const markProviderArrived = (requestId: string) => {
    const req = requests.find((r) => r.id === requestId);
    if (!req || !canTransition(req.status, 'PROVIDER_ARRIVED')) return;
    if (isLive && firebaseUser) {
      transitionBookingTx(requestId, 'PROVIDER_ARRIVED', req.assignedProName || 'Professional', 'Arrival recorded (awaiting server-verified SMS OTP)').catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId || !canTransition(r.status, 'PROVIDER_ARRIVED')
          ? r
          : {
              ...r,
              status: 'PROVIDER_ARRIVED',
              startOtp: r.startOtp || generateDemoOtp(),
              timeline: [...r.timeline, { at: now, actor: r.assignedProName || 'Professional', label: 'Arrival recorded', status: 'PROVIDER_ARRIVED' }],
              updatedAt: now,
            }
      )
    );
  };

  const verifyStartOtp = (requestId: string, entered: string): boolean => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return false;
    // Live Firebase bookings must NEVER verify OTPs against client-side state or Firestore plaintext.
    // Fail closed until server-side TRAI DLT SMS OTP adapter is wired and called via /api/otp/verify.
    if (isLive && firebaseUser) {
      setDbError('Live SMS start-OTP verification is disabled until a verified SMS provider adapter is configured on the server.');
      return false;
    }
    if (req.startOtp !== entered.trim()) return false;
    if (isLive && firebaseUser) {
      transitionBookingTx(requestId, 'BEFORE_EVIDENCE_PENDING', 'OTP Check (Demo)', 'Start OTP verified — capture before-service evidence').catch(reportDbError);
      return true;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              status: 'BEFORE_EVIDENCE_PENDING',
              timeline: [...r.timeline, { at: now, actor: 'OTP Check (Demo)', label: 'Start OTP verified — capture before-service evidence', status: 'BEFORE_EVIDENCE_PENDING' }],
              updatedAt: now,
            }
      )
    );
    return true;
  };

  const addEvidenceRecord = (
    requestId: string,
    record: Omit<EvidenceRecord, 'id' | 'createdAt' | 'repairId' | 'uploaderId'>
  ) => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return;
    const now = nowIso();
    const ev: EvidenceRecord = {
      ...record,
      id: uid('ev'),
      repairId: req.repairId,
      uploaderId: isLive && firebaseUser ? firebaseUser.uid : activeRole === 'SERVICE_PROFESSIONAL' ? activeSandboxProUid : req.userId,
      createdAt: now,
    };
    let nextStatus: BookingStatus = req.status;
    if (record.stage === 'BEFORE' && (req.status === 'BEFORE_EVIDENCE_PENDING' || req.status === 'START_OTP_VERIFIED')) {
      nextStatus = 'INSPECTION';
    } else if (record.stage === 'AFTER' && (req.status === 'AFTER_EVIDENCE_PENDING' || req.status === 'IN_PROGRESS')) {
      nextStatus = 'COMPLETION_PENDING';
    }

    if (isLive && firebaseUser) {
      addEvidenceMetadataFs(requestId, ev)
        .then(() => {
          if (nextStatus !== req.status) {
            return transitionBookingTx(
              requestId,
              nextStatus,
              activeRole === 'SERVICE_PROFESSIONAL' ? req.assignedProName || 'Professional' : req.userName,
              `${record.stage === 'BEFORE' ? 'Before' : 'After'}-service evidence logged (${record.storageProvider})`
            );
          }
          return undefined;
        })
        .catch(reportDbError);
      return;
    }

    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              status: nextStatus,
              completionOtp: nextStatus === 'COMPLETION_PENDING' ? r.completionOtp || generateDemoOtp() : r.completionOtp,
              evidence: [...r.evidence, ev],
              timeline: [
                ...r.timeline,
                {
                  at: now,
                  actor: activeRole === 'SERVICE_PROFESSIONAL' ? r.assignedProName || 'Professional' : r.userName,
                  label: `${record.stage === 'BEFORE' ? 'Before' : 'After'}-service evidence logged (${record.storageProvider})`,
                  status: nextStatus,
                },
              ],
              updatedAt: now,
            }
      )
    );
  };

  const submitEstimate = (requestId: string, amount: number, description: string, kind: 'INITIAL' | 'ADDITIONAL') => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return;
    const now = nowIso();
    const newItem: EstimateItem = { id: uid('est'), description, amount, kind, status: 'PENDING', createdAt: now };
    const updatedList =
      kind === 'INITIAL'
        ? [...req.additionalWork.map((i) => (i.kind === 'INITIAL' && i.status === 'PENDING' ? { ...i, status: 'SUPERSEDED' as const } : i)), newItem]
        : [...req.additionalWork, newItem];

    if (isLive && firebaseUser) {
      transitionBookingTx(
        requestId,
        'ESTIMATE_PENDING',
        req.assignedProName || 'Professional',
        `Submitted ${kind === 'INITIAL' ? 'initial' : 'additional work'} estimate (₹${amount})`,
        {
          initialEstimate: kind === 'INITIAL' ? amount : req.initialEstimate,
          additionalWork: updatedList,
        }
      ).catch(reportDbError);
      return;
    }

    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              initialEstimate: kind === 'INITIAL' ? amount : r.initialEstimate,
              additionalWork: updatedList,
              status: 'ESTIMATE_PENDING',
              timeline: [
                ...r.timeline,
                { at: now, actor: r.assignedProName || 'Professional', label: `Submitted ${kind === 'INITIAL' ? 'initial' : 'additional work'} estimate (₹${amount})`, status: 'ESTIMATE_PENDING' },
              ],
              updatedAt: now,
            }
      )
    );
  };

  const respondToEstimate = (requestId: string, itemId: string, decision: 'APPROVED' | 'REJECTED') => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return;
    const updatedItems = req.additionalWork.map((i) => (i.id === itemId && i.status === 'PENDING' ? { ...i, status: decision } : i));
    const approvedTotal = updatedItems.filter((i) => i.status === 'APPROVED').reduce((sum, i) => sum + i.amount, 0);
    const nextStatus: BookingStatus = decision === 'APPROVED' ? 'ESTIMATE_APPROVED' : 'INSPECTION';

    if (isLive && firebaseUser) {
      transitionBookingTx(
        requestId,
        nextStatus,
        req.userName,
        `Customer ${decision.toLowerCase()} estimate item (approved total ₹${approvedTotal})`,
        { additionalWork: updatedItems, approvedEstimate: approvedTotal }
      ).catch(reportDbError);
      return;
    }

    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              additionalWork: updatedItems,
              approvedEstimate: approvedTotal,
              status: nextStatus,
              timeline: [
                ...r.timeline,
                { at: now, actor: r.userName, label: `Customer ${decision.toLowerCase()} estimate item (approved total ₹${approvedTotal})`, status: nextStatus },
              ],
              updatedAt: now,
            }
      )
    );
  };

  const startWorkInProgress = (requestId: string) => {
    const req = requests.find((r) => r.id === requestId);
    if (!req || !canTransition(req.status, 'IN_PROGRESS')) return;
    if (isLive && firebaseUser) {
      transitionBookingTx(requestId, 'IN_PROGRESS', req.assignedProName || 'Professional', 'Repair work started').catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id === requestId && canTransition(r.status, 'IN_PROGRESS')
          ? { ...r, status: 'IN_PROGRESS', timeline: [...r.timeline, { at: now, actor: r.assignedProName || 'Professional', label: 'Repair work started', status: 'IN_PROGRESS' }], updatedAt: now }
          : r
      )
    );
  };

  const advanceToCompletionOtp = (requestId: string) => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return;
    if (isLive && firebaseUser) {
      transitionBookingTx(requestId, 'COMPLETION_PENDING', req.assignedProName || 'Professional', 'Ready for server-verified completion OTP acknowledgement').catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              status: 'COMPLETION_PENDING',
              completionOtp: r.completionOtp || generateDemoOtp(),
              timeline: [...r.timeline, { at: now, actor: r.assignedProName || 'Professional', label: 'Ready for completion OTP acknowledgement', status: 'COMPLETION_PENDING' }],
              updatedAt: now,
            }
      )
    );
  };

  const verifyCompletionAndReport = (requestId: string, enteredOtp: string, finalPrice: number, warrantyNote?: string): boolean => {
    const req = requests.find((r) => r.id === requestId);
    if (!req) return false;
    // Live Firebase bookings must NEVER verify completion OTPs against client-side state.
    if (isLive && firebaseUser) {
      setDbError('Live SMS completion-OTP verification is disabled until a verified SMS provider adapter is configured on the server.');
      return false;
    }
    if (req.completionOtp !== enteredOtp.trim()) return false;
    if (isLive && firebaseUser) {
      transitionBookingTx(
        requestId,
        'COMPLETED_PROVIDER_REPORTED',
        req.assignedProName || 'Professional',
        `Reported complete (₹${finalPrice}) — awaiting customer outcome confirmation`,
        { finalReportedPrice: finalPrice, warrantyNote: warrantyNote || '' }
      ).catch(reportDbError);
      return true;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id !== requestId
          ? r
          : {
              ...r,
              status: 'COMPLETED_PROVIDER_REPORTED',
              finalReportedPrice: finalPrice,
              warrantyNote,
              timeline: [
                ...r.timeline,
                { at: now, actor: r.assignedProName || 'Professional', label: `Reported complete (₹${finalPrice}) — awaiting customer outcome confirmation`, status: 'COMPLETED_PROVIDER_REPORTED' },
              ],
              updatedAt: now,
            }
      )
    );
    return true;
  };

  const confirmCustomerResolution = (
    requestId: string,
    resolution: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED',
    paidAmount: number,
    feedback?: { rating: number; comment: string }
  ): RepairCardRecord | null => {
    const target = requests.find((r) => r.id === requestId);
    if (!target) return null;
    const now = nowIso();
    const pro = professionals.find((p) => p.uid === target.assignedProId);
    const beforeEv = target.evidence.find((e) => e.stage === 'BEFORE');
    const afterEv = target.evidence.find((e) => e.stage === 'AFTER');
    const additionalTotal = target.additionalWork
      .filter((i) => i.kind === 'ADDITIONAL' && i.status === 'APPROVED')
      .reduce((s, i) => s + i.amount, 0);
    const finalReported = target.finalReportedPrice ?? target.visitCharge + target.approvedEstimate;
    const hasPriceDiscrepancy = Math.abs(finalReported - paidAmount) > 0 || paidAmount > target.visitCharge + target.approvedEstimate;

    const statusMap: Record<typeof resolution, BookingStatus> = {
      RESOLVED: 'USER_CONFIRMED_RESOLVED',
      PARTIALLY_RESOLVED: 'PARTIALLY_RESOLVED',
      NOT_RESOLVED: 'DISPUTED',
      CONCERN_RAISED: 'DISPUTED',
    };
    const nextStatus = statusMap[resolution];

    const updatedTimeline = [
      ...target.timeline,
      {
        at: now,
        actor: target.userName,
        label: `Customer outcome: ${resolution.replace(/_/g, ' ')} (paid ₹${paidAmount}${hasPriceDiscrepancy ? ' — discrepancy flagged' : ''})`,
        status: nextStatus,
      },
    ];

    const card: RepairCardRecord = {
      id: target.repairId,
      requestId: target.id,
      userId: target.userId,
      proId: target.assignedProId || 'unknown',
      proName: target.assignedProName || 'Assigned Professional',
      proVerificationSnapshot: pro?.verificationSnapshotLabel || 'Snapshot unavailable',
      categoryId: target.categoryId,
      subcategory: target.subcategory,
      problemText: target.problemText,
      aiRecommendedCategory: target.aiRecommendedCategory,
      visitCharge: target.visitCharge,
      initialEstimate: target.initialEstimate,
      approvedEstimate: target.approvedEstimate,
      additionalWorkTotal: additionalTotal,
      finalReportedPrice: finalReported,
      customerConfirmedPaid: paidAmount,
      hasPriceDiscrepancy,
      beforeEvidenceSummary: beforeEv
        ? beforeEv.skippedReason
          ? `Exception: ${beforeEv.skippedReason}`
          : `${beforeEv.fileName || 'Video'} (${beforeEv.durationSec || 0}s, ${beforeEv.storageProvider === 'CLOUDINARY' ? 'Cloudinary uploaded' : beforeEv.storageProvider === 'EXCEPTION_LOGGED' ? 'Exception logged' : 'local preview only — NOT cloud uploaded'})`
        : 'Not recorded',
      afterEvidenceSummary: afterEv
        ? afterEv.skippedReason
          ? `Exception: ${afterEv.skippedReason}`
          : `${afterEv.fileName || 'Video'} (${afterEv.durationSec || 0}s, ${afterEv.storageProvider === 'CLOUDINARY' ? 'Cloudinary uploaded' : afterEv.storageProvider === 'EXCEPTION_LOGGED' ? 'Exception logged' : 'local preview only — NOT cloud uploaded'})`
        : 'Not recorded',
      completionStatus: target.completionCodeVerifiedAt
        ? 'Provider reported complete · Completion code verified'
        : 'Provider reported complete · Completion confirmation logged',
      resolutionStatus: resolution,
      startVerificationStatus: target.startCodeVerifiedAt ? 'VERIFIED' : 'NOT_APPLICABLE',
      startVerifiedAt: target.startCodeVerifiedAt,
      completionVerificationStatus: target.completionCodeVerifiedAt ? 'VERIFIED' : 'NOT_APPLICABLE',
      completionVerifiedAt: target.completionCodeVerifiedAt,
      proReportedCompletionAt: target.proReportedCompletionAt,
      warrantyNote: target.warrantyNote,
      feedback,
      timeline: updatedTimeline,
      isDemo: !isLive,
      createdAt: target.createdAt,
      updatedAt: now,
    };

    if (isLive && firebaseUser) {
      saveRepairCardFs(card)
        .then(() =>
          transitionBookingTx(
            requestId,
            nextStatus,
            target.userName,
            `Customer outcome: ${resolution.replace(/_/g, ' ')} (paid ₹${paidAmount}${hasPriceDiscrepancy ? ' — discrepancy flagged' : ''})`,
            {
              resolution,
              customerConfirmedPaid: paidAmount,
              feedback: feedback ? { ...feedback, submittedAt: now } : null,
            }
          )
        )
        .then(() => {
          appendAudit(firebaseUser.uid, 'USER', 'REPAIR_CARD_GENERATED', 'REPAIR_CARD', card.id, `Repair Card ${card.id} persisted to Firestore with outcome ${resolution}.`);
        })
        .catch(reportDbError);
      return card;
    }

    setSandboxRepairCards((prev) => [card, ...prev.filter((c) => c.id !== card.id)]);
    setSandboxRequests((prev) =>
      prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: nextStatus,
              resolution,
              customerConfirmedPaid: paidAmount,
              feedback: feedback ? { ...feedback, submittedAt: now } : r.feedback,
              timeline: updatedTimeline,
              updatedAt: now,
            }
          : r
      )
    );
    appendAudit(target.userId, 'USER', 'REPAIR_CARD_GENERATED', 'REPAIR_CARD', card.id, `Repair Card ${card.id} recorded with customer outcome ${resolution}.`);
    return card;
  };

  const raiseComplaint = (payload: {
    requestId: string;
    repairId: string;
    againstProId: string;
    againstProName: string;
    reason: string;
    details: string;
  }): ComplaintRecord => {
    const now = nowIso();
    const targetReq = requests.find((r) => r.id === payload.requestId);
    const complaintActorRole = activeRole ?? 'USER';
    const cmp: ComplaintRecord = {
      id: `CMP-${Math.floor(1000 + Math.random() * 9000)}`,
      ...payload,
      raisedBy: isLive && firebaseUser ? firebaseUser.uid : currentUserProfile?.uid || 'demo_user_anita',
      raisedByName: currentUserProfile?.displayName || currentProProfile?.displayName || 'Participant',
      raisedByRole: complaintActorRole,
      customerUid: targetReq?.userId,
      assignedProId: targetReq?.assignedProId || undefined,
      status: 'OPEN',
      createdAt: now,
      updatedAt: now,
    };

    if (isLive && firebaseUser) {
      createComplaintFs(cmp)
        .then(() => linkComplaintToRepairCardFs(payload.repairId, cmp.id).catch(() => {}))
        .then(() => {
          appendAudit(firebaseUser.uid, complaintActorRole, 'COMPLAINT_OPENED', 'COMPLAINT', cmp.id, `Complaint ${cmp.id} raised on ${payload.repairId}.`);
        })
        .catch(reportDbError);
      return cmp;
    }

    setSandboxComplaints((prev) => [cmp, ...prev]);
    setSandboxRepairCards((prev) => prev.map((c) => (c.id === payload.repairId ? { ...c, complaintRef: cmp.id } : c)));
    appendAudit(cmp.raisedBy, 'USER', 'COMPLAINT_OPENED', 'COMPLAINT', cmp.id, `Complaint ${cmp.id} raised on ${payload.repairId}.`);
    return cmp;
  };

  const respondToComplaint = (complaintId: string, responseText: string) => {
    if (isLive && firebaseUser) {
      respondToComplaintFs(complaintId, responseText).catch(reportDbError);
      return;
    }
    setSandboxComplaints((prev) =>
      prev.map((c) => (c.id === complaintId ? { ...c, proResponse: responseText, status: 'PRO_RESPONDED', updatedAt: nowIso() } : c))
    );
  };

  const markNotificationRead = (id: string) => {
    if (isLive && firebaseUser) {
      markNotificationReadFs(id).catch(reportDbError);
      return;
    }
    setSandboxNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const resetSandboxData = () => {
    setSandboxPros(SAMPLE_PROFESSIONALS);
    setSandboxRequests(INITIAL_SAMPLE_REQUESTS);
    setSandboxRepairCards(INITIAL_SAMPLE_REPAIR_CARDS);
    setSandboxComplaints(INITIAL_SAMPLE_COMPLAINTS);
    setSandboxNotifications(createInitialSandboxNotifications());
    setSandboxAuditLogs(INITIAL_AUDIT_LOGS);
    setDemoConsents([]);
    setDemoFeedbackList([]);
    try {
      localStorage.removeItem(SANDBOX_KEY);
      localStorage.removeItem(DEMO_CONSENTS_KEY);
      localStorage.removeItem(DEMO_FEEDBACK_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <DurustoContext.Provider
      value={{
        lang,
        setLang,
        hasSelectedLanguage,
        confirmInitialLanguage,
        languagePickerOpen,
        openLanguagePicker,
        closeLanguagePicker,
        langPackState,
        langPackError,
        retryLangPackLoad,
        isDark,
        toggleDark,
        integrations,
        authReady,
        firebaseUser,
        activeRole,
        isSandboxMode,
        isAuthorizedAdmin,
        adminSessionMeta,
        dbLoading,
        dbError,
        clearDbError,
        setActiveRequestId,
        currentUserProfile,
        currentProProfile,
        roleMismatchNotice,
        clearRoleMismatchNotice,
        needsOnboarding,
        saveCustomerOnboarding,
        saveProfessionalApplication,
        signInWithGoogle,
        verifyDeveloperIdentity,
        signInWithEmailPassword,
        signUpCustomerWithEmailPassword,
        signUpProWithEmailPassword,
        sendPasswordReset,
        resendVerificationEmail,
        registerUserAccount,
        registerProAccount,
        enterSandboxRole,
        signOut,
        professionals,
        requests,
        repairCards,
        complaints,
        notifications,
        auditLogs,
        consentRecords: scopedConsentRecords,
        consentLoading,
        consentError,
        consentDiagnostic,
        retryConsentSync,
        aiConsentStatus,
        termsStatus,
        grantOrWithdrawConsent,
        acceptCurrentTerms,
        activePolicyDoc,
        openPolicyViewer,
        closePolicyViewer,
        firstVisitPrefs,
        showFirstVisitBanner,
        privacyPrefsModalOpen,
        openPrivacyPreferences,
        closePrivacyPreferences,
        saveFirstVisitPreferences,
        guestView,
        setGuestView,
        navigatePortalTab,
        globalNavOpen,
        openGlobalNav,
        closeGlobalNav,
        helpCenterOpen,
        openHelpCenter,
        closeHelpCenter,
        feedbackModalOpen,
        openFeedbackModal,
        closeFeedbackModal,
        contactUsOpen,
        openContactUs,
        closeContactUs,
        diagnosticsCoverageOpen,
        openDiagnosticsCoverage,
        closeDiagnosticsCoverage,
        openOfficialSupport,
        productFeedbackList,
        submitProductFeedback,
        updateUserProfile,
        toggleSavedProfessional,
        addSavedAddress,
        removeSavedAddress,
        setDefaultSavedAddress,
        updateProProfile,
        submitProVerificationDoc,
        adminUpdateProVerification,
        adminUpdateComplaint,
        providerAvailabilityMap,
        updateProviderAvailability,
        createAndDispatchRequest,
        acceptInvitation,
        rejectInvitation,
        sendChatMessage,
        proposeSlot,
        respondSlotProposal,
        confirmScheduledBooking,
        proposeAgreement,
        confirmAgreementVersion,
        savePrivateAddress,
        cancelRequest,
        markProviderArrived,
        verifyStartOtp,
        addEvidenceRecord,
        submitEstimate,
        respondToEstimate,
        startWorkInProgress,
        advanceToCompletionOtp,
        verifyCompletionAndReport,
        confirmCustomerResolution,
        raiseComplaint,
        respondToComplaint,
        markNotificationRead,
        resetSandboxData,
      }}
    >
      {children}
    </DurustoContext.Provider>
  );
};

export function useDurusto(): DurustoContextValue {
  const ctx = useContext(DurustoContext);
  if (!ctx) throw new Error('useDurusto must be used inside DurustoProvider');
  return ctx;
}
