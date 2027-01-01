import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { isAuthorizedAdminTokenClaims } from './adminAuth';
import { authorizedFetch } from './apiClient';
import { canTransition } from './bookingStateMachine';
import { buildDeterministicTermsRecordId } from './privacyEngine';
import {
  detectRoleMismatch,
  isClientProStatusTransitionAllowed,
  type RoleMismatchInfo,
} from './onboarding';
import {
  classifySchedulingResponseForIdempotency,
  SchedulingIdempotencyKeyManager,
} from './scheduling';
import type {
  AccountRole,
  AgreementVersion,
  AuditLogRecord,
  BlockedTimePeriod,
  BookingStatus,
  ChatMessage,
  ComplaintRecord,
  ConsentRecord,
  DataRetentionRunRecord,
  EvidenceRecord,
  IncidentRegisterRecord,
  NotificationRecord,
  PrivacyRequestRecord,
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
  TimelineEntry,
  UserProfile,
  VerificationDocumentRecord,
  WeekdayShort,
} from '../types';

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface HydratedAccountSession {
  role: AccountRole;
  userProfile: UserProfile | null;
  proProfile: ProfessionalProfile | null;
  isAuthorizedAdmin: boolean;
  roleMismatch: RoleMismatchInfo | null;
}

/**
 * Checks whether the signed-in Firebase user carries a server-issued
 * developer/admin custom claim (`admin: true` or `developer: true`).
 * Client-side check is strictly a UX gate; backend endpoints enforce exact UID
 * allowlisting + verified token + optional MFA, and firestore.rules enforces claims.
 * Never trusts client-writable `/admins/{uid}` documents or email addresses.
 */
export async function checkAdminAuthorization(
  fbUser: FirebaseUser,
  options?: { forceRefresh?: boolean }
): Promise<boolean> {
  try {
    const tokenResult = await fbUser.getIdTokenResult(Boolean(options?.forceRefresh));
    return isAuthorizedAdminTokenClaims(tokenResult?.claims);
  } catch {
    return false;
  }
}

/**
 * First-time creation or returning-user hydration for USER, SERVICE_PROFESSIONAL, and ADMIN.
 * Never treats Google authentication as identity or professional verification.
 */
