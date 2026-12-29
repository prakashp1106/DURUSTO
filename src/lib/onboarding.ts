import type { AccountRole, ProfessionalProfile, ProfessionalVerificationStatus, UserProfile } from '../types';

export type OnboardingStage =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'VERIFICATION_PENDING'
  | 'MORE_INFORMATION_REQUIRED'
  | 'APPROVED'
  | 'ACTIVE'
  | 'REJECTED';

export interface RoleMismatchInfo {
  storedRole: AccountRole;
  intendedRole: AccountRole;
  message: string;
}

export interface CustomerOnboardingDraft {
  displayName: string;
  mobile: string;
  preferredLanguage: string;
  preferredLocality: string;
  termsAccepted: boolean;
}

export interface ProfessionalApplicationDraft {
  displayName: string;
  legalName: string;
  mobile: string;
  residentialAddress: string;
  licenseRef?: string;
  locality: string;
  primaryCategory: string;
  subcategories: string[];
  skills: string[];
  yearsExperience: number;
  visitCharge: number;
  workingDays: string[];
  workingHours: string;
  description: string;
  termsAccepted: boolean;
}

export function isValidIndianMobile(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits);
  if (digits.length === 12 && digits.startsWith('91')) return /^91[6-9]\d{9}$/.test(digits);
  return false;
}

/**
 * Derives whether a live Google-authenticated Customer has completed persistent
 * DURUSTO onboarding. Strictly checks persisted profile fields and authoritative
 * Terms acceptance status — Google sign-in alone NEVER satisfies onboarding.
 */
export function isCustomerOnboardingComplete(
  profile: UserProfile | null,
  termsStatus: string
): boolean {
  if (!profile || profile.isDemo) return true;
  if (profile.role === 'ADMIN') return true;
  const hasName = profile.displayName.trim().length >= 2;
  const hasMobile = isValidIndianMobile(profile.mobile || '');
  const hasLocality = (profile.preferredLocality || '').trim().length >= 3;
  const termsOk = termsStatus === 'ACCEPTED';
  return hasName && hasMobile && hasLocality && termsOk;
}

/**
 * Maps existing Firestore ProfessionalVerificationStatus values onto canonical
 * Mission 03.4 lifecycle stages without altering existing Firestore security rules.
 */
export function mapVerificationStatusToStage(
  status: ProfessionalVerificationStatus | string,
  isEligible = false
): OnboardingStage {
  if (isEligible && status === 'Fully Eligible') return 'ACTIVE';
  switch (status) {
    case 'Registration Incomplete':
      return 'DRAFT';
    case 'Documents Submitted':
      return 'SUBMITTED';
    case 'Verification Pending':
      return 'VERIFICATION_PENDING';
    case 'Reverification Required':
      return 'MORE_INFORMATION_REQUIRED';
    case 'Identity Verified':
    case 'Address Verified':
    case 'Professional Eligibility Checked':
    case 'Police Certificate Checked':
      return 'APPROVED';
    case 'Fully Eligible':
      return isEligible ? 'ACTIVE' : 'APPROVED';
    case 'Verification Rejected':
    case 'Temporarily Suspended':
    case 'Deactivated':
      return 'REJECTED';
    default:
      return 'DRAFT';
  }
}

export function getOnboardingStageMeta(stage: OnboardingStage): {
  label: string;
  tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  description: string;
} {
  switch (stage) {
    case 'DRAFT':
      return {
        label: 'Draft — Incomplete',
        tone: 'neutral',
        description: 'Complete all required professional details and submit your application for verification review.',
      };
    case 'SUBMITTED':
      return {
        label: 'Submitted',
        tone: 'info',
        description: 'Your application has been saved to your account. It is queued for verification review.',
      };
    case 'VERIFICATION_PENDING':
      return {
        label: 'Verification Pending',
        tone: 'warning',
        description: 'Our review team must confirm your details before your profile becomes eligible for customer requests.',
      };
    case 'MORE_INFORMATION_REQUIRED':
      return {
        label: 'More Information Required',
        tone: 'warning',
        description: 'Please review the note from our verification team, update the requested details, and resubmit.',
      };
    case 'APPROVED':
      return {
        label: 'Review Approved (Activating)',
        tone: 'success',
        description: 'Key verification steps passed. Full eligibility unlocks once all checks are finalized.',
      };
    case 'ACTIVE':
      return {
        label: 'Active & Eligible',
        tone: 'success',
        description: 'Your profile is verified and eligible to receive matching service requests.',
      };
    case 'REJECTED':
      return {
        label: 'Not Eligible / Restricted',
        tone: 'danger',
        description: 'This account is currently paused or not approved for new requests. Review support guidance for next steps.',
      };
  }
}

/**
 * Determines whether a live Service Professional should be routed to the persistent
 * Professional Onboarding / Application screen before accessing the full workspace.
 */
export function needsProfessionalOnboarding(
  pro: ProfessionalProfile | null,
  termsStatus: string
): boolean {
  if (!pro || pro.isDemo) return false;
  if (pro.verificationStatus === 'Registration Incomplete') return true;
  if (pro.verificationStatus === 'Reverification Required') return true;
  if (termsStatus !== 'ACCEPTED' && termsStatus !== 'LOADING') return true;
  return false;
}

