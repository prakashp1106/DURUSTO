import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut, type User as FirebaseUser } from 'firebase/auth';
import { auth, googleProvider, testFirestoreConnection } from '../lib/firebase';
import { canRevealExactAddress, canTransition } from '../lib/bookingStateMachine';
import {
  acceptInvitationTx,
  addEvidenceMetadataFs,
  adminUpdateComplaintFs,
  adminUpdateProVerificationFs,
  appendAuditLogFs,
  closeCompetingInvitationsFs,
  confirmAgreementTx,
  createAndDispatchRequestFs,
  createComplaintFs,
  ensureAndHydrateAccount,
  getPrivateAddressFs,
  linkComplaintToRepairCardFs,
  markNotificationReadFs,
  proposeAgreementTx,
  rejectInvitationFs,
  respondToComplaintFs,
  savePrivateAddressFs,
  saveRepairCardFs,
  sendChatMessageFs,
  submitProVerificationDocFs,
  subscribeAllRequestsAdmin,
  subscribeAuditLogsAdmin,
  subscribeComplaints,
  subscribeNotifications,
  subscribeProAssignedRequests,
  subscribeProfessionals,
  subscribeProInvitationGroup,
  subscribeProInvitedRequests,
  subscribeRepairCards,
  subscribeRequestSubcollections,
  subscribeUserRequests,
  transitionBookingTx,
  updateProProfileFs,
  updateUserProfileFs,
} from '../lib/firestoreService';
import {
  generateDemoOtp,
  generateRepairId,
  INITIAL_AUDIT_LOGS,
  INITIAL_SAMPLE_COMPLAINTS,
  INITIAL_SAMPLE_REPAIR_CARDS,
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
  EstimateItem,
  EvidenceRecord,
  NotificationRecord,
  ProfessionalProfile,
  ProfessionalVerificationStatus,
  ProviderInvitation,
  RepairCardRecord,
  SavedAddress,
  ServiceRequestRecord,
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

interface DurustoContextValue {
  // Environment & theme
  lang: string;
  setLang: (code: string) => void;
  isDark: boolean;
  toggleDark: () => void;
  integrations: IntegrationStatus;

  // Auth & Role
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  activeRole: AccountRole | null;
  isSandboxMode: boolean;
  isAuthorizedAdmin: boolean;
  dbLoading: boolean;
  dbError: string | null;
  clearDbError: () => void;
  setActiveRequestId: (id: string | null) => void;
  currentUserProfile: UserProfile | null;
  currentProProfile: ProfessionalProfile | null;
  signInWithGoogle: (intendedRole: AccountRole) => Promise<void>;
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

  // Profile actions
  updateUserProfile: (patch: Partial<Pick<UserProfile, 'displayName' | 'mobile' | 'preferredLocality' | 'preferredLanguage'>>) => void;
  addSavedAddress: (addr: Omit<SavedAddress, 'id'>) => void;
  removeSavedAddress: (id: string) => void;
  setDefaultSavedAddress: (id: string) => void;
  updateProProfile: (patch: Partial<ProfessionalProfile>) => void;
  submitProVerificationDoc: (docInput: Omit<VerificationDocumentRecord, 'id' | 'status' | 'uploadedAt'>) => void;

  // Admin actions
  adminUpdateProVerification: (proId: string, status: ProfessionalVerificationStatus, isEligible: boolean, note?: string) => void;
  adminUpdateComplaint: (complaintId: string, status: ComplaintRecord['status'], adminNotes: string) => void;

  // Booking Engine actions
  createAndDispatchRequest: (payload: {
    categoryId: string;
    subcategory: string;
    problemText: string;
    aiSummary?: string;
    aiRecommendedCategory?: string;
    discoveryMediaName?: string;
    selectedProIds: string[];
  }) => Promise<ServiceRequestRecord | null>;
  acceptInvitation: (requestId: string, proId: string) => Promise<{ ok: boolean; reason?: string }>;
  rejectInvitation: (requestId: string, proId: string) => void;
  sendChatMessage: (requestId: string, body: string, senderRole: 'USER' | 'SERVICE_PROFESSIONAL') => void;
  proposeAgreement: (requestId: string, terms: AgreementTermsInput, byRole: 'USER' | 'SERVICE_PROFESSIONAL') => void;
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
      title: 'Welcome to DURUSTO Sandbox',
      body: 'Every sample profile and booking action here is labeled so you can explore the full trust workflow safely.',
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
      return localStorage.getItem('durusto_lang') || 'en';
    } catch {
      return 'en';
    }
  });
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
  const [dbLoading, setDbLoading] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  // Separate Sandbox state vs Live Firestore state so mock and real records NEVER mix.
  const [sandboxUser, setSandboxUser] = useState<UserProfile | null>(null);
  const [sandboxPros, setSandboxPros] = useState<ProfessionalProfile[]>(SAMPLE_PROFESSIONALS);
  const [activeSandboxProUid, setActiveSandboxProUid] = useState<string>('demo_pro_ramesh');
  const [sandboxRequests, setSandboxRequests] = useState<ServiceRequestRecord[]>([]);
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

  // Active request subcollection caches (live only)
  const [subMessages, setSubMessages] = useState<Record<string, ChatMessage[]>>({});
  const [subAgreements, setSubAgreements] = useState<Record<string, AgreementVersion[]>>({});
  const [subInvitations, setSubInvitations] = useState<Record<string, ProviderInvitation[]>>({});
  const [subEvidence, setSubEvidence] = useState<Record<string, EvidenceRecord[]>>({});
  const [subPrivateAddr, setSubPrivateAddr] = useState<Record<string, ServiceRequestRecord['privateAddress']>>({});

  // Avoid duplicate competing-invitation cleanup calls
  const syncedClosedReqIds = useRef<Set<string>>(new Set());
  // Guard to prevent onAuthStateChanged from overwriting explicit signInWithGoogle role hydration
  const signingInRef = useRef(false);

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

  // Apply language
  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('durusto_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  // Hydrate sandbox data strictly for sandbox mode
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SANDBOX_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.professionals) && parsed.professionals.length) setSandboxPros(parsed.professionals);
        if (Array.isArray(parsed.requests)) setSandboxRequests(parsed.requests);
        if (Array.isArray(parsed.repairCards)) setSandboxRepairCards(parsed.repairCards);
        if (Array.isArray(parsed.complaints)) setSandboxComplaints(parsed.complaints);
        if (Array.isArray(parsed.auditLogs)) setSandboxAuditLogs(parsed.auditLogs);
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
      setFirebaseUser(user);
      if (user && !signingInRef.current) {
        setDbLoading(true);
        try {
          const session = await ensureAndHydrateAccount(user, null, lang);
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
          reportDbError(err);
        } finally {
          setDbLoading(false);
        }
      } else if (!user) {
        setLiveUser(null);
        setLiveOwnPro(null);
        setIsAuthorizedAdmin(false);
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
      }
      setAuthReady(true);
    });
    return unsub;
  }, [lang, reportDbError]);

  // Scoped Firestore real-time listeners when authenticated in live mode
  useEffect(() => {
    if (!isLive || !firebaseUser || !activeRole) return;
    setDbLoading(true);
    const unsubs: Array<() => void> = [];

    unsubs.push(subscribeProfessionals((pros) => {
      setLivePros(pros);
      const mine = pros.find((p) => p.uid === firebaseUser.uid);
      if (mine) {
        setLiveOwnPro((prev) => (prev ? { ...prev, ...mine, documents: prev.documents, residentialAddress: prev.residentialAddress, legalName: prev.legalName, email: prev.email, mobile: prev.mobile } : mine));
      }
    }));

    if (activeRole === 'ADMIN' && isAuthorizedAdmin) {
      unsubs.push(subscribeAllRequestsAdmin((list) => {
        setLiveAdminReqs(list);
        setDbLoading(false);
      }));
      unsubs.push(subscribeAuditLogsAdmin((logs) => setLiveAuditLogs(logs)));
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

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [isLive, firebaseUser, activeRole, isAuthorizedAdmin]);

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
    if (!req) return;

    const isOwner = req.userId === firebaseUser.uid;
    const isAssigned = req.assignedProId === firebaseUser.uid;
    const canViewPrivateThread = isOwner || isAssigned || (activeRole === 'ADMIN' && isAuthorizedAdmin);
    const canListInvitations = isOwner || (activeRole === 'ADMIN' && isAuthorizedAdmin);

    const unsub = subscribeRequestSubcollections(
      activeRequestId,
      { canViewPrivateThread, canListInvitations },
      {
        onMessages: (msgs) => setSubMessages((prev) => ({ ...prev, [activeRequestId]: msgs })),
        onAgreements: (agrs) => setSubAgreements((prev) => ({ ...prev, [activeRequestId]: agrs })),
        onInvitations: (invs) => setSubInvitations((prev) => ({ ...prev, [activeRequestId]: invs })),
        onEvidence: (evs) => setSubEvidence((prev) => ({ ...prev, [activeRequestId]: evs })),
      }
    );

    const allowedAddress = canRevealExactAddress(req.status, isAssigned, isOwner) || (activeRole === 'ADMIN' && isAuthorizedAdmin);
    if (allowedAddress) {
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

    return unsub;
  }, [
    isLive,
    firebaseUser,
    activeRequestId,
    activeRole,
    isAuthorizedAdmin,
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

  const setLang = (code: string) => setLangState(code);
  const toggleDark = () => setIsDark((d) => !d);

  // ---- Auth Actions ----
  const signInWithGoogle = async (intendedRole: AccountRole) => {
    setDbError(null);
    signingInRef.current = true;
    setDbLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      const session = await ensureAndHydrateAccount(user, intendedRole, lang);

      setFirebaseUser(user);
      setIsAuthorizedAdmin(session.isAuthorizedAdmin);
      setLiveUser(session.userProfile);
      setLiveOwnPro(session.proProfile);
      setActiveRole(session.role);
      setIsSandboxMode(false);
      if (session.userProfile?.preferredLanguage) {
        setLangState(session.userProfile.preferredLanguage);
      }

      if (intendedRole === 'ADMIN' && !session.isAuthorizedAdmin) {
        setDbError('This Google account is not authorized for ADMIN access. Opened as standard User account.');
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
      reportDbError(err);
      throw err;
    } finally {
      signingInRef.current = false;
      setDbLoading(false);
    }
  };

  const enterSandboxRole = (role: AccountRole) => {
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
    const profile: UserProfile = {
      uid: useSandbox ? `demo_user_${Math.random().toString(36).slice(2, 7)}` : firebaseUser?.uid || uid('user'),
      role: 'USER',
      displayName: input.displayName,
      email: input.email,
      mobile: input.mobile,
      preferredLanguage: input.preferredLanguage,
      preferredLocality: input.preferredLocality || 'Indiranagar, Bengaluru',
      photoUrl: USER_AVATAR_IMAGE,
      verificationStatus: 'Email Verification Pending',
      savedAddresses: [],
      termsAcceptedAt: now,
      isDemo: useSandbox,
      createdAt: now,
      updatedAt: now,
    };
    setLangState(input.preferredLanguage);
    setSandboxUser(profile);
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
      photoUrl: '/src/assets/images/pro_avatar_plumber_1798021946113.jpg',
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
    if (firebaseUser) {
      await fbSignOut(auth);
    }
    setActiveRole(null);
    setIsSandboxMode(false);
    setActiveRequestId(null);
    setSubMessages({});
    setSubAgreements({});
    setSubInvitations({});
    setSubEvidence({});
    setSubPrivateAddr({});
  };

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
    if (isLive && firebaseUser && isAuthorizedAdmin) {
      adminUpdateProVerificationFs(proId, status, isEligible, note || '', firebaseUser.uid).catch(reportDbError);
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
    if (isLive && firebaseUser && isAuthorizedAdmin) {
      adminUpdateComplaintFs(complaintId, status, adminNotes, firebaseUser.uid).catch(reportDbError);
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

  // ---- Booking Engine ----
  const createAndDispatchRequest = async (payload: {
    categoryId: string;
    subcategory: string;
    problemText: string;
    aiSummary?: string;
    aiRecommendedCategory?: string;
    discoveryMediaName?: string;
    selectedProIds: string[];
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
      agreements: [],
      invitations,
      messages: [],
      evidence: [],
      timeline: [
        { at: now, actor: user.displayName, label: `Confirmed recommendation & sent to ${invitations.length} eligible professional(s)`, status: 'SENT_TO_PROVIDERS' },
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
      const res = await acceptInvitationTx(requestId, pro.uid, pro.displayName, pro.expectedArrivalMin, pro.visitCharge);
      if (!res.ok) setDbError(res.reason || 'Transaction rejected.');
      else appendAudit(pro.uid, 'SERVICE_PROFESSIONAL', 'PROVISIONAL_ACCEPTANCE', 'REQUEST', requestId, `${pro.displayName} won atomic provisional reservation.`);
      return res;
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
        return {
          ...r,
          assignedProId: pro.uid,
          assignedProName: pro.displayName,
          visitCharge: pro.visitCharge,
          status: 'MUTUAL_AGREEMENT_PENDING',
          agreementVersion: 1,
          proAgreedVersion: 1,
          userAgreedVersion: 0,
          agreements: [defaultTerms],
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
              body: `${pro.displayName} received a provisional reservation. Exact address stays hidden until both parties confirm the same agreement version.`,
              createdAt: now,
            },
          ],
          timeline: [
            ...r.timeline,
            { at: now, actor: pro.displayName, label: 'Provisionally accepted (competing invitations closed)', status: 'PROVISIONALLY_ACCEPTED' },
            { at: now, actor: pro.displayName, label: 'Proposed agreement v1', status: 'MUTUAL_AGREEMENT_PENDING' },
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

  const proposeAgreement = (requestId: string, terms: AgreementTermsInput, byRole: 'USER' | 'SERVICE_PROFESSIONAL') => {
    if (isLive && firebaseUser) {
      const actorName = byRole === 'USER' ? currentUserProfile?.displayName || 'Customer' : currentProProfile?.displayName || 'Professional';
      proposeAgreementTx(requestId, firebaseUser.uid, actorName, byRole, terms).catch(reportDbError);
      return;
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
        return {
          ...r,
          agreementVersion: nextVer,
          userAgreedVersion: byRole === 'USER' ? nextVer : 0,
          proAgreedVersion: byRole === 'SERVICE_PROFESSIONAL' ? nextVer : 0,
          visitCharge: terms.visitCharge,
          initialEstimate: terms.initialEstimate,
          status: 'MUTUAL_AGREEMENT_PENDING',
          agreements: [newAgreement, ...r.agreements],
          timeline: [
            ...r.timeline,
            {
              at: now,
              actor: byRole === 'USER' ? r.userName : r.assignedProName || 'Professional',
              label: `Updated terms to agreement v${nextVer} — both confirmations required`,
              status: 'MUTUAL_AGREEMENT_PENDING',
            },
          ],
          updatedAt: now,
        };
      })
    );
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
        const nextStatus: BookingStatus = bothAgreed ? 'CONFIRMED' : 'MUTUAL_AGREEMENT_PENDING';

        return {
          ...r,
          userAgreedVersion: userAgreed,
          proAgreedVersion: proAgreed,
          status: nextStatus,
          startOtp: bothAgreed ? r.startOtp || generateDemoOtp() : r.startOtp,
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
              label: bothAgreed
                ? `Mutual agreement v${version} confirmed — booking CONFIRMED & address access enabled`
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
      setSubPrivateAddr((prev) => ({ ...prev, [requestId]: addr }));
      savePrivateAddressFs(requestId, addr).catch(reportDbError);
      return;
    }
    setSandboxRequests((prev) => prev.map((r) => (r.id === requestId ? { ...r, privateAddress: addr, updatedAt: nowIso() } : r)));
  };

  const cancelRequest = (requestId: string, reason?: string) => {
    if (isLive && firebaseUser) {
      transitionBookingTx(
        requestId,
        'CANCELLED',
        activeRole || 'USER',
        `Cancelled${reason ? `: ${reason}` : ''} (address access revoked)`
      ).catch(reportDbError);
      return;
    }
    const now = nowIso();
    setSandboxRequests((prev) =>
      prev.map((r) => {
        if (r.id !== requestId) return r;
        return {
          ...r,
          status: 'CANCELLED',
          privateAddress: undefined,
          invitations: r.invitations.map((i) => ({ ...i, status: i.status === 'PENDING' ? 'CANCELLED' : i.status })),
          timeline: [
            ...r.timeline,
            { at: now, actor: activeRole || 'USER', label: `Cancelled${reason ? `: ${reason}` : ''} (address access revoked)`, status: 'CANCELLED' },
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
      addEvidenceMetadataFs(requestId, ev).catch(reportDbError);
      if (nextStatus !== req.status) {
        transitionBookingTx(
          requestId,
          nextStatus,
          activeRole === 'SERVICE_PROFESSIONAL' ? req.assignedProName || 'Professional' : req.userName,
          `${record.stage === 'BEFORE' ? 'Before' : 'After'}-service evidence logged (${record.storageProvider})`
        ).catch(reportDbError);
      }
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
          : `${beforeEv.fileName || 'Video'} (${beforeEv.durationSec || 0}s, ${beforeEv.storageProvider})`
        : 'Not recorded',
      afterEvidenceSummary: afterEv
        ? afterEv.skippedReason
          ? `Exception: ${afterEv.skippedReason}`
          : `${afterEv.fileName || 'Video'} (${afterEv.durationSec || 0}s, ${afterEv.storageProvider})`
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
      saveRepairCardFs(card).catch(reportDbError);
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
      ).catch(reportDbError);
      appendAudit(firebaseUser.uid, 'USER', 'REPAIR_CARD_GENERATED', 'REPAIR_CARD', card.id, `Repair Card ${card.id} persisted to Firestore with outcome ${resolution}.`);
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
    const cmp: ComplaintRecord = {
      id: `CMP-${Math.floor(1000 + Math.random() * 9000)}`,
      ...payload,
      raisedBy: isLive && firebaseUser ? firebaseUser.uid : currentUserProfile?.uid || 'demo_user_anita',
      raisedByName: currentUserProfile?.displayName || 'Customer',
      status: 'OPEN',
      createdAt: now,
      updatedAt: now,
    };

    if (isLive && firebaseUser) {
      createComplaintFs(cmp).catch(reportDbError);
      linkComplaintToRepairCardFs(payload.repairId, cmp.id).catch(() => {});
      appendAudit(firebaseUser.uid, 'USER', 'COMPLAINT_OPENED', 'COMPLAINT', cmp.id, `Complaint ${cmp.id} raised on ${payload.repairId}.`);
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
    setSandboxRequests([]);
    setSandboxRepairCards(INITIAL_SAMPLE_REPAIR_CARDS);
    setSandboxComplaints(INITIAL_SAMPLE_COMPLAINTS);
    setSandboxNotifications(createInitialSandboxNotifications());
    setSandboxAuditLogs(INITIAL_AUDIT_LOGS);
    try {
      localStorage.removeItem(SANDBOX_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <DurustoContext.Provider
      value={{
        lang,
        setLang,
        isDark,
        toggleDark,
        integrations,
        authReady,
        firebaseUser,
        activeRole,
        isSandboxMode,
        isAuthorizedAdmin,
        dbLoading,
        dbError,
        clearDbError,
        setActiveRequestId,
        currentUserProfile,
        currentProProfile,
        signInWithGoogle,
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
        updateUserProfile,
        addSavedAddress,
        removeSavedAddress,
        setDefaultSavedAddress,
        updateProProfile,
        submitProVerificationDoc,
        adminUpdateProVerification,
        adminUpdateComplaint,
        createAndDispatchRequest,
        acceptInvitation,
        rejectInvitation,
        sendChatMessage,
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