export async function ensureAndHydrateAccount(
  fbUser: FirebaseUser,
  intendedRole: AccountRole | null,
  preferredLang: string,
  options?: { forceTokenRefresh?: boolean }
): Promise<HydratedAccountSession> {
  const userRef = doc(db, 'users', fbUser.uid);
  const privateRef = doc(db, 'users', fbUser.uid, 'private', 'info');
  const proRef = doc(db, 'professionals', fbUser.uid);
  const proPrivRef = doc(db, 'professionals', fbUser.uid, 'private', 'verification');

  const isAdmin = await checkAdminAuthorization(fbUser, { forceRefresh: options?.forceTokenRefresh });

  try {
    const userSnap = await getDoc(userRef);

    // Returning user
    if (userSnap.exists()) {
      const uData = userSnap.data();
      const storedRole = (uData.role as AccountRole) || 'USER';
      const effectiveRole: AccountRole =
        intendedRole === 'ADMIN' && isAdmin ? 'ADMIN' : storedRole === 'ADMIN' && !isAdmin ? 'USER' : storedRole;

      const privSnap = await getDoc(privateRef);
      const priv = privSnap.exists() ? privSnap.data() : {};

      const userProfile: UserProfile = {
        uid: fbUser.uid,
        role: effectiveRole,
        displayName: uData.displayName || fbUser.displayName || 'DURUSTO Member',
        email: priv.email || fbUser.email || '',
        mobile: priv.mobile || '',
        preferredLanguage: uData.preferredLanguage || preferredLang,
        preferredLocality: priv.preferredLocality || '',
        photoUrl: uData.photoUrl || fbUser.photoURL || '',
        verificationStatus: uData.verificationStatus || (fbUser.emailVerified ? 'Email Verified' : 'Email Verification Pending'),
        savedAddresses: Array.isArray(priv.savedAddresses) ? (priv.savedAddresses as SavedAddress[]) : [],
        savedProfessionalIds: Array.isArray(priv.savedProfessionalIds)
          ? (priv.savedProfessionalIds as string[]).filter((id) => typeof id === 'string').slice(0, 50)
          : [],
        termsAcceptedAt:
          typeof priv.termsAcceptedAt === 'string' && priv.termsAcceptedAt.trim().length > 0
            ? priv.termsAcceptedAt
            : undefined,
        isDemo: false,
        createdAt: toIso(uData.createdAt),
        updatedAt: toIso(uData.updatedAt),
      };

      let proProfile: ProfessionalProfile | null = null;
      if (effectiveRole === 'SERVICE_PROFESSIONAL') {
        const proSnap = await getDoc(proRef);
        if (proSnap.exists()) {
          const pData = proSnap.data();
          const ppSnap = await getDoc(proPrivRef);
          const pp = ppSnap.exists() ? ppSnap.data() : {};
          proProfile = mapProDoc(fbUser.uid, pData, pp);
        } else {
          // Recover incomplete professional onboarding without auto-verifying
          proProfile = await createInitialProfessionalDocs(fbUser, preferredLang);
        }
      }

      const roleMismatch = detectRoleMismatch(storedRole, intendedRole, isAdmin);
      return { role: effectiveRole, userProfile, proProfile, isAuthorizedAdmin: isAdmin, roleMismatch };
    }

    // No account document yet and no explicit role chosen (boot check only)
    if (!intendedRole) {
      return { role: isAdmin ? 'ADMIN' : 'USER', userProfile: null, proProfile: null, isAuthorizedAdmin: isAdmin, roleMismatch: null };
    }

    // Prevent unauthorized ADMIN self-assignment
    const finalRole: AccountRole =
      intendedRole === 'ADMIN' ? (isAdmin ? 'ADMIN' : 'USER') : intendedRole;

    const batch = writeBatch(db);
    const displayName = fbUser.displayName || fbUser.email?.split('@')[0] || 'DURUSTO Member';
    const userVerificationStatus =
      finalRole === 'SERVICE_PROFESSIONAL'
        ? 'Registration Incomplete'
        : fbUser.emailVerified
          ? 'Email Verified'
          : 'Email Verification Pending';

    batch.set(userRef, {
      uid: fbUser.uid,
      role: finalRole === 'ADMIN' ? 'USER' : finalRole, // /users role stays USER; ADMIN authority comes strictly from verified token claims
      displayName,
      preferredLanguage: preferredLang,
      photoUrl: fbUser.photoURL || '',
      verificationStatus: userVerificationStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(privateRef, {
      uid: fbUser.uid,
      email: fbUser.email || '',
      mobile: '',
      preferredLocality: '',
      savedAddresses: [],
      savedProfessionalIds: [],
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    let proProfile: ProfessionalProfile | null = null;
    if (finalRole === 'SERVICE_PROFESSIONAL') {
      proProfile = await createInitialProfessionalDocs(fbUser, preferredLang);
    }

    const now = new Date().toISOString();
    const userProfile: UserProfile = {
      uid: fbUser.uid,
      role: finalRole,
      displayName,
      email: fbUser.email || '',
      mobile: '',
      preferredLanguage: preferredLang,
      preferredLocality: '',
      photoUrl: fbUser.photoURL || '',
      verificationStatus: userVerificationStatus as UserProfile['verificationStatus'],
      savedAddresses: [],
      savedProfessionalIds: [],
      termsAcceptedAt: undefined,
      isDemo: false,
      createdAt: now,
      updatedAt: now,
    };

    const roleMismatch = intendedRole === 'ADMIN' && !isAdmin
      ? detectRoleMismatch(finalRole, intendedRole, isAdmin)
      : null;
    return { role: finalRole, userProfile, proProfile, isAuthorizedAdmin: isAdmin, roleMismatch };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
  }
}

async function createInitialProfessionalDocs(fbUser: FirebaseUser, _lang: string): Promise<ProfessionalProfile> {
  const proRef = doc(db, 'professionals', fbUser.uid);
  const proPrivRef = doc(db, 'professionals', fbUser.uid, 'private', 'verification');
  const displayName = fbUser.displayName || fbUser.email?.split('@')[0] || 'Service Professional';
  const batch = writeBatch(db);

  batch.set(proRef, {
    uid: fbUser.uid,
    displayName,
    photoUrl: fbUser.photoURL || '',
    primaryCategory: 'plumbing',
    secondaryCategories: [],
    subcategories: [],
    skills: [],
    specializations: [],
    yearsExperience: 0,
    description: '',
    serviceAreas: [],
    locality: 'Location not set',
    lat: 12.9716,
    lng: 77.6412,
    distanceKm: 0,
    visitCharge: 150,
    expectedArrivalMin: 40,
    availability: 'OFFLINE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '09:00 – 19:00',
    verificationStatus: 'Registration Incomplete',
    verificationSnapshotLabel: 'Registration Incomplete — Not eligible for requests yet',
    isEligible: false, // STRICT: Google Sign-In never grants eligibility
    completedJobs: 0,
    confirmedResolutions: 0,
    rating: 0,
    responseRate: 0,
    cancellationRate: 0,
    disputeCount: 0,
    isDemo: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(proPrivRef, {
    uid: fbUser.uid,
    legalName: displayName,
    email: fbUser.email || '',
    mobile: '',
    residentialAddress: '',
    policeCheckStatus: 'NOT_SUBMITTED',
    licenseRef: '',
    documents: [],
    reviewNotes: '',
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
  const now = new Date().toISOString();
  return {
    uid: fbUser.uid,
    displayName,
    legalName: displayName,
    email: fbUser.email || '',
    mobile: '',
    photoUrl: fbUser.photoURL || '',
    primaryCategory: 'plumbing',
    secondaryCategories: [],
    subcategories: [],
    skills: [],
    specializations: [],
    yearsExperience: 0,
    description: '',
    serviceAreas: [],
    locality: 'Location not set',
    lat: 12.9716,
    lng: 77.6412,
    distanceKm: 0,
    visitCharge: 150,
    expectedArrivalMin: 40,
    availability: 'OFFLINE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '09:00 – 19:00',
    verificationStatus: 'Registration Incomplete',
    verificationSnapshotLabel: 'Registration Incomplete — Not eligible for requests yet',
    isEligible: false,
    completedJobs: 0,
    confirmedResolutions: 0,
    rating: 0,
    responseRate: 0,
    cancellationRate: 0,
    disputeCount: 0,
    documents: [],
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };
}

function mapProDoc(uid: string, d: Record<string, unknown>, priv?: Record<string, unknown>): ProfessionalProfile {
  return {
    uid,
    displayName: String(d.displayName || 'Professional'),
    legalName: priv?.legalName ? String(priv.legalName) : undefined,
    email: priv?.email ? String(priv.email) : undefined,
    mobile: priv?.mobile ? String(priv.mobile) : undefined,
    photoUrl: String(d.photoUrl || ''),
    primaryCategory: String(d.primaryCategory || 'plumbing'),
    secondaryCategories: Array.isArray(d.secondaryCategories) ? (d.secondaryCategories as string[]) : [],
    subcategories: Array.isArray(d.subcategories) ? (d.subcategories as string[]) : [],
    skills: Array.isArray(d.skills) ? (d.skills as string[]) : [],
    specializations: Array.isArray(d.specializations) ? (d.specializations as string[]) : [],
    yearsExperience: Number(d.yearsExperience || 0),
    description: String(d.description || ''),
    serviceAreas: Array.isArray(d.serviceAreas) ? (d.serviceAreas as string[]) : [],
    locality: String(d.locality || 'Unspecified'),
    lat: Number(d.lat || 12.9716),
    lng: Number(d.lng || 77.6412),
    formattedAddress: d.formattedAddress ? String(d.formattedAddress) : undefined,
    city: d.city ? String(d.city) : undefined,
    state: d.state ? String(d.state) : undefined,
    postalCode: d.postalCode ? String(d.postalCode) : undefined,
    placeId: d.placeId ? String(d.placeId) : undefined,
    eLoc: d.eLoc ? String(d.eLoc) : undefined,
    serviceRadiusKm: d.serviceRadiusKm !== undefined ? Number(d.serviceRadiusKm) : undefined,
    locationUpdatedAt: d.locationUpdatedAt ? String(d.locationUpdatedAt) : undefined,
    distanceKm: Number(d.distanceKm || 1.5),
    visitCharge: Number(d.visitCharge || 150),
    expectedArrivalMin: Number(d.expectedArrivalMin || 35),
    availability: (d.availability as ProfessionalProfile['availability']) || 'OFFLINE',
    workingDays: Array.isArray(d.workingDays) ? (d.workingDays as string[]) : [],
    workingHours: String(d.workingHours || '09:00 – 19:00'),
    verificationStatus: (d.verificationStatus as ProfessionalVerificationStatus) || 'Registration Incomplete',
    verificationSnapshotLabel: String(d.verificationSnapshotLabel || d.verificationStatus || 'Pending review'),
    isEligible: Boolean(d.isEligible),
    completedJobs: Number(d.completedJobs || 0),
    confirmedResolutions: Number(d.confirmedResolutions || 0),
    rating: Number(d.rating || 0),
    responseRate: Number(d.responseRate || 0),
    cancellationRate: Number(d.cancellationRate || 0),
    disputeCount: Number(d.disputeCount || 0),
    residentialAddress: priv?.residentialAddress ? String(priv.residentialAddress) : undefined,
    policeCheckStatus: priv?.policeCheckStatus ? String(priv.policeCheckStatus) : undefined,
    licenseRef: priv?.licenseRef ? String(priv.licenseRef) : undefined,
    reviewNotes: priv?.reviewNotes ? String(priv.reviewNotes) : undefined,
    documents: Array.isArray(priv?.documents) ? (priv.documents as VerificationDocumentRecord[]) : undefined,
    isDemo: Boolean(d.isDemo),
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
  };
}

function mapRequestDoc(id: string, d: Record<string, unknown>): ServiceRequestRecord {
  return {
    id,
    repairId: String(d.repairId || id),
    userId: String(d.userId || ''),
    userName: String(d.userName || 'Customer'),
    assignedProId: d.assignedProId ? String(d.assignedProId) : null,
    assignedProName: d.assignedProName ? String(d.assignedProName) : null,
    categoryId: String(d.categoryId || 'plumbing'),
    subcategory: String(d.subcategory || ''),
    problemText: String(d.problemText || ''),
    discoveryMediaName: d.discoveryMediaName ? String(d.discoveryMediaName) : undefined,
    aiSummary: d.aiSummary ? String(d.aiSummary) : undefined,
    aiRecommendedCategory: d.aiRecommendedCategory ? String(d.aiRecommendedCategory) : undefined,
    status: (d.status as BookingStatus) || 'DRAFT',
    visitCharge: Number(d.visitCharge || 0),
    initialEstimate: Number(d.initialEstimate || 0),
    approvedEstimate: Number(d.approvedEstimate || 0),
    additionalWork: Array.isArray(d.additionalWork) ? (d.additionalWork as ServiceRequestRecord['additionalWork']) : [],
    finalReportedPrice: d.finalReportedPrice !== undefined ? Number(d.finalReportedPrice) : undefined,
    customerConfirmedPaid: d.customerConfirmedPaid !== undefined ? Number(d.customerConfirmedPaid) : undefined,
    agreementVersion: Number(d.agreementVersion || 0),
    userAgreedVersion: Number(d.userAgreedVersion || 0),
    proAgreedVersion: Number(d.proAgreedVersion || 0),
    requestedSlot: d.requestedSlot as TimeSlotWindow | undefined,
    scheduledSlot: d.scheduledSlot as ServiceRequestRecord['scheduledSlot'],
    slotProposalVersion: Number(d.slotProposalVersion || 0),
    slotProposals: [],
    agreements: [],
    invitations: [],
    messages: [],
    startOtp: d.startOtp ? String(d.startOtp) : undefined,
    completionOtp: d.completionOtp ? String(d.completionOtp) : undefined,
    startCodeVerifiedAt: d.startCodeVerifiedAt ? toIso(d.startCodeVerifiedAt) : undefined,
    startCodeVerifiedByProId: d.startCodeVerifiedByProId ? String(d.startCodeVerifiedByProId) : undefined,
    completionCodeVerifiedAt: d.completionCodeVerifiedAt ? toIso(d.completionCodeVerifiedAt) : undefined,
    completionCodeVerifiedByProId: d.completionCodeVerifiedByProId ? String(d.completionCodeVerifiedByProId) : undefined,
    proReportedCompletionAt: d.proReportedCompletionAt ? toIso(d.proReportedCompletionAt) : undefined,
    evidence: [],
    resolution: d.resolution as ServiceRequestRecord['resolution'],
    warrantyNote: d.warrantyNote ? String(d.warrantyNote) : undefined,
    feedback: d.feedback as ServiceRequestRecord['feedback'],
    complaintRef: d.complaintRef ? String(d.complaintRef) : undefined,
    timeline: Array.isArray(d.timeline) ? (d.timeline as TimelineEntry[]) : [],
    isDemo: Boolean(d.isDemo),
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
  };
}

// ---- Profile Updates ----
export async function updateUserProfileFs(
  uid: string,
  patch: Partial<Pick<UserProfile, 'displayName' | 'preferredLanguage' | 'photoUrl' | 'mobile' | 'preferredLocality' | 'savedAddresses' | 'savedProfessionalIds'>>,
  emailFallback: string
): Promise<void> {
  const pubFields: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.displayName !== undefined) pubFields.displayName = patch.displayName.slice(0, 120);
  if (patch.preferredLanguage !== undefined) pubFields.preferredLanguage = patch.preferredLanguage;
  if (patch.photoUrl !== undefined) pubFields.photoUrl = patch.photoUrl;

  try {
    if (Object.keys(pubFields).length > 1) {
      await updateDoc(doc(db, 'users', uid), pubFields);
    }
    const privFields: Record<string, unknown> = { uid, email: emailFallback, updatedAt: serverTimestamp() };
    if (patch.mobile !== undefined) privFields.mobile = patch.mobile;
    if (patch.preferredLocality !== undefined) privFields.preferredLocality = patch.preferredLocality;
    if (patch.savedAddresses !== undefined) privFields.savedAddresses = patch.savedAddresses.slice(0, 10);
    if (patch.savedProfessionalIds !== undefined) {
      privFields.savedProfessionalIds = Array.from(
        new Set(patch.savedProfessionalIds.filter((id) => typeof id === 'string' && id.trim().length > 0))
      ).slice(0, 50);
    }
    await setDoc(doc(db, 'users', uid, 'private', 'info'), privFields, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

/**
 * Persists a live Customer onboarding profile strictly within owner-allowed Firestore fields.
 * Never sets role, verificationStatus, or admin flags from the client.
 */
export async function saveCustomerOnboardingFs(
  uid: string,
  input: {
    displayName: string;
    preferredLanguage: string;
    mobile: string;
    preferredLocality: string;
    termsAcceptedAt?: string;
  },
  emailFallback: string
): Promise<void> {
  const pubFields: Record<string, unknown> = {
    displayName: input.displayName.trim().slice(0, 120),
    preferredLanguage: input.preferredLanguage,
    updatedAt: serverTimestamp(),
  };
  const privFields: Record<string, unknown> = {
    uid,
    email: emailFallback,
    mobile: input.mobile.trim().slice(0, 24),
    preferredLocality: input.preferredLocality.trim().slice(0, 160),
    updatedAt: serverTimestamp(),
  };
  if (input.termsAcceptedAt) {
    privFields.termsAcceptedAt = input.termsAcceptedAt;
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), pubFields);
    batch.set(doc(db, 'users', uid, 'private', 'info'), privFields, { merge: true });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

/**
 * Persists a live Service Professional onboarding draft or full submission.
 * Strictly obeys firestore.rules allowlists: NEVER sets `isEligible: true`,
 * `reviewNotes`, or `policeCheckStatus` from the client.
 */
export async function saveProfessionalApplicationFs(
  uid: string,
  input: {
    displayName: string;
    legalName: string;
    email: string;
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
    currentStatus: ProfessionalVerificationStatus;
    isCurrentlyEligible: boolean;
    mode: 'DRAFT' | 'SUBMIT';
  }
): Promise<ProfessionalVerificationStatus> {
  const targetStatus: ProfessionalVerificationStatus =
    input.mode === 'SUBMIT' ? 'Verification Pending' : input.currentStatus;
  const shouldAdvanceStatus =
    input.mode === 'SUBMIT' &&
    isClientProStatusTransitionAllowed(input.currentStatus, targetStatus, input.isCurrentlyEligible);
  const nextStatus = shouldAdvanceStatus ? targetStatus : input.currentStatus;

  const publicPatch: Record<string, unknown> = {
    displayName: (input.displayName.trim() || input.legalName.trim()).slice(0, 120),
    primaryCategory: input.primaryCategory.slice(0, 64),
    subcategories: input.subcategories.slice(0, 25),
    skills: input.skills.slice(0, 25),
    specializations: input.subcategories.slice(0, 2),
    yearsExperience: Math.max(0, Math.min(60, Math.round(input.yearsExperience || 0))),
    description: input.description.trim().slice(0, 1000),
    serviceAreas: [input.locality.trim().slice(0, 160)].filter(Boolean),
    locality: input.locality.trim().slice(0, 160),
    visitCharge: Math.max(0, Math.min(50000, Math.round(input.visitCharge || 0))),
    workingDays: input.workingDays.slice(0, 7),
    workingHours: input.workingHours.trim().slice(0, 80),
    updatedAt: serverTimestamp(),
  };
  if (typeof input.lat === 'number' && Number.isFinite(input.lat) && input.lat >= -90 && input.lat <= 90) {
    publicPatch.lat = input.lat;
  }
  if (typeof input.lng === 'number' && Number.isFinite(input.lng) && input.lng >= -180 && input.lng <= 180) {
    publicPatch.lng = input.lng;
  }
  if (input.formattedAddress) publicPatch.formattedAddress = input.formattedAddress.slice(0, 400);
  if (input.city) publicPatch.city = input.city.slice(0, 120);
  if (input.state) publicPatch.state = input.state.slice(0, 120);
  if (input.postalCode) publicPatch.postalCode = input.postalCode.slice(0, 12);
  if (input.placeId) publicPatch.placeId = input.placeId.slice(0, 64);
  if (input.eLoc) publicPatch.eLoc = input.eLoc.slice(0, 32);
  if (typeof input.serviceRadiusKm === 'number' && Number.isFinite(input.serviceRadiusKm)) {
    publicPatch.serviceRadiusKm = Math.max(1, Math.min(7, Math.round(input.serviceRadiusKm * 10) / 10));
  }
  if (input.lat !== undefined || input.formattedAddress) {
    publicPatch.locationUpdatedAt = new Date().toISOString();
  }
  if (shouldAdvanceStatus && nextStatus !== input.currentStatus) {
    publicPatch.verificationStatus = nextStatus;
  }

  const privatePatch: Record<string, unknown> = {
    legalName: input.legalName.trim().slice(0, 160),
    email: input.email.trim().slice(0, 200),
    mobile: input.mobile.trim().slice(0, 24),
    residentialAddress: input.residentialAddress.trim().slice(0, 400),
    licenseRef: (input.licenseRef || '').trim().slice(0, 120),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'professionals', uid), publicPatch);
    batch.update(doc(db, 'professionals', uid, 'private', 'verification'), privatePatch);
    await batch.commit();
    return nextStatus;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `professionals/${uid}`);
  }
}

export async function updateProProfileFs(uid: string, patch: Partial<ProfessionalProfile>): Promise<void> {
  const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const keys = [
    'displayName', 'photoUrl', 'primaryCategory', 'secondaryCategories', 'subcategories',
    'skills', 'specializations', 'yearsExperience', 'description', 'serviceAreas',
    'locality', 'lat', 'lng', 'formattedAddress', 'city', 'state', 'postalCode',
    'placeId', 'eLoc', 'serviceRadiusKm', 'locationUpdatedAt',
    'visitCharge', 'availability', 'workingDays', 'workingHours',
  ] as const;
  keys.forEach((k) => {
    if (patch[k] !== undefined) allowed[k] = patch[k];
  });
  try {
    await updateDoc(doc(db, 'professionals', uid), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `professionals/${uid}`);
  }
}

export async function submitProVerificationDocFs(
  uid: string,
  legalName: string,
  existingDocs: VerificationDocumentRecord[],
  newDoc: VerificationDocumentRecord,
  isCurrentlyEligible = false,
  currentStatus: ProfessionalVerificationStatus = 'Registration Incomplete'
): Promise<void> {
  const updatedDocs = [...existingDocs, newDoc].slice(0, 15);
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'professionals', uid, 'private', 'verification'),
      {
        uid,
        legalName: legalName.slice(0, 160),
        documents: updatedDocs,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    const canAdvanceStatus =
      !isCurrentlyEligible &&
      (currentStatus === 'Registration Incomplete' ||
        currentStatus === 'Documents Submitted' ||
        currentStatus === 'Reverification Required');
    if (canAdvanceStatus) {
      batch.update(doc(db, 'professionals', uid), {
        verificationStatus: 'Documents Submitted',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `professionals/${uid}/private/verification`);
  }
}

export interface PrivateVerificationSummary {
  uid: string;
  legalName: string;
  policeCheckStatus: string;
  licenseRef: string;
  reviewNotes: string;
  documents: VerificationDocumentRecord[];
  updatedAt?: string;
}

/**
 * Quota-friendly on-demand single read for an Admin or the owning professional.
 * Never call inside bulk onSnapshot listeners for public directory listings.
 */
export async function loadProVerificationPrivateFs(proId: string): Promise<PrivateVerificationSummary | null> {
  try {
    const snap = await getDoc(doc(db, 'professionals', proId, 'private', 'verification'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || proId),
      legalName: String(data.legalName || ''),
      policeCheckStatus: String(data.policeCheckStatus || 'NOT_SUBMITTED'),
      licenseRef: String(data.licenseRef || ''),
      reviewNotes: String(data.reviewNotes || ''),
      documents: Array.isArray(data.documents) ? (data.documents as VerificationDocumentRecord[]) : [],
      updatedAt: data.updatedAt ? toIso(data.updatedAt) : undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `professionals/${proId}/private/verification`);
    return null;
  }
}

// ---- Admin Governance ----
export async function adminUpdateProVerificationFs(
  proId: string,
  status: ProfessionalVerificationStatus,
  isEligible: boolean,
  note: string,
  actorUid: string
): Promise<void> {
  try {
    const proRef = doc(db, 'professionals', proId);
    const batch = writeBatch(db);
    batch.update(proRef, {
      verificationStatus: status,
      isEligible,
      verificationSnapshotLabel: `${status}${isEligible ? ' · Eligible for matching' : ' · Restricted from new requests'}`,
      updatedAt: serverTimestamp(),
    });
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: actorUid,
      actorRole: 'ADMIN',
      action: 'PRO_VERIFICATION_UPDATED',
      targetType: 'PROFESSIONAL',
      targetId: proId,
      summary: `Status set to ${status}, isEligible=${isEligible}. ${note || ''}`.slice(0, 500),
      createdAt: serverTimestamp(),
    });
    const notifId = `ntf_${Date.now()}`;
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientId: proId,
      recipientRole: 'SERVICE_PROFESSIONAL',
      title: `Verification status: ${status}`,
      body: (note || (isEligible ? 'Your profile is now eligible to receive service requests.' : 'New requests remain paused.')).slice(0, 500),
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `professionals/${proId}`);
  }
}

export async function adminUpdateComplaintFs(
  complaintId: string,
  status: ComplaintRecord['status'],
  adminNotes: string,
  actorUid: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'complaints', complaintId), {
      status,
      adminNotes: adminNotes.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: actorUid,
      actorRole: 'ADMIN',
      action: 'COMPLAINT_REVIEWED',
      targetType: 'COMPLAINT',
      targetId: complaintId,
      summary: `Complaint marked ${status}. ${adminNotes}`.slice(0, 500),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `complaints/${complaintId}`);
  }
}

// ---- Service Request Dispatch & Atomic First-Eligible Acceptance ----
// Firestore limits cross-document reads inside batch security-rule evaluation to 20 unique docs.
// Each invited pro reads professionals/{uid} and getAfter(invitations/{uid}) + getAfter(serviceRequests/{id}),
// so capping at 9 pros keeps total unique reads <= 19.
export const MAX_DISPATCH_PROS = 9;

export async function createAndDispatchRequestFs(params: {
  requestId: string;
  repairId: string;
  userId: string;
  userName: string;
  categoryId: string;
  subcategory: string;
  problemText: string;
  aiSummary?: string;
  aiRecommendedCategory?: string;
  discoveryMediaName?: string;
  requestedSlot?: TimeSlotWindow;
  invitedPros: Array<{ uid: string; displayName: string; visitCharge: number }>;
}): Promise<void> {
  if (params.invitedPros.length === 0) {
    throw new Error('Select at least one eligible professional before dispatching.');
  }
  if (params.invitedPros.length > MAX_DISPATCH_PROS) {
    throw new Error(`Maximum ${MAX_DISPATCH_PROS} professionals can be notified in a single request batch.`);
  }
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const reqRef = doc(db, 'serviceRequests', params.requestId);
  const invitedProIds = params.invitedPros.map((p) => p.uid);

  batch.set(reqRef, {
    id: params.requestId,
    repairId: params.repairId,
    userId: params.userId,
    userName: params.userName,
    assignedProId: null,
    assignedProName: null,
    categoryId: params.categoryId,
    subcategory: params.subcategory,
    problemText: params.problemText.slice(0, 2000),
    discoveryMediaName: params.discoveryMediaName || '',
    aiSummary: params.aiSummary || '',
    aiRecommendedCategory: params.aiRecommendedCategory || '',
    status: 'SENT_TO_PROVIDERS',
    visitCharge: params.invitedPros[0]?.visitCharge ?? 150,
    initialEstimate: 0,
    approvedEstimate: 0,
    additionalWork: [],
    agreementVersion: 0,
    userAgreedVersion: 0,
    proAgreedVersion: 0,
    ...(params.requestedSlot ? { requestedSlot: params.requestedSlot } : {}),
    slotProposalVersion: 0,
    invitedProIds,
    timeline: [
      {
        at: nowIso,
        actor: params.userName,
        label: `Confirmed recommendation & sent to ${params.invitedPros.length} eligible professional(s)`,
        status: 'SENT_TO_PROVIDERS',
      },
    ],
    isDemo: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  params.invitedPros.forEach((pro) => {
    const invRef = doc(db, 'serviceRequests', params.requestId, 'invitations', pro.uid);
    batch.set(invRef, {
      proId: pro.uid,
      proName: pro.displayName,
      requestId: params.requestId,
      userId: params.userId,
      visitCharge: pro.visitCharge,
      status: 'PENDING',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const ntfId = `ntf_dispatch_${params.requestId}_${pro.uid}`;
    batch.set(doc(db, 'notifications', ntfId), {
      id: ntfId,
      recipientId: pro.uid,
      recipientRole: 'SERVICE_PROFESSIONAL',
      title: 'New eligible service request',
      body: `${params.subcategory} — ${params.problemText.slice(0, 90)}`,
      refId: params.requestId,
      read: false,
      createdAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `serviceRequests/${params.requestId}`);
  }
}

export async function rejectInvitationFs(requestId: string, proId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'serviceRequests', requestId, 'invitations', proId), {
      status: 'REJECTED',
      respondedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `serviceRequests/${requestId}/invitations/${proId}`);
  }
}

// ---- Messaging ----
export async function sendChatMessageFs(
  requestId: string,
  senderId: string,
  senderName: string,
  senderRole: 'USER' | 'SERVICE_PROFESSIONAL',
  body: string
): Promise<void> {
  const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await setDoc(doc(db, 'serviceRequests', requestId, 'messages', msgId), {
      id: msgId,
      senderId,
      senderName,
      senderRole,
      body: body.slice(0, 1500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `serviceRequests/${requestId}/messages/${msgId}`);
  }
}

// ---- Persistent Versioned Mutual Agreements ----
export async function proposeAgreementTx(
  requestId: string,
  actorId: string,
  actorName: string,
  byRole: 'USER' | 'SERVICE_PROFESSIONAL',
  terms: Pick<
    AgreementVersion,
    | 'visitCharge'
    | 'inspectionTerms'
    | 'initialEstimate'
    | 'expectedArrival'
    | 'materialPartsTerms'
    | 'additionalRequirements'
    | 'additionalConditions'
    | 'notes'
  >
): Promise<void> {
  const reqRef = doc(db, 'serviceRequests', requestId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists()) throw new Error('REQUEST_NOT_FOUND');
      const d = snap.data();
      const nextVer = Number(d.agreementVersion || 0) + 1;
      const nowIso = new Date().toISOString();
      const prevTimeline = Array.isArray(d.timeline) ? d.timeline : [];

      const currentStatus = String(d.status || 'MUTUAL_AGREEMENT_PENDING') as BookingStatus;
      if (currentStatus === 'CONFIRMED') {
        throw new Error('CONFIRMED_BOOKING_TERMS_LOCKED');
      }
      const scheduledStatus = d.scheduledSlot?.status as string | undefined;
      const nextStatus: BookingStatus =
        scheduledStatus === 'MUTUAL_ACCEPTED'
          ? 'AGREEMENT_CONFIRMATION'
          : scheduledStatus === 'PENDING'
            ? 'SLOT_NEGOTIATION'
            : 'MUTUAL_AGREEMENT_PENDING';

      tx.set(doc(db, 'serviceRequests', requestId, 'agreements', `v${nextVer}`), {
        version: nextVer,
        proposedBy: actorId,
        proposedByRole: byRole,
        visitCharge: terms.visitCharge,
        inspectionTerms: terms.inspectionTerms.slice(0, 1000),
        initialEstimate: terms.initialEstimate,
        expectedArrival: terms.expectedArrival.slice(0, 200),
        materialPartsTerms: (terms.materialPartsTerms || '').slice(0, 500),
        additionalRequirements: (terms.additionalRequirements || '').slice(0, 500),
        additionalConditions: (terms.additionalConditions || '').slice(0, 500),
        notes: (terms.notes || '').slice(0, 500),
        userConfirmed: byRole === 'USER',
        proConfirmed: byRole === 'SERVICE_PROFESSIONAL',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(reqRef, {
        agreementVersion: nextVer,
        userAgreedVersion: byRole === 'USER' ? nextVer : 0,
        proAgreedVersion: byRole === 'SERVICE_PROFESSIONAL' ? nextVer : 0,
        visitCharge: terms.visitCharge,
        initialEstimate: terms.initialEstimate,
        status: nextStatus,
        timeline: [
          ...prevTimeline,
          { at: nowIso, actor: actorName, label: `Proposed agreement v${nextVer} — prior confirmations invalidated`, status: nextStatus },
        ],
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `serviceRequests/${requestId}/agreements`);
  }
}

export async function confirmAgreementTx(
  requestId: string,
  version: number,
  actorName: string,
  byRole: 'USER' | 'SERVICE_PROFESSIONAL'
): Promise<void> {
  const reqRef = doc(db, 'serviceRequests', requestId);
  const agrRef = doc(db, 'serviceRequests', requestId, 'agreements', `v${version}`);
  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, agrSnap] = await Promise.all([tx.get(reqRef), tx.get(agrRef)]);
      if (!reqSnap.exists() || !agrSnap.exists()) throw new Error('AGREEMENT_NOT_FOUND');
      const d = reqSnap.data();
      if (Number(d.agreementVersion) !== version) throw new Error('STALE_AGREEMENT_VERSION');

      const userAgreed = byRole === 'USER' ? version : Number(d.userAgreedVersion || 0);
      const proAgreed = byRole === 'SERVICE_PROFESSIONAL' ? version : Number(d.proAgreedVersion || 0);
      const bothAgreed = userAgreed === version && proAgreed === version;
      const scheduledStatus = d.scheduledSlot?.status as string | undefined;
      // SECURITY INVARIANT: Client transactions NEVER set status to CONFIRMED.
      // Final booking confirmation & slot lock creation happen strictly via POST /api/scheduling/requests/:id/confirm.
      const nextStatus: BookingStatus =
        scheduledStatus === 'MUTUAL_ACCEPTED'
          ? 'AGREEMENT_CONFIRMATION'
          : scheduledStatus === 'PENDING'
            ? 'SLOT_NEGOTIATION'
            : 'MUTUAL_AGREEMENT_PENDING';
      const nowIso = new Date().toISOString();
      const prevTimeline = Array.isArray(d.timeline) ? d.timeline : [];

      tx.update(agrRef, {
        ...(byRole === 'USER' ? { userConfirmed: true } : { proConfirmed: true }),
        updatedAt: serverTimestamp(),
      });

      const patch: Record<string, unknown> = {
        ...(byRole === 'USER' ? { userAgreedVersion: version } : { proAgreedVersion: version }),
        status: nextStatus,
        timeline: [
          ...prevTimeline,
          {
            at: nowIso,
            actor: actorName,
            label: bothAgreed
              ? `Mutual agreement v${version} confirmed by both parties — ready for server appointment confirmation`
              : `${byRole === 'USER' ? 'Customer' : 'Professional'} confirmed agreement v${version}`,
            status: nextStatus,
          },
        ],
        updatedAt: serverTimestamp(),
      };
      // Handover OTPs and CONFIRMED transitions are strictly server-authoritative and never written by clients.
      tx.update(reqRef, patch);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `serviceRequests/${requestId}/agreements/v${version}`);
  }
}

// ---- Gated Private Address ----
export async function savePrivateAddressFs(
  requestId: string,
  addr: {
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
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    fullAddress: addr.fullAddress.slice(0, 500),
    landmark: (addr.landmark || '').slice(0, 160),
    contactPhone: (addr.contactPhone || '').slice(0, 24),
    updatedAt: serverTimestamp(),
  };
  if (typeof addr.latitude === 'number' && Number.isFinite(addr.latitude) && addr.latitude >= -90 && addr.latitude <= 90) {
    payload.latitude = addr.latitude;
  }
  if (typeof addr.longitude === 'number' && Number.isFinite(addr.longitude) && addr.longitude >= -180 && addr.longitude <= 180) {
    payload.longitude = addr.longitude;
  }
  if (addr.locality) payload.locality = addr.locality.slice(0, 160);
  if (addr.city) payload.city = addr.city.slice(0, 120);
  if (addr.state) payload.state = addr.state.slice(0, 120);
  if (addr.postalCode) payload.postalCode = addr.postalCode.slice(0, 12);
  if (addr.eLoc) payload.eLoc = addr.eLoc.slice(0, 32);
  if (addr.placeId) payload.placeId = addr.placeId.slice(0, 64);

  try {
    await setDoc(doc(db, 'serviceRequests', requestId, 'private', 'address'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `serviceRequests/${requestId}/private/address`);
  }
}

export async function getPrivateAddressFs(
  requestId: string
): Promise<{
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
} | null> {
  try {
    const snap = await getDoc(doc(db, 'serviceRequests', requestId, 'private', 'address'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      fullAddress: String(d.fullAddress || ''),
      landmark: d.landmark ? String(d.landmark) : undefined,
      contactPhone: d.contactPhone ? String(d.contactPhone) : undefined,
      latitude: typeof d.latitude === 'number' ? d.latitude : undefined,
      longitude: typeof d.longitude === 'number' ? d.longitude : undefined,
      locality: d.locality ? String(d.locality) : undefined,
      city: d.city ? String(d.city) : undefined,
      state: d.state ? String(d.state) : undefined,
      postalCode: d.postalCode ? String(d.postalCode) : undefined,
      eLoc: d.eLoc ? String(d.eLoc) : undefined,
      placeId: d.placeId ? String(d.placeId) : undefined,
    };
  } catch {
    // Expected PERMISSION_DENIED before CONFIRMED for assigned pro
    return null;
  }
}

// ---- State Machine Transition Helper ----
export async function transitionBookingTx(
  requestId: string,
  nextStatus: BookingStatus,
  actorLabel: string,
  timelineLabel: string,
  extraFields: Record<string, unknown> = {}
): Promise<void> {
  const reqRef = doc(db, 'serviceRequests', requestId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists()) throw new Error('REQUEST_NOT_FOUND');
      const d = snap.data();
      const current = d.status as BookingStatus;
      if (current !== nextStatus && !canTransition(current, nextStatus)) {
        throw new Error(`INVALID_TRANSITION:${current}->${nextStatus}`);
      }
      const prevTimeline = Array.isArray(d.timeline) ? d.timeline : [];
      tx.update(reqRef, {
        ...extraFields,
        status: nextStatus,
        timeline: [...prevTimeline, { at: new Date().toISOString(), actor: actorLabel, label: timelineLabel, status: nextStatus }],
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `serviceRequests/${requestId}`);
  }
}

export async function addEvidenceMetadataFs(
  requestId: string,
  ev: EvidenceRecord
): Promise<void> {
  try {
    await setDoc(doc(db, 'serviceRequests', requestId, 'evidence', ev.id), {
      id: ev.id,
      repairId: ev.repairId,
      stage: ev.stage,
      uploaderId: ev.uploaderId,
      mediaType: ev.mediaType,
      fileName: ev.fileName || '',
      durationSec: ev.durationSec || 0,
      storageProvider: ev.storageProvider,
      url: ev.url && !ev.url.startsWith('blob:') ? ev.url : '',
      skippedReason: ev.skippedReason || '',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `serviceRequests/${requestId}/evidence/${ev.id}`);
  }
}

export async function saveRepairCardFs(card: RepairCardRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'repairCards', card.id), {
      id: card.id,
      requestId: card.requestId,
      userId: card.userId,
      proId: card.proId,
      proName: card.proName,
      proVerificationSnapshot: card.proVerificationSnapshot,
      categoryId: card.categoryId,
      subcategory: card.subcategory,
      problemText: card.problemText.slice(0, 2000),
      aiRecommendedCategory: card.aiRecommendedCategory || '',
      visitCharge: card.visitCharge,
      initialEstimate: card.initialEstimate,
      approvedEstimate: card.approvedEstimate,
      additionalWorkTotal: card.additionalWorkTotal,
      finalReportedPrice: card.finalReportedPrice,
      customerConfirmedPaid: card.customerConfirmedPaid,
      hasPriceDiscrepancy: card.hasPriceDiscrepancy,
      beforeEvidenceSummary: card.beforeEvidenceSummary,
      afterEvidenceSummary: card.afterEvidenceSummary,
      completionStatus: card.completionStatus,
      resolutionStatus: card.resolutionStatus,
      ...(card.startVerificationStatus ? { startVerificationStatus: card.startVerificationStatus } : {}),
      ...(card.startVerifiedAt ? { startVerifiedAt: card.startVerifiedAt } : {}),
      ...(card.completionVerificationStatus ? { completionVerificationStatus: card.completionVerificationStatus } : {}),
      ...(card.completionVerifiedAt ? { completionVerifiedAt: card.completionVerifiedAt } : {}),
      ...(card.proReportedCompletionAt ? { proReportedCompletionAt: card.proReportedCompletionAt } : {}),
      ...(card.complaintResolution ? { complaintResolution: card.complaintResolution } : {}),
      warrantyNote: card.warrantyNote || '',
      feedback: card.feedback || null,
      complaintRef: card.complaintRef || '',
      timeline: card.timeline.slice(0, 60),
      isDemo: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `repairCards/${card.id}`);
  }
}

export async function createComplaintFs(cmp: ComplaintRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'complaints', cmp.id), {
      id: cmp.id,
      requestId: cmp.requestId,
      repairId: cmp.repairId,
      raisedBy: cmp.raisedBy,
      raisedByName: cmp.raisedByName,
      ...(cmp.raisedByRole ? { raisedByRole: cmp.raisedByRole } : {}),
      ...(cmp.customerUid ? { customerUid: cmp.customerUid } : {}),
      ...(cmp.assignedProId ? { assignedProId: cmp.assignedProId } : {}),
      againstProId: cmp.againstProId,
      againstProName: cmp.againstProName,
      status: cmp.status,
      reason: cmp.reason.slice(0, 200),
      details: cmp.details.slice(0, 2000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `complaints/${cmp.id}`);
  }
}

export async function linkComplaintToRepairCardFs(repairId: string, complaintId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'repairCards', repairId), {
      complaintRef: complaintId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not link complaintRef to repair card:', err);
  }
}

export async function closeCompetingInvitationsFs(requestId: string, winningProId: string): Promise<void> {
  try {
    const invsSnap = await getDocs(collection(db, 'serviceRequests', requestId, 'invitations'));
    const batch = writeBatch(db);
    const nowIso = new Date().toISOString();
    let changed = 0;
    invsSnap.docs.forEach((d) => {
      if (d.id !== winningProId && d.data().status === 'PENDING') {
        batch.update(d.ref, { status: 'CLOSED_OTHER_ACCEPTED', respondedAt: nowIso, updatedAt: serverTimestamp() });
        changed += 1;
      }
    });
    if (changed > 0) await batch.commit();
  } catch (err) {
    console.warn('Competing invitations sync deferred:', err);
  }
}

export async function respondToComplaintFs(complaintId: string, proResponse: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'complaints', complaintId), {
      proResponse: proResponse.slice(0, 2000),
      status: 'PRO_RESPONDED',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `complaints/${complaintId}`);
  }
}

export async function markNotificationReadFs(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function appendAuditLogFs(log: AuditLogRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'auditLogs', log.id), {
      id: log.id,
      actorId: log.actorId,
      actorRole: log.actorRole,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      summary: log.summary.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

// ---- Scoped Real-Time Subscriptions ----
export function subscribeProfessionals(cb: (pros: ProfessionalProfile[]) => void): Unsubscribe {
  const q = query(collection(db, 'professionals'), limit(50));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapProDoc(d.id, d.data()))),
    (err) => console.warn('professionals listener error:', err)
  );
}

export function subscribeUserRequests(uid: string, cb: (reqs: ServiceRequestRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'serviceRequests'), where('userId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapRequestDoc(d.id, d.data()))),
    (err) => handleFirestoreError(err, OperationType.LIST, 'serviceRequests')
  );
}

export function subscribeProAssignedRequests(uid: string, cb: (reqs: ServiceRequestRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'serviceRequests'), where('assignedProId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapRequestDoc(d.id, d.data()))),
    (err) => handleFirestoreError(err, OperationType.LIST, 'serviceRequests')
  );
}

export function subscribeProInvitedRequests(uid: string, cb: (reqs: ServiceRequestRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'serviceRequests'), where('invitedProIds', 'array-contains', uid), limit(30));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapRequestDoc(d.id, d.data()))),
    (err) => console.warn('invited requests listener error:', err)
  );
}

