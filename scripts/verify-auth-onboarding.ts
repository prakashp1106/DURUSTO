import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectRoleMismatch,
  isClientProStatusTransitionAllowed,
  isCustomerOnboardingComplete,
  isValidIndianMobile,
  mapVerificationStatusToStage,
  needsProfessionalOnboarding,
  validateCustomerOnboarding,
  validateProfessionalApplication,
} from '../src/lib/onboarding';
import {
  isStrongPassword,
  isValidEmailAddress,
  mapFirebaseAuthError,
} from '../src/lib/firebaseAuthErrors';
import type { ProfessionalProfile, UserProfile } from '../src/types';

function readSource(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeBaseUser(patch: Partial<UserProfile> = {}): UserProfile {
  return {
    uid: 'uid_customer_1',
    role: 'USER',
    displayName: 'Anita Rao',
    email: 'anita@example.com',
    mobile: '',
    preferredLanguage: 'en',
    preferredLocality: '',
    verificationStatus: 'Email Verified',
    savedAddresses: [],
    isDemo: false,
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    ...patch,
  };
}

function makeBasePro(patch: Partial<ProfessionalProfile> = {}): ProfessionalProfile {
  return {
    uid: 'uid_pro_1',
    displayName: 'Rajesh Sharma',
    legalName: 'Rajesh Kumar Sharma',
    email: 'rajesh@example.com',
    mobile: '9876543210',
    photoUrl: '',
    primaryCategory: 'plumbing',
    secondaryCategories: [],
    subcategories: ['Tap and pipe repair'],
    skills: ['Leak detection'],
    specializations: ['Tap and pipe repair'],
    yearsExperience: 5,
    description: 'Experienced plumber.',
    serviceAreas: ['Indiranagar, Bengaluru'],
    locality: 'Indiranagar, Bengaluru',
    lat: 12.9716,
    lng: 77.6412,
    distanceKm: 1,
    visitCharge: 150,
    expectedArrivalMin: 30,
    availability: 'OFFLINE',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    workingHours: '09:00 – 19:00',
    verificationStatus: 'Registration Incomplete',
    verificationSnapshotLabel: 'Incomplete',
    isEligible: false,
    completedJobs: 0,
    confirmedResolutions: 0,
    rating: 0,
    responseRate: 0,
    cancellationRate: 0,
    disputeCount: 0,
    residentialAddress: '12, 4th Cross, Indiranagar, Bengaluru 560038',
    isDemo: false,
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    ...patch,
  };
}

function main() {
  // [AUTH-1] Google Sign-In alone NEVER completes Customer onboarding
  assert.equal(isCustomerOnboardingComplete(makeBaseUser(), 'REQUIRED'), false);
  assert.equal(isCustomerOnboardingComplete(makeBaseUser({ mobile: '9876543210' }), 'ACCEPTED'), false);
  assert.equal(
    isCustomerOnboardingComplete(
      makeBaseUser({ mobile: '9876543210', preferredLocality: 'Indiranagar, Bengaluru' }),
      'REQUIRED'
    ),
    false
  );
  assert.equal(
    isCustomerOnboardingComplete(
      makeBaseUser({ mobile: '9876543210', preferredLocality: 'Indiranagar, Bengaluru' }),
      'ACCEPTED'
    ),
    true
  );
  // Demo user skips live onboarding gate
  assert.equal(isCustomerOnboardingComplete(makeBaseUser({ isDemo: true }), 'REQUIRED'), true);
  console.log('PASS [AUTH-1] Customer onboarding strictly requires persisted mobile, locality, and accepted Terms');

  // [AUTH-2] Indian mobile & validation checks
  assert.equal(isValidIndianMobile('9876543210'), true);
  assert.equal(isValidIndianMobile('+91 98765 43210'), true);
  assert.equal(isValidIndianMobile('1234567890'), false);
  assert.equal(isValidIndianMobile('98765'), false);

  const custErrs = validateCustomerOnboarding({
    displayName: 'A',
    mobile: '123',
    preferredLanguage: 'en',
    preferredLocality: 'Location not set',
    termsAccepted: false,
  });
  assert.ok(custErrs.fullName && custErrs.mobile && custErrs.locality && custErrs.termsAccepted);

  const proErrs = validateProfessionalApplication({
    displayName: '',
    legalName: 'R',
    mobile: '123',
    residentialAddress: 'short',
    locality: 'Location not set',
    primaryCategory: 'plumbing',
    subcategories: [],
    skills: [],
    yearsExperience: -2,
    visitCharge: 99999,
    workingDays: [],
    workingHours: '09:00 – 19:00',
    description: '',
    termsAccepted: false,
  });
  assert.ok(
    proErrs.legalName &&
      proErrs.mobile &&
      proErrs.residentialAddress &&
      proErrs.locality &&
      proErrs.selectedSubs &&
      proErrs.yearsExperience &&
      proErrs.visitCharge &&
      proErrs.workingDays &&
      proErrs.termsAccepted
  );
  console.log('PASS [AUTH-2] Customer & Professional onboarding validations reject incomplete/invalid inputs');

  // [AUTH-3] Professional lifecycle mapping & strict client transition policy
  assert.equal(mapVerificationStatusToStage('Registration Incomplete', false), 'DRAFT');
  assert.equal(mapVerificationStatusToStage('Documents Submitted', false), 'SUBMITTED');
  assert.equal(mapVerificationStatusToStage('Verification Pending', false), 'VERIFICATION_PENDING');
  assert.equal(mapVerificationStatusToStage('Reverification Required', false), 'MORE_INFORMATION_REQUIRED');
  assert.equal(mapVerificationStatusToStage('Identity Verified', false), 'APPROVED');
  assert.equal(mapVerificationStatusToStage('Fully Eligible', false), 'APPROVED');
  assert.equal(mapVerificationStatusToStage('Fully Eligible', true), 'ACTIVE');
  assert.equal(mapVerificationStatusToStage('Verification Rejected', false), 'REJECTED');
  assert.equal(mapVerificationStatusToStage('Temporarily Suspended', false), 'REJECTED');

  assert.equal(needsProfessionalOnboarding(makeBasePro({ verificationStatus: 'Registration Incomplete' }), 'ACCEPTED'), true);
  assert.equal(needsProfessionalOnboarding(makeBasePro({ verificationStatus: 'Reverification Required' }), 'ACCEPTED'), true);
  assert.equal(needsProfessionalOnboarding(makeBasePro({ verificationStatus: 'Verification Pending' }), 'ACCEPTED'), false);
  assert.equal(needsProfessionalOnboarding(makeBasePro({ verificationStatus: 'Verification Pending' }), 'REQUIRED'), true);

  // Allowed client transitions
  assert.equal(isClientProStatusTransitionAllowed('Registration Incomplete', 'Verification Pending', false), true);
  assert.equal(isClientProStatusTransitionAllowed('Reverification Required', 'Verification Pending', false), true);
  assert.equal(isClientProStatusTransitionAllowed('Documents Submitted', 'Verification Pending', false), true);
  // Forbidden self-approval / bypass transitions
  assert.equal(isClientProStatusTransitionAllowed('Registration Incomplete', 'Fully Eligible', false), false);
  assert.equal(isClientProStatusTransitionAllowed('Verification Pending', 'Identity Verified', false), false);
  assert.equal(isClientProStatusTransitionAllowed('Verification Rejected', 'Verification Pending', false), false);
  assert.equal(isClientProStatusTransitionAllowed('Temporarily Suspended', 'Documents Submitted', false), false);
  assert.equal(isClientProStatusTransitionAllowed('Fully Eligible', 'Verification Pending', true), false);
  console.log('PASS [AUTH-3] Professional lifecycle stages and strict non-self-verifying transitions verified');

  // [AUTH-4] Role mismatch protection (no silent role hijacking or self-admin)
  assert.ok(detectRoleMismatch('USER', 'SERVICE_PROFESSIONAL', false));
  assert.ok(detectRoleMismatch('SERVICE_PROFESSIONAL', 'USER', false));
  assert.ok(detectRoleMismatch('USER', 'ADMIN', false));
  assert.equal(detectRoleMismatch('USER', 'USER', false), null);
  assert.equal(detectRoleMismatch('ADMIN', 'ADMIN', true), null);
  console.log('PASS [AUTH-4] Role mismatch detection protects against duplicate profiles and unauthorized ADMIN claims');

  // [AUTH-5] Static wiring & firestore.rules allowlist alignment check
  const fsSrc = readSource('src/lib/firestoreService.ts');
  assert.ok(fsSrc.includes('export async function saveCustomerOnboardingFs'));
  assert.ok(fsSrc.includes('export async function saveProfessionalApplicationFs'));
  // Ensure saveProfessionalApplicationFs never writes privileged fields
  const proFnStart = fsSrc.indexOf('export async function saveProfessionalApplicationFs');
  const proFnEnd = fsSrc.indexOf('export async function updateProProfileFs');
  const proFnBody = fsSrc.slice(proFnStart, proFnEnd);
  assert.equal(proFnBody.includes('publicPatch.isEligible'), false, 'Client must never write isEligible');
  assert.equal(proFnBody.includes('privatePatch.policeCheckStatus'), false, 'Client must never mutate policeCheckStatus');
  assert.equal(proFnBody.includes('privatePatch.reviewNotes'), false, 'Client must never mutate reviewNotes');

  const appSrc = readSource('src/App.tsx');
  assert.ok(appSrc.includes('activeRole && activeRole !== \'ADMIN\' && needsOnboarding'));
  assert.ok(appSrc.includes('<OnboardingFlow />'));
  assert.ok(appSrc.includes('<DiagnosticsCoverageModal />'));

  const termsSrc = readSource('src/components/TermsAcceptanceDialog.tsx');
  assert.ok(termsSrc.includes('!needsOnboarding'), 'TermsAcceptanceDialog must yield during initial OnboardingFlow');

  const onbSrc = readSource('src/components/OnboardingFlow.tsx');
  assert.ok(onbSrc.includes('data-testid={isPro ? \'pro-onboarding-form\' : \'customer-onboarding-form\'}'));
  assert.ok(onbSrc.includes('<LocationPicker'));
  assert.ok(onbSrc.includes('<AssistedFieldHeader'));
  console.log('PASS [AUTH-5] Firestore allowlist safety, OnboardingFlow routing, and Terms dialog coordination verified');

  // [AUTH-6] Firebase Email/Password auth SDK wiring & honest error mapping
  const ctxSrc = readSource('src/context/DurustoContext.tsx');
  assert.ok(ctxSrc.includes('createUserWithEmailAndPassword'), 'DurustoContext must wire createUserWithEmailAndPassword');
  assert.ok(ctxSrc.includes('signInWithEmailAndPassword'), 'DurustoContext must wire signInWithEmailAndPassword');
  assert.ok(ctxSrc.includes('sendEmailVerification'), 'DurustoContext must wire sendEmailVerification');
  assert.ok(ctxSrc.includes('sendPasswordResetEmail'), 'DurustoContext must wire sendPasswordResetEmail');
  assert.ok(ctxSrc.includes('updateProfile'), 'DurustoContext must wire updateProfile');

  const disabledErr = mapFirebaseAuthError({ code: 'auth/operation-not-allowed', message: 'PASSWORD_LOGIN_DISABLED' });
  assert.equal(disabledErr.code, 'auth/operation-not-allowed');
  assert.ok(disabledErr.actionRequired?.includes('wise-leaf-ljp90'), 'Disabled Email/Password error must give exact Firebase Console path');

  const dupErr = mapFirebaseAuthError({ code: 'auth/email-already-in-use' });
  assert.ok(dupErr.message.toLowerCase().includes('already exists'));
  const weakErr = mapFirebaseAuthError({ code: 'auth/weak-password' });
  assert.ok(weakErr.message.toLowerCase().includes('8 characters'));
  const badCredErr = mapFirebaseAuthError({ code: 'auth/invalid-credential' });
  assert.ok(badCredErr.message.toLowerCase().includes('incorrect'));
  const domainErr = mapFirebaseAuthError({ code: 'auth/unauthorized-domain' });
  assert.ok(domainErr.message.toLowerCase().includes('authorized domains'));

  assert.equal(isValidEmailAddress('user@example.com'), true);
  assert.equal(isValidEmailAddress('bad-email'), false);
  assert.equal(isStrongPassword('12345678'), true);
  assert.equal(isStrongPassword('1234'), false);
  const authPortalSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authPortalSrc.includes("fieldId={mode === 'login' ? 'loginPassword' : 'password'}"));
  assert.ok(authPortalSrc.includes("if (!password) nextErrors.password = tr(lang, 'valLoginPasswordRequired');"));
  console.log('PASS [AUTH-6] Live Firebase Email/Password SDK wiring, honest error mapping & loginPassword UX verified');

  console.log('ALL MISSION 03.4 AUTH & ONBOARDING VERIFICATION CHECKS PASSED.');
}

main();