/**
 * Detects if a returning Google account already belongs to a different DURUSTO role.
 * Never allows silent client-side role switching or privilege escalation.
 */
export function detectRoleMismatch(
  storedRole: AccountRole,
  intendedRole: AccountRole | null,
  isAuthorizedAdmin: boolean
): RoleMismatchInfo | null {
  if (!intendedRole) return null;
  if (intendedRole === 'ADMIN') {
    if (!isAuthorizedAdmin) {
      return {
        storedRole,
        intendedRole,
        message: 'This Google account is not authorized for Administrator access. Opened your existing account role instead.',
      };
    }
    return null;
  }
  if (storedRole === 'ADMIN' && isAuthorizedAdmin) return null;
  if (storedRole !== intendedRole) {
    const storedLabel = storedRole === 'SERVICE_PROFESSIONAL' ? 'Service Professional' : 'Customer';
    const intendedLabel = intendedRole === 'SERVICE_PROFESSIONAL' ? 'Service Professional' : 'Customer';
    return {
      storedRole,
      intendedRole,
      message: `This Google account is already registered as a ${storedLabel}. We opened your existing ${storedLabel} account instead of creating a duplicate ${intendedLabel} profile.`,
    };
  }
  return null;
}

export function validateCustomerOnboarding(
  draft: CustomerOnboardingDraft,
  requireTerms = true
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (draft.displayName.trim().length < 2 || draft.displayName.trim().length > 120) {
    errors.fullName = 'Please enter your full name (2 to 120 characters).';
  }
  if (!isValidIndianMobile(draft.mobile)) {
    errors.mobile = 'Enter a valid 10-digit Indian mobile number (for example: 9876543210).';
  }
  if (draft.preferredLocality.trim().length < 3 || draft.preferredLocality.trim() === 'Location not set') {
    errors.locality = 'Select or enter your preferred service locality.';
  }
  if (requireTerms && !draft.termsAccepted) {
    errors.termsAccepted = 'Please review and accept the Terms of Service and acknowledge the Privacy Policy.';
  }
  return errors;
}

export function validateProfessionalApplication(
  draft: ProfessionalApplicationDraft,
  requireTerms = true
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (draft.legalName.trim().length < 2 || draft.legalName.trim().length > 160) {
    errors.legalName = 'Enter your full legal name as on your official record.';
  }
  if (!isValidIndianMobile(draft.mobile)) {
    errors.mobile = 'Enter a valid 10-digit Indian mobile number (for example: 9876543210).';
  }
  if (draft.locality.trim().length < 3 || draft.locality.trim() === 'Location not set') {
    errors.locality = 'Select your primary operating locality on the search or map picker.';
  }
  if (draft.residentialAddress.trim().length < 8 || draft.residentialAddress.trim().length > 400) {
    errors.residentialAddress = 'Enter your complete private residential address (8 to 400 characters).';
  }
  if (!draft.primaryCategory.trim()) {
    errors.primaryCategory = 'Select a primary service category.';
  }
  if (!Array.isArray(draft.subcategories) || draft.subcategories.length === 0) {
    errors.selectedSubs = 'Select at least one qualified subcategory.';
  }
  if (!Number.isFinite(draft.yearsExperience) || draft.yearsExperience < 0 || draft.yearsExperience > 60) {
    errors.yearsExperience = 'Years of experience must be between 0 and 60.';
  }
  if (!Number.isFinite(draft.visitCharge) || draft.visitCharge < 0 || draft.visitCharge > 50000) {
    errors.visitCharge = 'Visit charge must be between ₹0 and ₹50,000.';
  }
  if (!Array.isArray(draft.workingDays) || draft.workingDays.length === 0) {
    errors.workingDays = 'Select at least one working day.';
  }
  if (draft.description.trim().length > 1000) {
    errors.description = 'Description must be 1,000 characters or fewer.';
  }
  if (requireTerms && !draft.termsAccepted) {
    errors.termsAccepted = 'Please review and accept the Terms of Service to submit your application.';
  }
  return errors;
}

/**
 * Allowed client-driven professional verification transitions mirroring firestore.rules.
 * Strictly forbids clients from self-approving, setting Fully Eligible, or clearing rejection/suspension.
 */
export function isClientProStatusTransitionAllowed(
  currentStatus: ProfessionalVerificationStatus,
  nextStatus: ProfessionalVerificationStatus,
  isCurrentlyEligible: boolean
): boolean {
  if (currentStatus === nextStatus) return true;
  if (isCurrentlyEligible) return false;
  const fromAllowed: ProfessionalVerificationStatus[] = [
    'Registration Incomplete',
    'Documents Submitted',
    'Reverification Required',
  ];
  const toAllowed: ProfessionalVerificationStatus[] = [
    'Documents Submitted',
    'Verification Pending',
  ];
  return fromAllowed.includes(currentStatus) && toAllowed.includes(nextStatus);
}