export function subscribeProInvitationGroup(uid: string, cb: (invs: ProviderInvitation[]) => void): Unsubscribe {
  const q = query(collectionGroup(db, 'invitations'), where('proId', '==', uid), limit(40));
  return onSnapshot(
    q,
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            proId: String(data.proId || uid),
            proName: String(data.proName || ''),
            requestId: String(data.requestId || ''),
            userId: String(data.userId || ''),
            status: (data.status as ProviderInvitation['status']) || 'PENDING',
            visitCharge: Number(data.visitCharge || 0),
            respondedAt: data.respondedAt ? String(data.respondedAt) : undefined,
          };
        })
      ),
    (err) => console.warn('invitations collectionGroup listener:', err)
  );
}

export function subscribeAllRequestsAdmin(cb: (reqs: ServiceRequestRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'serviceRequests'), limit(50));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapRequestDoc(d.id, d.data()))),
    (err) => handleFirestoreError(err, OperationType.LIST, 'serviceRequests')
  );
}

export function subscribeRepairCards(role: AccountRole, uid: string, cb: (cards: RepairCardRecord[]) => void): Unsubscribe {
  const base = collection(db, 'repairCards');
  const q =
    role === 'ADMIN'
      ? query(base, limit(100))
      : role === 'SERVICE_PROFESSIONAL'
        ? query(base, where('proId', '==', uid), limit(100))
        : query(base, where('userId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            requestId: String(data.requestId || ''),
            userId: String(data.userId || ''),
            proId: String(data.proId || ''),
            proName: String(data.proName || ''),
            proVerificationSnapshot: String(data.proVerificationSnapshot || ''),
            categoryId: String(data.categoryId || ''),
            subcategory: String(data.subcategory || ''),
            problemText: String(data.problemText || ''),
            aiRecommendedCategory: data.aiRecommendedCategory ? String(data.aiRecommendedCategory) : undefined,
            visitCharge: Number(data.visitCharge || 0),
            initialEstimate: Number(data.initialEstimate || 0),
            approvedEstimate: Number(data.approvedEstimate || 0),
            additionalWorkTotal: Number(data.additionalWorkTotal || 0),
            finalReportedPrice: Number(data.finalReportedPrice || 0),
            customerConfirmedPaid: Number(data.customerConfirmedPaid || 0),
            hasPriceDiscrepancy: Boolean(data.hasPriceDiscrepancy),
            beforeEvidenceSummary: String(data.beforeEvidenceSummary || 'Not recorded'),
            afterEvidenceSummary: String(data.afterEvidenceSummary || 'Not recorded'),
            completionStatus: String(data.completionStatus || ''),
            resolutionStatus: (data.resolutionStatus as RepairCardRecord['resolutionStatus']) || 'RESOLVED',
            startVerificationStatus: data.startVerificationStatus as RepairCardRecord['startVerificationStatus'],
            startVerifiedAt: data.startVerifiedAt ? toIso(data.startVerifiedAt) : undefined,
            completionVerificationStatus: data.completionVerificationStatus as RepairCardRecord['completionVerificationStatus'],
            completionVerifiedAt: data.completionVerifiedAt ? toIso(data.completionVerifiedAt) : undefined,
            proReportedCompletionAt: data.proReportedCompletionAt ? toIso(data.proReportedCompletionAt) : undefined,
            complaintResolution: data.complaintResolution ? String(data.complaintResolution) : undefined,
            warrantyNote: data.warrantyNote ? String(data.warrantyNote) : undefined,
            feedback: data.feedback || undefined,
            complaintRef: data.complaintRef ? String(data.complaintRef) : undefined,
            timeline: Array.isArray(data.timeline) ? (data.timeline as TimelineEntry[]) : [],
            isDemo: false,
            createdAt: toIso(data.createdAt),
            updatedAt: toIso(data.updatedAt),
          };
        })
      ),
    (err) => console.warn('repairCards listener error:', err)
  );
}

export function subscribeComplaints(role: AccountRole, uid: string, cb: (list: ComplaintRecord[]) => void): Unsubscribe {
  const base = collection(db, 'complaints');
  const q =
    role === 'ADMIN'
      ? query(base, limit(50))
      : role === 'SERVICE_PROFESSIONAL'
        ? query(base, where('againstProId', '==', uid), limit(50))
        : query(base, where('raisedBy', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            requestId: String(data.requestId || ''),
            repairId: String(data.repairId || ''),
            raisedBy: String(data.raisedBy || ''),
            raisedByName: String(data.raisedByName || ''),
            againstProId: String(data.againstProId || ''),
            againstProName: String(data.againstProName || ''),
            status: (data.status as ComplaintRecord['status']) || 'OPEN',
            category: data.category as ComplaintRecord['category'],
            subject: data.subject ? String(data.subject) : undefined,
            severity: data.severity as ComplaintRecord['severity'],
            preferredContactMethod: data.preferredContactMethod as ComplaintRecord['preferredContactMethod'],
            priorityReview: Boolean(data.priorityReview),
            reason: String(data.reason || ''),
            details: String(data.details || ''),
            proResponse: data.proResponse ? String(data.proResponse) : undefined,
            adminNotes: role === 'ADMIN' && data.adminNotes ? String(data.adminNotes) : undefined,
            resolutionNote: data.resolutionNote ? String(data.resolutionNote) : undefined,
            rejectionReason: data.rejectionReason ? String(data.rejectionReason) : undefined,
            appealReason: data.appealReason ? String(data.appealReason) : undefined,
            appealEligible: Boolean(data.appealEligible),
            nextExpectedAction: data.nextExpectedAction ? String(data.nextExpectedAction) : undefined,
            legalHold: Boolean(data.legalHold),
            evidenceCount: data.evidenceCount !== undefined ? Number(data.evidenceCount) : undefined,
            auditHistory: Array.isArray(data.auditHistory) ? (data.auditHistory as ComplaintRecord['auditHistory']) : undefined,
            createdAt: toIso(data.createdAt),
            updatedAt: toIso(data.updatedAt),
          };
        })
      ),
    (err) => console.warn('complaints listener error:', err)
  );
}

export function subscribeNotifications(uid: string, cb: (list: NotificationRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(40));
  return onSnapshot(
    q,
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            recipientId: String(data.recipientId || uid),
            recipientRole: (data.recipientRole as AccountRole) || 'USER',
            title: String(data.title || ''),
            body: String(data.body || ''),
            read: Boolean(data.read),
            refId: data.refId ? String(data.refId) : undefined,
            createdAt: toIso(data.createdAt),
          };
        })
      ),
    (err) => console.warn('notifications listener error:', err)
  );
}

export function subscribeAuditLogsAdmin(cb: (logs: AuditLogRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'auditLogs'), limit(60));
  return onSnapshot(
    q,
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            actorId: String(data.actorId || ''),
            actorRole: (data.actorRole as AccountRole) || 'USER',
            action: String(data.action || ''),
            targetType: String(data.targetType || ''),
            targetId: String(data.targetId || ''),
            summary: String(data.summary || ''),
            createdAt: toIso(data.createdAt),
          };
        })
      ),
    (err) => console.warn('auditLogs listener error:', err)
  );
}

export function subscribeRequestSubcollections(
  requestId: string,
  options: { canViewPrivateThread: boolean; canListInvitations: boolean },
  callbacks: {
    onMessages: (msgs: ChatMessage[]) => void;
    onAgreements: (agrs: AgreementVersion[]) => void;
    onInvitations: (invs: ProviderInvitation[]) => void;
    onEvidence: (evs: EvidenceRecord[]) => void;
    onSlotProposals?: (proposals: SlotProposalRecord[]) => void;
  }
): () => void {
  const unsubs: Unsubscribe[] = [];

  if (options.canViewPrivateThread) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'serviceRequests', requestId, 'messages'), limit(80)),
        (snap) => {
          const list = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                senderId: String(data.senderId || ''),
                senderName: String(data.senderName || ''),
                senderRole: (data.senderRole as ChatMessage['senderRole']) || 'USER',
                body: String(data.body || ''),
                messageType: (data.messageType as ChatMessage['messageType']) || 'TEXT',
                slotProposal: data.slotProposal as ChatMessage['slotProposal'],
                createdAt: toIso(data.createdAt),
              };
            })
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          callbacks.onMessages(list);
        },
        (err) => console.warn('messages listener error:', err)
      )
    );

    if (callbacks.onSlotProposals) {
      const cb = callbacks.onSlotProposals;
      unsubs.push(
        onSnapshot(
          query(collection(db, 'serviceRequests', requestId, 'slotProposals'), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  ...(data as unknown as SlotProposalRecord),
                  id: d.id,
                  requestId,
                  createdAt: toIso(data.createdAt),
                  updatedAt: toIso(data.updatedAt),
                };
              })
              .sort((a, b) => b.version - a.version);
            cb(list);
          },
          (err) => console.warn('slotProposals listener error:', err)
        )
      );
    }

    unsubs.push(
      onSnapshot(
        query(collection(db, 'serviceRequests', requestId, 'agreements'), limit(30)),
        (snap) => {
          const list = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                version: Number(data.version || 1),
                proposedBy: String(data.proposedBy || ''),
                proposedByRole: (data.proposedByRole as AgreementVersion['proposedByRole']) || 'SERVICE_PROFESSIONAL',
                visitCharge: Number(data.visitCharge || 0),
                inspectionTerms: String(data.inspectionTerms || ''),
                initialEstimate: Number(data.initialEstimate || 0),
                expectedArrival: String(data.expectedArrival || ''),
                materialPartsTerms: data.materialPartsTerms ? String(data.materialPartsTerms) : undefined,
                additionalRequirements: String(data.additionalRequirements || ''),
                additionalConditions: data.additionalConditions ? String(data.additionalConditions) : undefined,
                notes: String(data.notes || ''),
                userConfirmed: Boolean(data.userConfirmed),
                proConfirmed: Boolean(data.proConfirmed),
                createdAt: toIso(data.createdAt),
                updatedAt: toIso(data.updatedAt),
              };
            })
            .sort((a, b) => b.version - a.version);
          callbacks.onAgreements(list);
        },
        (err) => console.warn('agreements listener error:', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'serviceRequests', requestId, 'evidence'), limit(30)),
        (snap) => {
          callbacks.onEvidence(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                repairId: String(data.repairId || ''),
                stage: (data.stage as EvidenceRecord['stage']) || 'BEFORE',
                uploaderId: String(data.uploaderId || ''),
                mediaType: (data.mediaType as EvidenceRecord['mediaType']) || 'skipped',
                fileName: data.fileName ? String(data.fileName) : undefined,
                durationSec: data.durationSec !== undefined ? Number(data.durationSec) : undefined,
                storageProvider: (data.storageProvider as EvidenceRecord['storageProvider']) || 'LOCAL_PREVIEW_ONLY',
                url: data.url ? String(data.url) : undefined,
                skippedReason: data.skippedReason ? String(data.skippedReason) : undefined,
                createdAt: toIso(data.createdAt),
              };
            })
          );
        },
        (err) => console.warn('evidence listener error:', err)
      )
    );
  }

  if (options.canListInvitations) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'serviceRequests', requestId, 'invitations'), limit(20)),
        (snap) => {
          callbacks.onInvitations(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                proId: String(data.proId || d.id),
                proName: String(data.proName || ''),
                requestId: String(data.requestId || requestId),
                userId: String(data.userId || ''),
                status: (data.status as ProviderInvitation['status']) || 'PENDING',
                visitCharge: Number(data.visitCharge || 0),
                respondedAt: data.respondedAt ? String(data.respondedAt) : undefined,
              };
            })
          );
        },
        (err) => console.warn('invitations listener error:', err)
      )
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

// ---- Privacy, Consent & India Regulatory Compliance Persistence ----
export async function saveConsentRecordFs(rec: ConsentRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'consentRecords', rec.id), {
      id: rec.id,
      userId: rec.userId,
      purposeId: rec.purposeId,
      granted: rec.granted,
      noticeVersion: rec.noticeVersion,
      source: rec.source,
      recordedAt: serverTimestamp(),
      ...(rec.withdrawnAt ? { withdrawnAt: rec.withdrawnAt } : {}),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `consentRecords/${rec.id}`);
  }
}

export interface ConsentReadErrorInfo {
  code: string;
  message: string;
  isPermissionDenied: boolean;
}

export function classifyConsentReadError(err: unknown): ConsentReadErrorInfo {
  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? String((err as { code: string }).code)
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const lower = `${rawCode} ${rawMsg}`.toLowerCase();
  const isPermissionDenied =
    rawCode === 'permission-denied' ||
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions');
  if (isPermissionDenied) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Missing or insufficient permissions reading your consentRecords.',
      isPermissionDenied: true,
    };
  }
  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return {
      code: 'STORE_UNAVAILABLE',
      message: 'Consent storage is temporarily unreachable. Please check your connection and retry.',
      isPermissionDenied: false,
    };
  }
  return {
    code: rawCode ? rawCode.toUpperCase().replace(/[^A-Z0-9_]/g, '_') : 'CONSENT_READ_FAILED',
    message: 'Unable to load your Terms acceptance record right now.',
    isPermissionDenied: false,
  };
}

/**
 * Single owner-scoped deterministic Terms document read (`getDoc`).
 * Avoids requiring a `list` query when verifying current TERMS_VERSION acceptance.
 * Returns `{ found: false }` strictly when Firestore confirms the document does not exist;
 * throws on permission or network errors so callers fail closed.
 */
export async function checkDeterministicTermsRecordFs(
  userId: string,
  termsVersion: string
): Promise<{ found: true; record: ConsentRecord } | { found: false; id: string }> {
  const id = buildDeterministicTermsRecordId(userId, termsVersion);
  const ref = doc(db, 'consentRecords', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return { found: false, id };
  }
  const data = snap.data();
  if (data.userId !== userId || data.purposeId !== 'TERMS_OF_SERVICE') {
    throw Object.assign(new Error('Consent record ownership mismatch.'), { code: 'permission-denied' });
  }
  return {
    found: true,
    record: {
      id: snap.id,
      userId: String(data.userId),
      purposeId: 'TERMS_OF_SERVICE',
      granted: Boolean(data.granted),
      noticeVersion: String(data.noticeVersion || ''),
      source: (data.source as ConsentRecord['source']) || 'SIGNUP_NOTICE',
      recordedAt: toIso(data.recordedAt),
      ...(data.withdrawnAt ? { withdrawnAt: toIso(data.withdrawnAt) } : {}),
    },
  };
}

/**
 * Records affirmative Terms of Service acceptance for an exact version in the
 * append-only consentRecords collection using a deterministic ID so repeated or
 * concurrent clicks across tabs cannot create duplicate acceptance records.
 */
export async function recordTermsAcceptanceFs(
  userId: string,
  termsVersion: string,
  source: ConsentRecord['source'] = 'SIGNUP_NOTICE'
): Promise<{ id: string; alreadyAccepted: boolean }> {
  const id = buildDeterministicTermsRecordId(userId, termsVersion);
  const ref = doc(db, 'consentRecords', id);
  try {
    try {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        const data = existing.data();
        if (
          data.userId === userId &&
          data.purposeId === 'TERMS_OF_SERVICE' &&
          data.noticeVersion === termsVersion &&
          data.granted === true &&
          !data.withdrawnAt
        ) {
          return { id, alreadyAccepted: true };
        }
      }
    } catch (precheckErr) {
      // On older deployed rules where reading a non-existent document (`resource == null`)
      // throws permission-denied, proceed to append-only `setDoc` create so Firestore's
      // `allow create` rule enforces email verification, ownership, schema & serverTimestamp.
      const classified = classifyConsentReadError(precheckErr);
      if (!classified.isPermissionDenied) {
        throw precheckErr;
      }
    }
    await setDoc(ref, {
      id,
      userId,
      purposeId: 'TERMS_OF_SERVICE',
      granted: true,
      noticeVersion: termsVersion,
      source,
      recordedAt: serverTimestamp(),
    });
    return { id, alreadyAccepted: false };
  } catch (err) {
    // Handle concurrent write race where another tab created the exact same append-only record
    try {
      const recheck = await getDoc(ref);
      if (recheck.exists()) {
        const data = recheck.data();
        if (
          data.userId === userId &&
          data.purposeId === 'TERMS_OF_SERVICE' &&
          data.noticeVersion === termsVersion &&
          data.granted === true &&
          !data.withdrawnAt
        ) {
          return { id, alreadyAccepted: true };
        }
      }
    } catch {
      // fall through to report original error
    }
    const classified = classifyConsentReadError(err);
    throw new Error(classified.message);
  }
}

export function subscribeUserConsents(
  uid: string,
  cb: (items: ConsentRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'consentRecords'), where('userId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      cb(
        snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              userId: String(data.userId || uid),
              purposeId: data.purposeId as ConsentRecord['purposeId'],
              granted: Boolean(data.granted),
              noticeVersion: String(data.noticeVersion || ''),
              source: (data.source as ConsentRecord['source']) || 'PRIVACY_CENTER',
              recordedAt: toIso(data.recordedAt),
              ...(data.withdrawnAt ? { withdrawnAt: toIso(data.withdrawnAt) } : {}),
            };
          })
          .sort((a, b) => {
            const tDiff = (Date.parse(b.recordedAt) || 0) - (Date.parse(a.recordedAt) || 0);
            if (tDiff !== 0) return tDiff;
            const aDenied = !a.granted || Boolean(a.withdrawnAt);
            const bDenied = !b.granted || Boolean(b.withdrawnAt);
            if (aDenied !== bDenied) return aDenied ? -1 : 1;
            return b.id.localeCompare(a.id);
          })
      );
    },
    (err) => {
      console.warn('consentRecords listener error:', classifyConsentReadError(err).code);
      onError?.(err);
    }
  );
}

export async function createPrivacyRequestFs(req: PrivacyRequestRecord): Promise<void> {
  const payload: Record<string, unknown> = {
    id: req.id,
    userId: req.userId,
    userRole: req.userRole,
    requestType: req.requestType,
    status: 'RECEIVED',
    subject: req.subject.slice(0, 180),
    details: req.details.slice(0, 2000),
    acknowledgementDueAt: req.acknowledgementDueAt,
    resolutionDueAt: req.resolutionDueAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (req.nomineeName) payload.nomineeName = req.nomineeName.slice(0, 120);
  if (req.nomineeContact) payload.nomineeContact = req.nomineeContact.slice(0, 160);
  try {
    await setDoc(doc(db, 'privacyRequests', req.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `privacyRequests/${req.id}`);
  }
}

export async function adminUpdatePrivacyRequestFs(
  requestId: string,
  status: PrivacyRequestRecord['status'],
  responseNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'privacyRequests', requestId), {
      status,
      responseNote: responseNote.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `privacyRequests/${requestId}`);
  }
}

export function subscribePrivacyRequests(
  role: AccountRole,
  uid: string,
  cb: (items: PrivacyRequestRecord[]) => void
): Unsubscribe {
  const base = collection(db, 'privacyRequests');
  const q = role === 'ADMIN' ? query(base, limit(50)) : query(base, where('userId', '==', uid), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      cb(
        snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              userId: String(data.userId || ''),
              userRole: (data.userRole as AccountRole) || 'USER',
              requestType: data.requestType as PrivacyRequestRecord['requestType'],
              status: (data.status as PrivacyRequestRecord['status']) || 'RECEIVED',
              subject: String(data.subject || ''),
              details: String(data.details || ''),
              nomineeName: data.nomineeName ? String(data.nomineeName) : undefined,
              nomineeContact: data.nomineeContact ? String(data.nomineeContact) : undefined,
              acknowledgementDueAt: String(data.acknowledgementDueAt || ''),
              resolutionDueAt: String(data.resolutionDueAt || ''),
              responseNote: data.responseNote ? String(data.responseNote) : undefined,
              createdAt: toIso(data.createdAt),
              updatedAt: toIso(data.updatedAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    },
    (err) => console.warn('privacyRequests listener error:', err)
  );
}

export async function createIncidentRegisterFs(item: IncidentRegisterRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'incidentRegisters', item.id), {
      id: item.id,
      title: item.title.slice(0, 200),
      framework: item.framework,
      severity: item.severity,
      category: item.category.slice(0, 120),
      status: item.status,
      detectedAt: item.detectedAt,
      certInRequired: item.certInRequired,
      ...(item.certInDueAt ? { certInDueAt: item.certInDueAt } : {}),
      dpdpBreachRequired: item.dpdpBreachRequired,
      ...(item.dpdpInitialNoticeStatus ? { dpdpInitialNoticeStatus: item.dpdpInitialNoticeStatus } : {}),
      ...(item.dpdpDetailedDueAt ? { dpdpDetailedDueAt: item.dpdpDetailedDueAt } : {}),
      ...(item.affectedPrincipalCount !== undefined ? { affectedPrincipalCount: item.affectedPrincipalCount } : {}),
      containmentSummary: item.containmentSummary.slice(0, 2000),
      evidencePreserved: item.evidencePreserved,
      createdBy: item.createdBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `incidentRegisters/${item.id}`);
  }
}

export async function updateIncidentRegisterFs(
  incidentId: string,
  patch: Partial<Pick<IncidentRegisterRecord, 'status' | 'certInReportedAt' | 'dpdpInitialNoticeStatus' | 'dpdpDetailedReportedAt' | 'containmentSummary' | 'evidencePreserved'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'incidentRegisters', incidentId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `incidentRegisters/${incidentId}`);
  }
}

export function subscribeIncidentRegistersAdmin(cb: (items: IncidentRegisterRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'incidentRegisters'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      cb(
        snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title || ''),
              framework: (data.framework as IncidentRegisterRecord['framework']) || 'CERT_IN_CYBER',
              severity: (data.severity as IncidentRegisterRecord['severity']) || 'LOW',
              category: String(data.category || ''),
              status: (data.status as IncidentRegisterRecord['status']) || 'OPEN',
              detectedAt: String(data.detectedAt || ''),
              certInRequired: Boolean(data.certInRequired),
              certInDueAt: data.certInDueAt ? String(data.certInDueAt) : undefined,
              certInReportedAt: data.certInReportedAt ? String(data.certInReportedAt) : undefined,
              dpdpBreachRequired: Boolean(data.dpdpBreachRequired),
              dpdpInitialNoticeStatus: data.dpdpInitialNoticeStatus as IncidentRegisterRecord['dpdpInitialNoticeStatus'],
              dpdpDetailedDueAt: data.dpdpDetailedDueAt ? String(data.dpdpDetailedDueAt) : undefined,
              dpdpDetailedReportedAt: data.dpdpDetailedReportedAt ? String(data.dpdpDetailedReportedAt) : undefined,
              affectedPrincipalCount: data.affectedPrincipalCount !== undefined ? Number(data.affectedPrincipalCount) : undefined,
              containmentSummary: String(data.containmentSummary || ''),
              evidencePreserved: Boolean(data.evidencePreserved),
              createdBy: String(data.createdBy || ''),
              createdAt: toIso(data.createdAt),
              updatedAt: toIso(data.updatedAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    },
    (err) => console.warn('incidentRegisters listener error:', err)
  );
}

export async function createRetentionRunFs(run: DataRetentionRunRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'dataRetentionRuns', run.id), {
      id: run.id,
      runMode: run.runMode,
      scope: run.scope.slice(0, 160),
      evaluatedCount: run.evaluatedCount,
      eligibleForAnonymisation: run.eligibleForAnonymisation,
      heldForLegalException: run.heldForLegalException,
      summary: run.summary.slice(0, 500),
      executedBy: run.executedBy,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `dataRetentionRuns/${run.id}`);
  }
}

export function subscribeRetentionRunsAdmin(cb: (items: DataRetentionRunRecord[]) => void): Unsubscribe {
  const q = query(collection(db, 'dataRetentionRuns'), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      cb(
        snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              runMode: (data.runMode as DataRetentionRunRecord['runMode']) || 'DRY_RUN',
              scope: String(data.scope || ''),
              evaluatedCount: Number(data.evaluatedCount || 0),
              eligibleForAnonymisation: Number(data.eligibleForAnonymisation || 0),
              heldForLegalException: Number(data.heldForLegalException || 0),
              summary: String(data.summary || ''),
              executedBy: String(data.executedBy || ''),
              createdAt: toIso(data.createdAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    },
    (err) => console.warn('dataRetentionRuns listener error:', err)
  );
}

// ---- Phase 2 Milestone 1: Appointment Scheduling Persistence & Server API Helpers ----
export function subscribeProviderAvailabilityFs(
  proId: string,
  cb: (schedule: ProviderAvailabilitySchedule | null) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'providerAvailability', proId),
    (snap) => {
      if (!snap.exists()) {
        cb(null);
        return;
      }
      const d = snap.data();
      cb({
        proId: String(d.proId || proId),
        timezone: String(d.timezone || 'Asia/Kolkata'),
        workingDays: Array.isArray(d.workingDays) ? (d.workingDays as WeekdayShort[]) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        startHour: Number(d.startHour ?? 9),
        endHour: Number(d.endHour ?? 19),
        blockedDates: Array.isArray(d.blockedDates) ? d.blockedDates.map(String) : [],
        blockedPeriods: Array.isArray(d.blockedPeriods) ? (d.blockedPeriods as BlockedTimePeriod[]) : [],
        updatedAt: toIso(d.updatedAt),
      });
    },
    (err) => console.warn('providerAvailability listener error:', err)
  );
}

export interface SchedulingApiResponse<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  code: string;
  message?: string;
  data?: T;
}

async function parseSchedulingResponse<T>(res: Response): Promise<SchedulingApiResponse<T>> {
  let body: { ok?: boolean; code?: string; message?: string; error?: string; data?: T } = {};
  try {
    body = await res.json();
  } catch {
    // non-JSON response
  }
  return {
    ok: res.ok && body.ok !== false,
    status: res.status,
    code: body.code || (res.ok ? 'OK' : 'REQUEST_FAILED'),
    message: body.message || body.error,
    data: body.data,
  };
}

export async function fetchProviderAvailabilityApi(proId: string, date?: string) {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  const res = await authorizedFetch(`/api/scheduling/availability/${encodeURIComponent(proId)}${qs}`);
  return parseSchedulingResponse<{
    schedule: ProviderAvailabilitySchedule;
    bookedSlots: Array<{ date: string; startUtc: string; endUtc: string; timezone: string }>;
  }>(res);
}

const schedulingIdempotencyManager = new SchedulingIdempotencyKeyManager();

export function clearClientSchedulingIdempotencyKeys(actorUid?: string): void {
  if (actorUid) {
    schedulingIdempotencyManager.clearForActor(actorUid);
  } else {
    schedulingIdempotencyManager.clearAll();
  }
}

async function sendIdempotentSchedulingMutation<T>(params: {
  url: string;
  method: 'POST' | 'PUT';
  action: string;
  targetId: string;
  prefix: string;
  payload: unknown;
  idempotencyKeyOverride?: string;
}): Promise<SchedulingApiResponse<T>> {
  const explicitKey = params.idempotencyKeyOverride;
  const lease = explicitKey
    ? null
    : schedulingIdempotencyManager.acquire({
        actorUid: auth.currentUser?.uid || '',
        action: params.action,
        targetId: params.targetId,
        payload: params.payload,
        prefix: params.prefix,
      });

  const idempotencyKey = explicitKey || lease!.key;
  let res: Response;
  try {
    res = await authorizedFetch(params.url, {
      method: params.method,
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(params.payload),
    });
  } catch (err) {
    if (lease) {
      schedulingIdempotencyManager.settle(lease, 'retain');
    }
    throw err;
  }

  const parsed = await parseSchedulingResponse<T>(res);
  if (lease) {
    schedulingIdempotencyManager.settle(
      lease,
      classifySchedulingResponseForIdempotency(res.status, parsed.ok, parsed.code)
    );
  }
  return parsed;
}

export async function updateProviderAvailabilityApi(
  payload: {
    proId?: string;
    timezone: string;
    workingDays: WeekdayShort[];
    startHour: number;
    endHour: number;
    blockedDates: string[];
    blockedPeriods: BlockedTimePeriod[];
  },
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ schedule: ProviderAvailabilitySchedule }>({
    url: '/api/scheduling/availability',
    method: 'PUT',
    action: 'UPDATE_AVAILABILITY',
    targetId: payload.proId || auth.currentUser?.uid || 'self',
    prefix: 'avail',
    payload,
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

export async function acceptRequestSchedulingApi(
  requestId: string,
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ proposal?: SlotProposalRecord }>({
    url: `/api/scheduling/requests/${encodeURIComponent(requestId)}/accept`,
    method: 'POST',
    action: 'ACCEPT_REQUEST',
    targetId: requestId,
    prefix: 'accept',
    payload: {},
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

export async function createSlotProposalApi(
  requestId: string,
  payload: { date: string; startTime: string; endTime: string; timezone?: string; note?: string },
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ proposal: SlotProposalRecord }>({
    url: `/api/scheduling/requests/${encodeURIComponent(requestId)}/proposals`,
    method: 'POST',
    action: 'CREATE_PROPOSAL',
    targetId: requestId,
    prefix: 'prop',
    payload,
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

export async function respondSlotProposalApi(
  requestId: string,
  proposalId: string,
  payload: { decision: 'ACCEPT' | 'REJECT'; expectedVersion: number; note?: string },
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ proposal: SlotProposalRecord }>({
    url: `/api/scheduling/requests/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(proposalId)}/respond`,
    method: 'POST',
    action: 'RESPOND_PROPOSAL',
    targetId: `${requestId}:${proposalId}`,
    prefix: 'resp',
    payload,
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

export async function confirmScheduledBookingApi(
  requestId: string,
  payload: { expectedSlotVersion: number; expectedAgreementVersion: number },
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ lockId: string }>({
    url: `/api/scheduling/requests/${encodeURIComponent(requestId)}/confirm`,
    method: 'POST',
    action: 'CONFIRM_BOOKING',
    targetId: requestId,
    prefix: 'conf',
    payload,
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

export async function cancelScheduledBookingApi(
  requestId: string,
  payload: { reason?: string } = {},
  options?: { idempotencyKey?: string }
) {
  return sendIdempotentSchedulingMutation<{ releasedLockIds: string[]; idempotent: boolean }>({
    url: `/api/scheduling/requests/${encodeURIComponent(requestId)}/cancel`,
    method: 'POST',
    action: 'CANCEL_BOOKING',
    targetId: requestId,
    prefix: 'cancel',
    payload,
    idempotencyKeyOverride: options?.idempotencyKey,
  });
}

// ---- Separate Product Feedback Collection (NOT official complaints or privacy rights) ----
export async function createProductFeedbackFs(rec: {
  id: string;
  userId: string;
  userRole: AccountRole;
  category: ProductFeedbackCategory;
  rating?: number;
  subject: string;
  message: string;
  pagePath?: string;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    id: rec.id,
    userId: rec.userId,
    userRole: rec.userRole,
    category: rec.category,
    subject: rec.subject.trim().slice(0, 120),
    message: rec.message.trim().slice(0, 2000),
    status: 'NEW',
    createdAt: serverTimestamp(),
  };
  if (typeof rec.rating === 'number' && Number.isFinite(rec.rating) && rec.rating >= 1 && rec.rating <= 5) {
    payload.rating = Math.round(rec.rating);
  }
  if (typeof rec.pagePath === 'string' && rec.pagePath.trim().length > 0) {
    payload.pagePath = rec.pagePath.trim().slice(0, 120);
  }
  try {
    await setDoc(doc(db, 'productFeedback', rec.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `productFeedback/${rec.id}`);
  }
}

export function subscribeOwnProductFeedback(
  uid: string,
  cb: (items: ProductFeedbackRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'productFeedback'), where('userId', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const items: ProductFeedbackRecord[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            userId: String(data.userId || uid),
            userRole: (data.userRole as AccountRole) || 'USER',
            category: (data.category as ProductFeedbackCategory) || 'GENERAL',
            rating: typeof data.rating === 'number' ? data.rating : undefined,
            subject: String(data.subject || ''),
            message: String(data.message || ''),
            pagePath: typeof data.pagePath === 'string' ? data.pagePath : undefined,
            status: 'NEW' as const,
            isDemo: false,
            createdAt: toIso(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      cb(items);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('productFeedback listener error:', err);
    }
  );
}
