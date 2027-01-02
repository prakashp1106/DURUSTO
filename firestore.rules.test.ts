/**
 * DURUSTO Firestore Security, Concurrency & Mutual Agreement Verification Suite
 *
 * Requires Java JRE 11+ and `@firebase/rules-unit-testing`:
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestoreSdk } from 'firebase-admin/firestore';
import {
  acceptRequestProvisionally,
  cancelScheduledBooking,
  confirmScheduledBooking,
  createFirestoreSchedulingStore,
  createSlotProposal,
  respondToSlotProposal,
  setTestSchedulingStore,
} from './server/scheduling';
import { createFirestoreAdminDataStore } from './server/adminControlCentre';
import { addDaysToDateString, getLocalDateString } from './src/lib/scheduling';

const PROJECT_ID = 'durusto-rules-test';
const LEGACY_EMAIL_ONLY_ADDRESS = 'legacy-email-only@example.com';

const RULES_EVAL_ERROR_RE =
  /evaluation error|expression limit|maximum evaluation|too many expressions|evaluation limit|null value error|undefined on object|function not found|index out of bounds|type mismatch|cannot parse|unable to evaluate|runtime error|invalid argument/i;

function getAssertionLocation(): string {
  const stack = new Error().stack?.split('\n') ?? [];
  const frame = stack.find(
    (line) =>
      line.includes('firestore.rules.test.ts') &&
      !line.includes('getAssertionLocation') &&
      !line.includes('assertFails') &&
      !line.includes('assertAllowed')
  );
  return frame ? frame.trim() : 'unknown location';
}

/**
 * Strict wrapper around `@firebase/rules-unit-testing`'s `assertSucceeds`.
 * Ensures failures report the exact test label and operation diagnostics.
 */
async function assertAllowed<T>(promise: Promise<T>, label?: string): Promise<T> {
  const loc = label || getAssertionLocation();
  try {
    return await assertSucceeds(promise);
  } catch (err: unknown) {
    const code = String((err as { code?: unknown })?.code ?? '');
    const msg = err instanceof Error ? err.message : String(err);
    assert.fail(`[${loc}] Expected operation to succeed, but failed (${code}): ${msg}`);
  }
}

/**
 * Strict replacement for `@firebase/rules-unit-testing`'s `assertFails`.
 * Fails loudly if Firestore returns a rules evaluation or 1,000-expression-limit
 * error instead of a genuine `permission-denied` policy rejection.
 */
async function assertFails<T>(promise: Promise<T>, label?: string): Promise<void> {
  const loc = label || getAssertionLocation();
  try {
    await promise;
  } catch (err: unknown) {
    const code = String((err as { code?: unknown })?.code ?? '');
    const msg = err instanceof Error ? err.message : String(err);
    if (RULES_EVAL_ERROR_RE.test(msg)) {
      assert.fail(`[${loc}] Expected clean permission-denied, got rules evaluation/expression error (${code}): ${msg}`);
    }
    assert.equal(
      code,
      'permission-denied',
      `[${loc}] Expected error code 'permission-denied', got '${code}': ${msg}`
    );
    return;
  }
  assert.fail(`[${loc}] Expected operation to fail with 'permission-denied', but it succeeded.`);
}

async function main() {
  const rules = fs.readFileSync('./firestore.rules', 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  try {
    // Seed baseline fixtures with rules disabled
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'user_a'), {
        uid: 'user_a', role: 'USER', displayName: 'User A', preferredLanguage: 'en',
        verificationStatus: 'Email Verified', createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'users', 'user_b'), {
        uid: 'user_b', role: 'USER', displayName: 'User B', preferredLanguage: 'en',
        verificationStatus: 'Email Verified', createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'users', 'pro_1'), {
        uid: 'pro_1', role: 'SERVICE_PROFESSIONAL', displayName: 'Pro One', preferredLanguage: 'en',
        verificationStatus: 'Email Verified', createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'users', 'pro_2'), {
        uid: 'pro_2', role: 'SERVICE_PROFESSIONAL', displayName: 'Pro Two', preferredLanguage: 'en',
        verificationStatus: 'Email Verified', createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'users', 'user_a', 'private', 'info'), {
        uid: 'user_a', email: 'a@example.com', mobile: '+91 90000 00001', updatedAt: new Date(),
      });
      await setDoc(doc(db, 'professionals', 'pro_1'), {
        uid: 'pro_1', displayName: 'Pro One', primaryCategory: 'plumbing', locality: 'Indiranagar',
        visitCharge: 150, availability: 'AVAILABLE', verificationStatus: 'Fully Eligible', isEligible: true, updatedAt: new Date(),
      });
      await setDoc(doc(db, 'professionals', 'pro_2'), {
        uid: 'pro_2', displayName: 'Pro Two', primaryCategory: 'plumbing', locality: 'Indiranagar',
        visitCharge: 180, availability: 'AVAILABLE', verificationStatus: 'Fully Eligible', isEligible: true, updatedAt: new Date(),
      });
      await setDoc(doc(db, 'professionals', 'pro_unverified'), {
        uid: 'pro_unverified', displayName: 'Pro Unverified', primaryCategory: 'plumbing', locality: 'Indiranagar',
        visitCharge: 150, availability: 'OFFLINE', verificationStatus: 'Registration Incomplete', isEligible: false, updatedAt: new Date(),
      });
      await setDoc(doc(db, 'professionals', 'pro_1', 'private', 'verification'), {
        uid: 'pro_1', legalName: 'Pro One Legal', residentialAddress: 'Secret Home Address',
        policeCheckStatus: 'CLEARED', documents: [], updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_1'), {
        id: 'req_1', repairId: 'REP-1001', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_1', assignedProName: 'Pro One', categoryId: 'plumbing',
        problemText: 'Tap leaking', status: 'MUTUAL_AGREEMENT_PENDING',
        agreementVersion: 1, userAgreedVersion: 0, proAgreedVersion: 1,
        invitedProIds: ['pro_1', 'pro_2'], createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_1', 'agreements', 'v1'), {
        version: 1, proposedBy: 'pro_1', proposedByRole: 'SERVICE_PROFESSIONAL',
        visitCharge: 150, inspectionTerms: 'Inspection only', initialEstimate: 0, expectedArrival: '30m',
        userConfirmed: false, proConfirmed: true, createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_1', 'private', 'address'), {
        fullAddress: 'Flat 302, Private Lane, Indiranagar', updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_1', 'messages', 'msg_1'), {
        id: 'msg_1', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
        body: 'Private message', createdAt: new Date(),
      });
      // Seed an /admins/{uid} record for a non-admin account to prove rules do NOT trust it
      await setDoc(doc(db, 'admins', 'spoof_admin_doc_uid'), {
        uid: 'spoof_admin_doc_uid', role: 'ADMIN', createdAt: new Date(),
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true }).firestore();
    const userB = testEnv.authenticatedContext('user_b', { email: 'b@example.com', email_verified: true }).firestore();
    const unverifiedUser = testEnv.authenticatedContext('user_unverified', { email: 'unverified@example.com', email_verified: false }).firestore();
    const pro1 = testEnv.authenticatedContext('pro_1', { email: 'p1@example.com', email_verified: true }).firestore();
    const pro2 = testEnv.authenticatedContext('pro_2', { email: 'p2@example.com', email_verified: true }).firestore();
    const proUnv = testEnv.authenticatedContext('pro_unverified', { email: 'p3@example.com', email_verified: true }).firestore();
    // Positive admin contexts: ONLY server-issued custom claims (`admin: true` or `developer: true`)
    const admin = testEnv.authenticatedContext('admin_uid', {
      admin: true, email: 'claim-admin@example.com', email_verified: true,
    }).firestore();
    const developerAdmin = testEnv.authenticatedContext('dev_admin_uid', {
      developer: true, email: 'dev-claim@example.com', email_verified: true,
    }).firestore();
    const adminClaim = testEnv.authenticatedContext('admin_claim_uid', {
      admin: true, email: 'claim-admin-unv@example.com', email_verified: false,
    }).firestore();
    const adminClaimOnly = testEnv.authenticatedContext('admin_claim_only_uid', {
      admin: true,
    }).firestore();
    const developerClaimOnly = testEnv.authenticatedContext('dev_claim_only_uid', {
      developer: true,
    }).firestore();

    // Negative non-admin contexts: email-only, mixed-case email, unverified email, missing claims,
    // boolean false claims, string "true" claims, and forged /admins/{uid} document without claim.
    const emailOnlyUser = testEnv.authenticatedContext('email_only_uid', {
      email: LEGACY_EMAIL_ONLY_ADDRESS, email_verified: true,
    }).firestore();
    const emailOnlyMixedCaseUser = testEnv.authenticatedContext('email_only_mixed_uid', {
      email: 'Legacy-Email-Only@EXAMPLE.COM', email_verified: true,
    }).firestore();
    const emailOnlyUnverifiedUser = testEnv.authenticatedContext('email_only_unverified_uid', {
      email: LEGACY_EMAIL_ONLY_ADDRESS, email_verified: false,
    }).firestore();
    const missingFieldsUser = testEnv.authenticatedContext('missing_fields_uid', {}).firestore();
    const falseAdminClaimUser = testEnv.authenticatedContext('false_admin_uid', {
      email: 'false-admin@example.com', email_verified: true, admin: false,
    }).firestore();
    const falseDeveloperClaimUser = testEnv.authenticatedContext('false_dev_uid', {
      email: 'false-dev@example.com', email_verified: true, developer: false,
    }).firestore();
    const stringAdminClaimUser = testEnv.authenticatedContext('string_admin_uid', {
      email: 'str-admin@example.com', email_verified: true, admin: 'true' as unknown as boolean,
    }).firestore();
    const stringDeveloperClaimUser = testEnv.authenticatedContext('string_dev_uid', {
      email: 'str-dev@example.com', email_verified: true, developer: 'true' as unknown as boolean,
    }).firestore();
    const spoofAdminDocUser = testEnv.authenticatedContext('spoof_admin_doc_uid', {
      email: 'spoof@example.com', email_verified: true,
    }).firestore();

    // 1. User-to-user isolation, owner-only access & custom-claim-only admin auth matrix
    await assertFails(getDoc(doc(userB, 'users', 'user_a')), 'userB get users/user_a denied');
    await assertFails(getDoc(doc(userB, 'users', 'user_a', 'private', 'info')), 'userB get users/user_a/private/info denied');
    await assertAllowed(getDoc(doc(userA, 'users', 'user_a')), 'owner userA get users/user_a');
    await assertAllowed(getDoc(doc(userA, 'users', 'user_a', 'private', 'info')), 'owner userA get users/user_a/private/info');

    // Custom-claim admins (`admin: true` and `developer: true`) succeed with verified, unverified, or omitted email
    await assertAllowed(getDoc(doc(admin, 'users', 'user_a')), 'admin:true get users/user_a');
    await assertAllowed(getDoc(doc(admin, 'admins', 'spoof_admin_doc_uid')), 'admin:true get admins/spoof_admin_doc_uid');
    await assertAllowed(getDoc(doc(developerAdmin, 'users', 'user_a')), 'developer:true get users/user_a');
    await assertAllowed(getDoc(doc(developerAdmin, 'admins', 'spoof_admin_doc_uid')), 'developer:true get admins/spoof_admin_doc_uid');
    await assertAllowed(getDoc(doc(developerAdmin, 'professionals', 'pro_1', 'private', 'verification')), 'developer:true get pro verification');
    await assertAllowed(getDoc(doc(adminClaim, 'users', 'user_a')), 'admin:true unverified email get users/user_a');
    await assertAllowed(getDoc(doc(adminClaim, 'professionals', 'pro_1', 'private', 'verification')), 'admin:true unverified email get pro verification');
    await assertAllowed(getDoc(doc(adminClaimOnly, 'users', 'user_a')), 'admin:true claim-only get users/user_a');
    await assertAllowed(getDoc(doc(adminClaimOnly, 'professionals', 'pro_1', 'private', 'verification')), 'admin:true claim-only get pro verification');
    await assertAllowed(getDoc(doc(developerClaimOnly, 'users', 'user_a')), 'developer:true claim-only get users/user_a');
    await assertAllowed(getDoc(doc(developerClaimOnly, 'professionals', 'pro_1', 'private', 'verification')), 'developer:true claim-only get pro verification');

    // Negative cases MUST return genuine permission-denied (never rules evaluation errors)
    await assertFails(getDoc(doc(emailOnlyUser, 'users', 'user_a')), 'email-only matching address get users/user_a denied');
    await assertFails(getDoc(doc(emailOnlyUser, 'admins', 'spoof_admin_doc_uid')), 'email-only matching address get admins/spoof_admin_doc_uid denied');
    await assertFails(getDoc(doc(emailOnlyMixedCaseUser, 'users', 'user_a')), 'mixed-case email-only get users/user_a denied');
    await assertFails(getDoc(doc(emailOnlyMixedCaseUser, 'admins', 'spoof_admin_doc_uid')), 'mixed-case email-only get admins/spoof_admin_doc_uid denied');
    await assertFails(getDoc(doc(emailOnlyUnverifiedUser, 'users', 'user_a')), 'unverified email-only get users/user_a denied');
    await assertFails(getDoc(doc(emailOnlyUnverifiedUser, 'admins', 'spoof_admin_doc_uid')), 'unverified email-only get admins/spoof_admin_doc_uid denied');
    await assertFails(getDoc(doc(missingFieldsUser, 'users', 'user_a')), 'missing token claims get users/user_a denied');
    await assertFails(getDoc(doc(missingFieldsUser, 'admins', 'spoof_admin_doc_uid')), 'missing token claims get admins/spoof_admin_doc_uid denied');
    await assertFails(setDoc(doc(missingFieldsUser, 'users', 'missing_fields_uid', 'private', 'info'), {
      uid: 'missing_fields_uid', email: '', updatedAt: serverTimestamp(),
    }), 'missing email_verified private/info create denied cleanly');
    await assertFails(getDoc(doc(falseAdminClaimUser, 'users', 'user_a')), 'admin:false claim get users/user_a denied');
    await assertFails(getDoc(doc(falseDeveloperClaimUser, 'users', 'user_a')), 'developer:false claim get users/user_a denied');
    await assertFails(getDoc(doc(stringAdminClaimUser, 'users', 'user_a')), 'admin:"true" string claim get users/user_a denied');
    await assertFails(getDoc(doc(stringDeveloperClaimUser, 'users', 'user_a')), 'developer:"true" string claim get users/user_a denied');
    await assertFails(getDoc(doc(spoofAdminDocUser, 'users', 'user_a')), 'forged /admins/{uid} doc without claim denied users/user_a');
    await assertFails(getDocs(collection(spoofAdminDocUser, 'admins')), 'forged /admins/{uid} doc without claim denied list /admins');
    await assertAllowed(getDoc(doc(spoofAdminDocUser, 'admins', 'spoof_admin_doc_uid')), 'owner reads own admins/{uid} doc only');
    console.log('PASS [1] User-to-user isolation, owner-only access, custom-claim-only admin/developer parity & negative denials');

    // 2. Pro-to-pro verification document isolation + spoof protection
    await assertFails(getDoc(doc(pro2, 'professionals', 'pro_1', 'private', 'verification')), 'pro2 get pro_1 verification denied');
    await assertAllowed(getDoc(doc(pro1, 'professionals', 'pro_1', 'private', 'verification')), 'owner pro1 get own verification');
    await assertAllowed(getDoc(doc(admin, 'professionals', 'pro_1', 'private', 'verification')), 'admin:true get pro_1 verification');
    await assertAllowed(getDoc(doc(developerAdmin, 'professionals', 'pro_1', 'private', 'verification')), 'developer:true get pro_1 verification');
    await assertFails(setDoc(doc(proUnv, 'professionals', 'pro_unverified', 'private', 'verification'), {
      uid: 'pro_unverified', legalName: 'Spoof', policeCheckStatus: 'CLEARED', updatedAt: new Date(),
    }), 'proUnv spoofed CLEARED policeCheckStatus denied');

    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_1')));

    // 3. Exact customer address isolation (hidden pre-CONFIRMED, visible post-CONFIRMED to assigned pro only)
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'private', 'address')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_1', 'private', 'address')));
    await assertSucceeds(getDoc(doc(userA, 'serviceRequests', 'req_1', 'private', 'address')));
    console.log('PASS [2-3] Pro verification doc isolation & pre-CONFIRMED private address protection');

    // 4. Private conversation access, sender spoofing & SYSTEM message spoofing prevention
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_spoof'), {
      id: 'msg_spoof', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Spoofed message', createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_1', 'messages', 'msg_sys_user'), {
      id: 'msg_sys_user', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Spoofed refund approval', createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_sys_pro'), {
      id: 'msg_sys_pro', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Spoofed OTP bypass', createdAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_1', 'messages', 'msg_user_ok'), {
      id: 'msg_user_ok', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Legitimate customer message', createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_pro_ok'), {
      id: 'msg_pro_ok', senderId: 'pro_1', senderName: 'Pro One', senderRole: 'SERVICE_PROFESSIONAL',
      body: 'Legitimate pro message', createdAt: serverTimestamp(),
    }));
    await assertAllowed(setDoc(doc(admin, 'serviceRequests', 'req_1', 'messages', 'msg_sys_admin'), {
      id: 'msg_sys_admin', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Trusted admin system notice', createdAt: serverTimestamp(),
    }), 'admin:true create SYSTEM message');
    await assertAllowed(setDoc(doc(developerAdmin, 'serviceRequests', 'req_1', 'messages', 'msg_sys_dev_admin'), {
      id: 'msg_sys_dev_admin', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Trusted developer-admin system notice', createdAt: serverTimestamp(),
    }), 'developer:true create SYSTEM message');
    console.log('PASS [4] Private chat isolation, SYSTEM message spoofing blocked & legitimate/custom-claim admin messages allowed');

    // 5. Role escalation, self-eligibility, notification scoping & Admin-only protections
    await assertFails(updateDoc(doc(userA, 'users', 'user_a'), { role: 'ADMIN', updatedAt: new Date() }));
    await assertFails(updateDoc(doc(proUnv, 'professionals', 'pro_unverified'), {
      isEligible: true, verificationStatus: 'Fully Eligible', updatedAt: new Date(),
    }));
    await assertSucceeds(updateDoc(doc(proUnv, 'professionals', 'pro_unverified'), {
      verificationStatus: 'Documents Submitted', updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userA, 'auditLogs', 'log_1')));
    await assertFails(setDoc(doc(userA, 'auditLogs', 'log_fake_admin'), {
      id: 'log_fake_admin', actorId: 'user_a', actorRole: 'ADMIN', action: 'FAKE',
      targetType: 'USER', targetId: 'user_a', summary: 'Spoof', createdAt: new Date(),
    }));
    // Notification spoofing checks: arbitrary recipients, ADMIN target, standalone pro spam, unverified target
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_fake'), {
      id: 'ntf_fake', recipientId: 'admin_uid', recipientRole: 'ADMIN', title: 'Spam',
      body: 'Fake', read: false, createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_to_user_b'), {
      id: 'ntf_to_user_b', recipientId: 'user_b', recipientRole: 'USER', title: 'Spam',
      body: 'Arbitrary user notification', read: false, createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_to_pro_standalone'), {
      id: 'ntf_to_pro_standalone', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL', title: 'Spam',
      body: 'No pending invite batch', read: false, createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_dispatch_req_1_pro_unverified'), {
      id: 'ntf_dispatch_req_1_pro_unverified', recipientId: 'pro_unverified', recipientRole: 'SERVICE_PROFESSIONAL',
      refId: 'req_1', title: 'Spam', body: 'Unverified recipient', read: false, createdAt: new Date(),
    }));
    await assertAllowed(setDoc(doc(admin, 'notifications', 'ntf_admin_verify_pro1'), {
      id: 'ntf_admin_verify_pro1', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
      title: 'Verification status: Fully Eligible', body: 'Admin approved.', read: false, createdAt: serverTimestamp(),
    }), 'admin:true create verification notification');
    await assertAllowed(setDoc(doc(developerAdmin, 'notifications', 'ntf_dev_admin_verify_pro1'), {
      id: 'ntf_dev_admin_verify_pro1', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
      title: 'Verification status: Reviewed', body: 'Developer admin reviewed.', read: false, createdAt: serverTimestamp(),
    }), 'developer:true create verification notification');
    console.log('PASS [5] Role escalation blocked, unauthorized notifications blocked & custom-claim admin notifications allowed');

    // 6. Invalid booking transitions & unauthorized agreement forgery
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: new Date(), // missing mutual agreement
    }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'IN_PROGRESS', updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      version: 2, proposedBy: 'pro_1', proposedByRole: 'SERVICE_PROFESSIONAL',
      visitCharge: 200, inspectionTerms: 'Terms', initialEstimate: 0, expectedArrival: '30m',
      userConfirmed: true, proConfirmed: true, createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro2, 'serviceRequests', 'req_1', 'agreements', 'v1'), {
      proConfirmed: true, updatedAt: new Date(),
    }));

    // 7. Mutual agreement versioning: edit invalidates prior confirmation -> historical version locks
    const proposeV2 = writeBatch(userA);
    proposeV2.set(doc(userA, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      version: 2, proposedBy: 'user_a', proposedByRole: 'USER',
      visitCharge: 120, inspectionTerms: 'Countered visit charge', initialEstimate: 0, expectedArrival: '45m',
      materialPartsTerms: 'Original parts only', additionalConditions: 'Call before arrival',
      userConfirmed: true, proConfirmed: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    proposeV2.update(doc(userA, 'serviceRequests', 'req_1'), {
      agreementVersion: 2, userAgreedVersion: 2, proAgreedVersion: 0,
      visitCharge: 120, status: 'MUTUAL_AGREEMENT_PENDING', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(proposeV2.commit());
    // Historical v1 must now be immutable to non-admin
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1', 'agreements', 'v1'), {
      userConfirmed: true, updatedAt: new Date(),
    }));
    // Pro records agreement v2 confirmation WITHOUT directly setting status: CONFIRMED (server-only)
    const confirmV2 = writeBatch(pro1);
    confirmV2.update(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      proConfirmed: true, updatedAt: serverTimestamp(),
    });
    confirmV2.update(doc(pro1, 'serviceRequests', 'req_1'), {
      proAgreedVersion: 2, status: 'MUTUAL_AGREEMENT_PENDING', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(confirmV2.commit());
    // Direct client CONFIRMED & MUTUAL_SLOT_ACCEPTED bypasses MUST fail for customer, pro, and admin web client
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(admin, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: serverTimestamp(),
    }), 'admin:true direct CONFIRMED bypass blocked');
    await assertFails(updateDoc(doc(developerAdmin, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: serverTimestamp(),
    }), 'developer:true direct CONFIRMED bypass blocked');
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: new Date(),
    }));
    // Address MUST remain locked while status is still pre-CONFIRMED
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    // Trusted server Admin SDK confirms booking (bypasses rules only inside server scheduling tx)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'serviceRequests', 'req_1'), {
        status: 'CONFIRMED', updatedAt: new Date(),
      });
    });
    // Mission 04: Direct professional read on private/address MUST remain denied even after CONFIRMED.
    // Assigned professionals retrieve addresses solely via POST /api/address/requests/:requestId/disclose.
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'private', 'address')));
    // Cannot flip confirmed back to false
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      proConfirmed: false, updatedAt: new Date(),
    }));
    // Assigned pro must be able to advance a CONFIRMED booking through the state machine
    await assertSucceeds(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'PROVIDER_ARRIVED', updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    console.log('PASS [6-7] Invalid transitions & direct client CONFIRMED bypass blocked, agreement v1->v2 locking, direct pro private/address read denied & PROVIDER_ARRIVED transition');

    // 8. REAL CONCURRENT ACCEPTANCE TRANSACTION TEST (two eligible pros race simultaneously)
    const dispatch = writeBatch(userA);
    dispatch.set(doc(userA, 'serviceRequests', 'req_race'), {
      id: 'req_race', repairId: 'REP-RACE-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Urgent pipe burst',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, userAgreedVersion: 0, proAgreedVersion: 0,
      invitedProIds: ['pro_1', 'pro_2'], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    dispatch.set(doc(userA, 'serviceRequests', 'req_race', 'invitations', 'pro_1'), {
      proId: 'pro_1', requestId: 'req_race', userId: 'user_a', proName: 'Pro One',
      visitCharge: 150, status: 'PENDING', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    dispatch.set(doc(userA, 'serviceRequests', 'req_race', 'invitations', 'pro_2'), {
      proId: 'pro_2', requestId: 'req_race', userId: 'user_a', proName: 'Pro Two',
      visitCharge: 180, status: 'PENDING', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    dispatch.set(doc(userA, 'notifications', 'ntf_dispatch_req_race_pro_1'), {
      id: 'ntf_dispatch_req_race_pro_1', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
      refId: 'req_race', title: 'New eligible service request', body: 'Urgent pipe burst',
      read: false, createdAt: serverTimestamp(),
    });
    dispatch.set(doc(userA, 'notifications', 'ntf_dispatch_req_race_pro_2'), {
      id: 'ntf_dispatch_req_race_pro_2', recipientId: 'pro_2', recipientRole: 'SERVICE_PROFESSIONAL',
      refId: 'req_race', title: 'New eligible service request', body: 'Urgent pipe burst',
      read: false, createdAt: serverTimestamp(),
    });
    await assertSucceeds(dispatch.commit());

    // Duplicate/non-deterministic notification ID for the same request must fail
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_spam_dup_pro1'), {
      id: 'ntf_spam_dup_pro1', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
      refId: 'req_race', title: 'Spam duplicate', body: 'Arbitrary ID',
      read: false, createdAt: new Date(),
    }));

    const raceAccept = (client: typeof pro1, pid: string, name: string, charge: number) =>
      runTransaction(client, async (tx) => {
        const reqRef = doc(client, 'serviceRequests', 'req_race');
        const invRef = doc(client, 'serviceRequests', 'req_race', 'invitations', pid);
        const [reqSnap, invSnap] = await Promise.all([tx.get(reqRef), tx.get(invRef)]);
        if (!reqSnap.exists() || reqSnap.data().assignedProId !== null) throw new Error('ALREADY_ASSIGNED');
        if (!invSnap.exists() || invSnap.data().status !== 'PENDING') throw new Error('INVITATION_CLOSED');
        tx.update(reqRef, {
          assignedProId: pid, assignedProName: name, visitCharge: charge,
          status: 'MUTUAL_AGREEMENT_PENDING', agreementVersion: 1, proAgreedVersion: 1, userAgreedVersion: 0,
          updatedAt: serverTimestamp(),
        });
        tx.update(invRef, { status: 'ACCEPTED', updatedAt: serverTimestamp() });
        tx.set(doc(client, 'serviceRequests', 'req_race', 'agreements', 'v1'), {
          version: 1, proposedBy: pid, proposedByRole: 'SERVICE_PROFESSIONAL',
          visitCharge: charge, inspectionTerms: 'Initial inspection', initialEstimate: 0, expectedArrival: '30m',
          userConfirmed: false, proConfirmed: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
      });

    const results = await Promise.allSettled([
      raceAccept(pro1, 'pro_1', 'Pro One', 150),
      raceAccept(pro2, 'pro_2', 'Pro Two', 180),
    ]);
    const wins = results.filter((r) => r.status === 'fulfilled');
    const losses = results.filter((r) => r.status === 'rejected');
    if (wins.length !== 1 || losses.length !== 1) {
      console.error('RACE_ACCEPT_DIAGNOSTICS', results.map((result, index) => ({
        proId: index === 0 ? 'pro_1' : 'pro_2',
        status: result.status,
        reason: result.status === 'rejected'
          ? (result.reason instanceof Error ? { name: result.reason.name, message: result.reason.message, code: (result.reason as { code?: string }).code } : String(result.reason))
          : null,
      })));
    }
    assert.equal(wins.length, 1, 'Exactly one eligible pro must win the race');
    assert.equal(losses.length, 1, 'Exactly one eligible pro must be rejected');
    console.log('PASS [8] Batched dispatch notifications succeeded, duplicate notification ID blocked & atomic first-pro acceptance race passed');

    // 9. Repair Card ownership & relational validation
    await assertFails(setDoc(doc(userB, 'repairCards', 'card_cross_user'), {
      id: 'card_cross_user', requestId: 'req_1', userId: 'user_b', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userB, 'repairCards', 'card_forged_owner'), {
      id: 'card_forged_owner', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_missing_req'), {
      id: 'card_missing_req', requestId: 'req_does_not_exist', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_wrong_pro'), {
      id: 'card_wrong_pro', requestId: 'req_1', userId: 'user_a', proId: 'pro_2',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_wrong_cat'), {
      id: 'card_wrong_cat', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'electrical', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'repairCards', 'card_by_pro'), {
      id: 'card_by_pro', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'repairCards', 'card_valid_1'), {
      id: 'card_valid_1', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'repairCards', 'card_valid_1'), {
      requestId: 'req_race', updatedAt: new Date(),
    }));
    console.log('PASS [9] Repair Card ownership/relational checks (cross-user, forged owner, missing req, wrong pro, wrong cat, pro create, immutable link blocked; valid create allowed)');

    // 10. Admin governance check
    await assertAllowed(updateDoc(doc(admin, 'professionals', 'pro_unverified'), {
      isEligible: true, verificationStatus: 'Fully Eligible', updatedAt: serverTimestamp(),
    }), 'admin:true update pro_unverified eligibility');
    console.log('PASS [10] Custom-claim admin governance update succeeded');

    // 11. Mappls location validation & private coordinate isolation
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 99, lng: 77.64, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 12.97, lng: 200, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 0, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 8, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 15, updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 150, updatedAt: new Date(),
    }));
    await assertSucceeds(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 12.9716, lng: 77.6412, city: 'Bengaluru', state: 'Karnataka',
      postalCode: '560038', eLoc: 'MMI001', serviceRadiusKm: 7,
      formattedAddress: 'Indiranagar, Bengaluru', locationUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    // Customer can save structured coordinates + eLoc inside private/address, while invalid coords fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_race', 'private', 'address'), {
      fullAddress: 'Flat 401, Indiranagar', latitude: -95, longitude: 77.64, updatedAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_race', 'private', 'address'), {
      fullAddress: 'Flat 401, 100 Feet Rd, Indiranagar',
      landmark: 'Near Metro',
      latitude: 12.9784,
      longitude: 77.6408,
      locality: 'Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      eLoc: 'MMI002',
      updatedAt: serverTimestamp(),
    }));
    // Unrelated pro & pre-CONFIRMED assigned pro still cannot read private/address coordinates
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_race', 'private', 'address')));
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_race', 'private', 'address')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_race', 'private', 'address')));
    await assertSucceeds(getDoc(doc(userA, 'serviceRequests', 'req_race', 'private', 'address')));
    console.log('PASS [11] Mappls coordinate/radius bounds enforced & private address coordinates locked pre-CONFIRMED');

    // 12. Evidence authorization/immutability & complaint/appeal isolation
    await assertFails(setDoc(doc(pro2, 'serviceRequests', 'req_1', 'evidence', 'ev_unauth'), {
      id: 'ev_unauth', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_2',
      mediaType: 'video', storageProvider: 'LOCAL_PREVIEW_ONLY', createdAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_before_1'), {
      id: 'ev_before_1', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'video', fileName: 'before.mp4', storageProvider: 'LOCAL_PREVIEW_ONLY',
      durationSec: 35, createdAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(userA, 'serviceRequests', 'req_1', 'evidence', 'ev_before_1')));
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'evidence', 'ev_before_1')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_1', 'evidence', 'ev_before_1')));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_before_1'), {
      mediaType: 'skipped',
    }));
    // Complaints: non-admin cannot pre-fill adminNotes; assigned pro can respond once
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_spoof'), {
      id: 'cmp_spoof', requestId: 'req_1', raisedBy: 'user_a', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Billing issue', adminNotes: 'Fake admin verdict',
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'complaints', 'cmp_ok'), {
      id: 'cmp_ok', requestId: 'req_1', raisedBy: 'user_a', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Delayed arrival', details: 'Arrived 2 hours late.',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userB, 'complaints', 'cmp_ok')));
    await assertFails(getDoc(doc(pro2, 'complaints', 'cmp_ok')));
    await assertSucceeds(updateDoc(doc(pro1, 'complaints', 'cmp_ok'), {
      status: 'PRO_RESPONDED', proResponse: 'Apologize for the delay due to traffic.',
      updatedAt: serverTimestamp(),
    }));
    console.log('PASS [12] Evidence access/immutability & complaint/appeal isolation enforced');

    // 13. India compliance collections: consentRecords, privacyRequests, incidentRegisters, dataRetentionRuns
    await assertSucceeds(setDoc(doc(userA, 'consentRecords', 'cns_1'), {
      id: 'cns_1', userId: 'user_a', purposeId: 'AI_PROBLEM_CLASSIFICATION',
      granted: true, noticeVersion: '2026-12-v1', source: 'PRIVACY_CENTER', recordedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userB, 'consentRecords', 'cns_1')));
    await assertFails(updateDoc(doc(userA, 'consentRecords', 'cns_1'), { granted: false }));
    await assertFails(setDoc(doc(userB, 'consentRecords', 'cns_spoof'), {
      id: 'cns_spoof', userId: 'user_a', purposeId: 'MARKETING_COMMUNICATIONS',
      granted: true, noticeVersion: '2026-12-v1', source: 'PRIVACY_CENTER', recordedAt: new Date(),
    }));
    await assertAllowed(getDoc(doc(admin, 'consentRecords', 'cns_1')), 'admin:true get consentRecords/cns_1');
    await assertAllowed(getDoc(doc(developerAdmin, 'consentRecords', 'cns_1')), 'developer:true get consentRecords/cns_1');

    // Privacy requests: owner creates RECEIVED only; cannot forge responseNote or COMPLETED
    await assertFails(setDoc(doc(userA, 'privacyRequests', 'prv_spoof'), {
      id: 'prv_spoof', userId: 'user_a', userRole: 'USER', requestType: 'ERASURE', status: 'COMPLETED',
      subject: 'Fake completion', details: 'Testing spoof', responseNote: 'Forged',
      acknowledgementDueAt: '2026-12-25T00:00:00Z', resolutionDueAt: '2027-01-22T00:00:00Z',
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'privacyRequests', 'prv_1'), {
      id: 'prv_1', userId: 'user_a', userRole: 'USER', requestType: 'DATA_EXPORT', status: 'RECEIVED',
      subject: 'Export my data', details: 'DPDP access request',
      acknowledgementDueAt: '2026-12-25T00:00:00Z', resolutionDueAt: '2027-01-22T00:00:00Z',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userB, 'privacyRequests', 'prv_1')));
    await assertFails(updateDoc(doc(userA, 'privacyRequests', 'prv_1'), {
      status: 'COMPLETED', responseNote: 'Self-completed', updatedAt: new Date(),
    }));
    await assertAllowed(updateDoc(doc(admin, 'privacyRequests', 'prv_1'), {
      status: 'ACKNOWLEDGED', responseNote: 'Acknowledged within 48h SLA.', updatedAt: serverTimestamp(),
    }), 'admin:true acknowledge privacyRequests/prv_1');
    await assertAllowed(updateDoc(doc(developerAdmin, 'privacyRequests', 'prv_1'), {
      status: 'IN_REVIEW', responseNote: 'Under review by developer admin.', updatedAt: serverTimestamp(),
    }), 'developer:true review privacyRequests/prv_1');

    // Incident registers & data retention runs: strictly ADMIN-ONLY
    await assertFails(setDoc(doc(userA, 'incidentRegisters', 'inc_spoof'), {
      id: 'inc_spoof', title: 'Unauthorized incident', framework: 'CERT_IN_CYBER', severity: 'HIGH',
      category: 'Test', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
      certInRequired: true, dpdpBreachRequired: false, containmentSummary: 'x', evidencePreserved: true,
      createdBy: 'user_a', createdAt: new Date(), updatedAt: new Date(),
    }), 'userA create incidentRegisters denied');
    await assertAllowed(setDoc(doc(admin, 'incidentRegisters', 'inc_1'), {
      id: 'inc_1', title: 'Drill CERT-In + DPDP test', framework: 'DUAL_TRACK', severity: 'MEDIUM',
      category: 'Drill', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
      certInRequired: true, certInDueAt: '2026-12-23T12:00:00Z',
      dpdpBreachRequired: true, dpdpInitialNoticeStatus: 'PENDING', dpdpDetailedDueAt: '2026-12-26T06:00:00Z',
      containmentSummary: 'Tabletop exercise.', evidencePreserved: true,
      createdBy: 'admin_uid', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }), 'admin:true create incidentRegisters/inc_1');
    await assertAllowed(setDoc(doc(developerAdmin, 'incidentRegisters', 'inc_dev_1'), {
      id: 'inc_dev_1', title: 'Developer admin drill test', framework: 'CERT_IN_CYBER', severity: 'LOW',
      category: 'Drill', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
      certInRequired: false, dpdpBreachRequired: false,
      containmentSummary: 'Developer claim verification.', evidencePreserved: true,
      createdBy: 'dev_admin_uid', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }), 'developer:true create incidentRegisters/inc_dev_1');
    await assertFails(getDoc(doc(userA, 'incidentRegisters', 'inc_1')), 'userA get incidentRegisters/inc_1 denied');
    await assertFails(getDoc(doc(pro1, 'incidentRegisters', 'inc_1')), 'pro1 get incidentRegisters/inc_1 denied');
    await assertAllowed(setDoc(doc(admin, 'dataRetentionRuns', 'ret_1'), {
      id: 'ret_1', runMode: 'DRY_RUN', scope: 'test', evaluatedCount: 2,
      eligibleForAnonymisation: 1, heldForLegalException: 1, summary: 'Dry run',
      executedBy: 'admin_uid', createdAt: serverTimestamp(),
    }), 'admin:true create dataRetentionRuns/ret_1');
    await assertAllowed(setDoc(doc(developerAdmin, 'dataRetentionRuns', 'ret_dev_1'), {
      id: 'ret_dev_1', runMode: 'DRY_RUN', scope: 'dev_test', evaluatedCount: 1,
      eligibleForAnonymisation: 0, heldForLegalException: 1, summary: 'Developer claim dry run',
      executedBy: 'dev_admin_uid', createdAt: serverTimestamp(),
    }), 'developer:true create dataRetentionRuns/ret_dev_1');
    await assertFails(getDoc(doc(userA, 'dataRetentionRuns', 'ret_1')), 'userA get dataRetentionRuns/ret_1 denied');
    await assertFails(updateDoc(doc(admin, 'dataRetentionRuns', 'ret_1'), { summary: 'Tampered' }), 'dataRetentionRuns immutable for admin:true');
    await assertFails(updateDoc(doc(developerAdmin, 'dataRetentionRuns', 'ret_1'), { summary: 'Tampered' }), 'dataRetentionRuns immutable for developer:true');
    console.log('PASS [13] Compliance collections (consent, privacyRequests, incidentRegisters, retentionRuns) locked down');

    // 14. Counterparty agreement spoof, role forgery, path/version mismatch & unsafe evidence URLs
    // On req_race (agreementVersion: 1, proAgreedVersion: 1, userAgreedVersion: 0):
    // Pro cannot spoof userAgreedVersion to 1 without customer consent
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_race'), {
      userAgreedVersion: 1, updatedAt: new Date(),
    }));
    // Customer proposes v2 (resets proAgreedVersion to 0)
    const spoofBaseV2 = writeBatch(userA);
    spoofBaseV2.set(doc(userA, 'serviceRequests', 'req_race', 'agreements', 'v2'), {
      version: 2, proposedBy: 'user_a', proposedByRole: 'USER',
      visitCharge: 140, inspectionTerms: 'Negotiation v2', initialEstimate: 0, expectedArrival: '35m',
      userConfirmed: true, proConfirmed: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    spoofBaseV2.update(doc(userA, 'serviceRequests', 'req_race'), {
      agreementVersion: 2, userAgreedVersion: 2, proAgreedVersion: 0,
      visitCharge: 140, status: 'MUTUAL_AGREEMENT_PENDING', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(spoofBaseV2.commit());
    // Customer cannot spoof proAgreedVersion to 2 while agreementVersion stays 2
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_race'), {
      proAgreedVersion: 2, updatedAt: new Date(),
    }));
    // Customer cannot forge proposedByRole: SERVICE_PROFESSIONAL on agreement create
    const roleForge = writeBatch(userA);
    roleForge.update(doc(userA, 'serviceRequests', 'req_race'), {
      agreementVersion: 3, userAgreedVersion: 3, proAgreedVersion: 0, updatedAt: serverTimestamp(),
    });
    roleForge.set(doc(userA, 'serviceRequests', 'req_race', 'agreements', 'v3'), {
      version: 3, proposedBy: 'user_a', proposedByRole: 'SERVICE_PROFESSIONAL',
      visitCharge: 100, inspectionTerms: 'Forged pro role', initialEstimate: 0, expectedArrival: '15m',
      userConfirmed: false, proConfirmed: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await assertFails(roleForge.commit());
    // Path/version mismatch (doc v99 with version: 3) must fail
    const mismatchVer = writeBatch(userA);
    mismatchVer.update(doc(userA, 'serviceRequests', 'req_race'), {
      agreementVersion: 3, userAgreedVersion: 3, proAgreedVersion: 0, updatedAt: serverTimestamp(),
    });
    mismatchVer.set(doc(userA, 'serviceRequests', 'req_race', 'agreements', 'v99'), {
      version: 3, proposedBy: 'user_a', proposedByRole: 'USER',
      visitCharge: 100, inspectionTerms: 'Mismatched path', initialEstimate: 0, expectedArrival: '15m',
      userConfirmed: true, proConfirmed: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await assertFails(mismatchVer.commit());
    // Unsafe evidence URL schemes (javascript:, http://) must fail
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_xss'), {
      id: 'ev_xss', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'photo', storageProvider: 'CLOUDINARY', url: 'javascript:alert(1)',
      createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_http'), {
      id: 'ev_http', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'photo', storageProvider: 'CLOUDINARY', url: 'http://insecure.example.com/a.jpg',
      createdAt: new Date(),
    }));
    console.log('PASS [14] Counterparty agreement spoofing, role forgery, path/version mismatch & unsafe evidence URLs blocked');

    // 15. Root-level hardening: complaint forgery, role-separated transitions, live OTP write locks & create-time sensitive fields
    // Complaint against uninvolved pro or nonexistent request must fail
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_wrong_pro'), {
      id: 'cmp_wrong_pro', requestId: 'req_1', raisedBy: 'user_a', againstProId: 'pro_2',
      status: 'OPEN', reason: 'Wrong pro spoof', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userB, 'complaints', 'cmp_outsider'), {
      id: 'cmp_outsider', requestId: 'req_1', raisedBy: 'user_b', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Outsider complaint', createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_missing_req'), {
      id: 'cmp_missing_req', requestId: 'req_does_not_exist', raisedBy: 'user_a', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Nonexistent booking', createdAt: new Date(), updatedAt: new Date(),
    }));
    // Pre-populating OTP or payment/price fields on serviceRequest create must fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_prefill_otp'), {
      id: 'req_prefill_otp', repairId: 'REP-PRE-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Leaky valve',
      status: 'SUBMITTED', agreementVersion: 0, startOtp: '1234',
      createdAt: new Date(), updatedAt: new Date(),
    }));
    // Non-demo live booking: neither customer nor assigned pro may write startOtp/completionOtp
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      startOtp: '9999', updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      completionOtp: '9999', updatedAt: new Date(),
    }));
    // Customer cannot mark pro execution statuses (test actual transitions, not a no-op write on already PROVIDER_ARRIVED req_1)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'serviceRequests', 'req_confirmed_guard'), {
        id: 'req_confirmed_guard', repairId: 'REP-CG-1', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_1', assignedProName: 'Pro One', categoryId: 'plumbing',
        problemText: 'Valve replacement', status: 'CONFIRMED',
        agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
        invitedProIds: ['pro_1'], createdAt: new Date(), updatedAt: new Date(),
      });
    });
    // Unauthorized customer transition CONFIRMED -> PROVIDER_ARRIVED MUST fail
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_confirmed_guard'), {
      status: 'PROVIDER_ARRIVED', updatedAt: new Date(),
    }));
    // Unauthorized customer transitions from PROVIDER_ARRIVED (req_1) -> START_OTP_VERIFIED / BEFORE_EVIDENCE_PENDING MUST fail
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'START_OTP_VERIFIED', updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'BEFORE_EVIDENCE_PENDING', updatedAt: new Date(),
    }));
    // Legitimate counterpart: assigned pro CAN transition CONFIRMED -> PROVIDER_ARRIVED
    await assertSucceeds(updateDoc(doc(pro1, 'serviceRequests', 'req_confirmed_guard'), {
      status: 'PROVIDER_ARRIVED', updatedAt: serverTimestamp(),
    }));
    // Unauthenticated client cannot read or update protected bookings
    const unauth = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauth, 'serviceRequests', 'req_1')));
    await assertFails(updateDoc(doc(unauth, 'serviceRequests', 'req_1'), {
      status: 'CANCELLED', updatedAt: new Date(),
    }));
    // Assigned pro cannot self-approve ESTIMATE_APPROVED
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'serviceRequests', 'req_est'), {
        id: 'req_est', repairId: 'REP-EST-1', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_1', assignedProName: 'Pro One', categoryId: 'plumbing',
        problemText: 'Motor repair', status: 'ESTIMATE_PENDING',
        agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
        invitedProIds: ['pro_1'], createdAt: new Date(), updatedAt: new Date(),
      });
    });
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_est'), {
      status: 'ESTIMATE_APPROVED', updatedAt: new Date(),
    }));
    await assertSucceeds(updateDoc(doc(userA, 'serviceRequests', 'req_est'), {
      status: 'ESTIMATE_APPROVED', updatedAt: serverTimestamp(),
    }));
    console.log('PASS [15] Complaint forgery, live OTP writes, pre-filled sensitive fields, unauth access & role-split transitions blocked');

    // 16. Mission 01 closures: isDemo create spoof, evidence bounds, terminal-status write locks, complaint null bypass, photoUrl & repairCard bounds
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_demo_spoof'), {
      id: 'req_demo_spoof', repairId: 'REP-SPOOF-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Spoofed demo flag',
      status: 'SUBMITTED', agreementVersion: 0, isDemo: true,
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_bad_type'), {
      id: 'ev_bad_type', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'executable', storageProvider: 'CLOUDINARY',
      createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_bad_provider'), {
      id: 'ev_bad_provider', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'video', storageProvider: 'UNKNOWN_BUCKET',
      createdAt: new Date(),
    }));
    // Assigned booking complaint with againstProId: null must fail
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_null_pro'), {
      id: 'cmp_null_pro', requestId: 'req_1', raisedBy: 'user_a', againstProId: null,
      status: 'OPEN', reason: 'Bypass assigned pro check', createdAt: new Date(), updatedAt: new Date(),
    }));
    // Unsafe photoUrl scheme on user profile must fail
    await assertFails(updateDoc(doc(userA, 'users', 'user_a'), {
      photoUrl: 'javascript:alert(1)', updatedAt: new Date(),
    }));
    // Oversized repairCard text field must fail
    await assertFails(setDoc(doc(userA, 'repairCards', 'REP-BIG-1'), {
      id: 'REP-BIG-1', requestId: 'req_1', userId: 'user_a', proId: 'pro_1', categoryId: 'plumbing',
      resolutionStatus: 'RESOLVED', problemText: 'x'.repeat(2500),
      createdAt: new Date(), updatedAt: new Date(),
    }));
    // Writes to messages, agreements, and evidence on terminal CLOSED booking must fail
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'serviceRequests', 'req_closed'), {
        id: 'req_closed', repairId: 'REP-CLOSED-1', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_1', assignedProName: 'Pro One', categoryId: 'plumbing',
        problemText: 'Closed job', status: 'CLOSED',
        agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
        invitedProIds: ['pro_1'], createdAt: new Date(), updatedAt: new Date(),
      });
    });
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_closed', 'messages', 'msg_after_close'), {
      id: 'msg_after_close', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Should be rejected on closed booking', createdAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_closed', 'evidence', 'ev_after_close'), {
      id: 'ev_after_close', repairId: 'REP-CLOSED-1', stage: 'AFTER', uploaderId: 'pro_1',
      mediaType: 'video', storageProvider: 'CLOUDINARY', createdAt: new Date(),
    }));
    console.log('PASS [16] isDemo spoof, evidence enum bounds, terminal-status write locks, complaint null bypass, photoUrl & repairCard bounds blocked');

    // 17. Trust, Verification Codes & Complaint Subcollections rules
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'verificationChallenges', 'vch_test_1'), {
        id: 'vch_test_1', requestId: 'req_1', repairId: 'REP-1001', purpose: 'START_SERVICE',
        customerUid: 'user_a', assignedProId: 'pro_1', prefix2: '42', status: 'ACTIVE',
      });
      await setDoc(doc(db, 'counters', 'complaints_2026'), { seq: 1, year: 2026 });
      await setDoc(doc(db, 'complaints', 'cmp_ok', 'messages', 'cm_pub'), {
        id: 'cm_pub', complaintId: 'cmp_ok', senderId: 'user_a', senderRole: 'USER',
        visibility: 'PARTICIPANTS', body: 'Participant visible note', createdAt: new Date(),
      });
      await setDoc(doc(db, 'complaints', 'cmp_ok', 'messages', 'cm_priv'), {
        id: 'cm_priv', complaintId: 'cmp_ok', senderId: 'admin_uid', senderRole: 'ADMIN',
        visibility: 'INTERNAL_ADMIN', body: 'Internal triage note', createdAt: new Date(),
      });
      await setDoc(doc(db, 'complaints', 'cmp_ok', 'evidence', 'cev_1'), {
        id: 'cev_1', complaintId: 'cmp_ok', uploaderId: 'user_a', uploaderRole: 'USER',
        fileName: 'photo.jpg', mediaType: 'image', createdAt: new Date(),
      });
    });
    // verificationChallenges & counters: deny ALL client reads/writes (even admin)
    await assertFails(getDoc(doc(userA, 'verificationChallenges', 'vch_test_1')));
    await assertFails(getDoc(doc(pro1, 'verificationChallenges', 'vch_test_1')));
    await assertFails(getDoc(doc(admin, 'verificationChallenges', 'vch_test_1')), 'verificationChallenges deny-all for admin:true');
    await assertFails(getDoc(doc(developerAdmin, 'verificationChallenges', 'vch_test_1')), 'verificationChallenges deny-all for developer:true');
    await assertFails(setDoc(doc(userA, 'verificationChallenges', 'vch_spoof'), { status: 'VERIFIED' }), 'verificationChallenges client write denied');
    await assertFails(getDoc(doc(admin, 'counters', 'complaints_2026')), 'counters deny-all for admin:true');
    await assertFails(getDoc(doc(developerAdmin, 'counters', 'complaints_2026')), 'counters deny-all for developer:true');
    await assertFails(setDoc(doc(userA, 'counters', 'complaints_2026'), { seq: 999 }), 'counters client write denied');
    // complaint messages: participants read PARTICIPANTS only, never INTERNAL_ADMIN; admin reads both; no client writes
    await assertAllowed(getDoc(doc(userA, 'complaints', 'cmp_ok', 'messages', 'cm_pub')), 'customer reads PARTICIPANTS complaint msg');
    await assertAllowed(getDoc(doc(pro1, 'complaints', 'cmp_ok', 'messages', 'cm_pub')), 'pro reads PARTICIPANTS complaint msg');
    await assertFails(getDoc(doc(userB, 'complaints', 'cmp_ok', 'messages', 'cm_pub')), 'unrelated userB denied PARTICIPANTS complaint msg');
    await assertFails(getDoc(doc(pro2, 'complaints', 'cmp_ok', 'messages', 'cm_pub')), 'unrelated pro2 denied PARTICIPANTS complaint msg');
    await assertFails(getDoc(doc(userA, 'complaints', 'cmp_ok', 'messages', 'cm_priv')), 'customer denied INTERNAL_ADMIN complaint msg');
    await assertFails(getDoc(doc(pro1, 'complaints', 'cmp_ok', 'messages', 'cm_priv')), 'pro denied INTERNAL_ADMIN complaint msg');
    await assertAllowed(getDoc(doc(admin, 'complaints', 'cmp_ok', 'messages', 'cm_priv')), 'admin:true reads INTERNAL_ADMIN complaint msg');
    await assertAllowed(getDoc(doc(developerAdmin, 'complaints', 'cmp_ok', 'messages', 'cm_priv')), 'developer:true reads INTERNAL_ADMIN complaint msg');
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_ok', 'messages', 'cm_write'), {
      id: 'cm_write', body: 'Direct write blocked', visibility: 'PARTICIPANTS',
    }));
    // complaint evidence: participants & admin read; unrelated denied; direct client write denied
    await assertSucceeds(getDoc(doc(userA, 'complaints', 'cmp_ok', 'evidence', 'cev_1')));
    await assertSucceeds(getDoc(doc(pro1, 'complaints', 'cmp_ok', 'evidence', 'cev_1')));
    await assertFails(getDoc(doc(userB, 'complaints', 'cmp_ok', 'evidence', 'cev_1')));
    await assertFails(getDoc(doc(pro2, 'complaints', 'cmp_ok', 'evidence', 'cev_1')));
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_ok', 'evidence', 'cev_write'), {
      id: 'cev_write', fileName: 'x.jpg', mediaType: 'image',
    }));
    // Server-schema complaint (explicit customerUid + assignedProId) & missing againstProId safety
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'complaints', 'cmp_srv'), {
        id: 'cmp_srv', requestId: 'req_1', raisedBy: 'user_a',
        customerUid: 'user_a', assignedProId: 'pro_1', againstProId: 'pro_1',
        status: 'OPEN', reason: 'Server-created complaint', createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'complaints', 'cmp_srv', 'messages', 'cm_srv_pub'), {
        id: 'cm_srv_pub', complaintId: 'cmp_srv', senderId: 'admin_uid', senderRole: 'ADMIN',
        visibility: 'PARTICIPANTS', body: 'Update', createdAt: new Date(),
      });
      await setDoc(doc(db, 'complaints', 'cmp_srv', 'messages', 'cm_srv_priv'), {
        id: 'cm_srv_priv', complaintId: 'cmp_srv', senderId: 'admin_uid', senderRole: 'ADMIN',
        visibility: 'INTERNAL_ADMIN', body: 'Internal', createdAt: new Date(),
      });
      await setDoc(doc(db, 'complaints', 'cmp_no_pro'), {
        id: 'cmp_no_pro', requestId: 'req_race', raisedBy: 'user_a',
        status: 'OPEN', reason: 'Unassigned complaint', createdAt: new Date(), updatedAt: new Date(),
      });
    });
    await assertSucceeds(getDoc(doc(userA, 'complaints', 'cmp_srv', 'messages', 'cm_srv_pub')));
    await assertSucceeds(getDoc(doc(pro1, 'complaints', 'cmp_srv', 'messages', 'cm_srv_pub')));
    await assertFails(getDoc(doc(pro2, 'complaints', 'cmp_srv', 'messages', 'cm_srv_pub')));
    await assertFails(getDoc(doc(userA, 'complaints', 'cmp_srv', 'messages', 'cm_srv_priv')));
    await assertFails(getDoc(doc(pro1, 'complaints', 'cmp_srv', 'messages', 'cm_srv_priv')));
    await assertFails(updateDoc(doc(pro1, 'complaints', 'cmp_no_pro'), {
      status: 'PRO_RESPONDED', proResponse: 'Should fail cleanly', updatedAt: new Date(),
    }));
    // booking evidence allows mediaType 'image'
    await assertSucceeds(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_image_ok'), {
      id: 'ev_image_ok', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'image', fileName: 'tap.jpg', storageProvider: 'LOCAL_PREVIEW_ONLY',
      createdAt: serverTimestamp(),
    }));
    console.log('PASS [17] verificationChallenges/counters deny-all, complaint subcollection scoping & evidence mediaType image verified');

    // 18. Phase 2 Milestone 1: Scheduling collections & address privacy across scheduling states
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'serviceRequests', 'req_sched'), {
        id: 'req_sched', repairId: 'REP-SCHED-1', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_1', assignedProName: 'Pro One', categoryId: 'plumbing',
        problemText: 'Scheduling privacy test', status: 'SLOT_NEGOTIATION',
        agreementVersion: 1, userAgreedVersion: 0, proAgreedVersion: 0, slotProposalVersion: 1,
        invitedProIds: ['pro_1'], createdAt: new Date(), updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_sched', 'private', 'address'), {
        fullAddress: 'Flat 402 Secret Lane', updatedAt: new Date(),
      });
      await setDoc(doc(db, 'serviceRequests', 'req_sched', 'slotProposals', 'sp_v1'), {
        id: 'sp_v1', requestId: 'req_sched', date: '2026-12-28', startTime: '10:00', endTime: '11:00',
        timezone: 'Asia/Kolkata', version: 1, status: 'PENDING',
      });
      await setDoc(doc(db, 'providerSlotLocks', 'lock_test_1'), {
        id: 'lock_test_1', proId: 'pro_1', requestId: 'req_sched',
        date: '2026-12-28', startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T05:30:00.000Z', status: 'LOCKED',
      });
    });
    // Exact customer address stays locked during SLOT_NEGOTIATION
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_sched', 'private', 'address')));
    // providerSlotLocks deny-all for all clients including admin
    await assertFails(getDoc(doc(userA, 'providerSlotLocks', 'lock_test_1')));
    await assertFails(getDoc(doc(pro1, 'providerSlotLocks', 'lock_test_1')));
    await assertFails(getDoc(doc(admin, 'providerSlotLocks', 'lock_test_1')), 'providerSlotLocks deny-all for admin:true');
    await assertFails(getDoc(doc(developerAdmin, 'providerSlotLocks', 'lock_test_1')), 'providerSlotLocks deny-all for developer:true');
    await assertFails(setDoc(doc(pro1, 'providerSlotLocks', 'lock_spoof'), { status: 'RELEASED' }));
    // slotProposals: participants & admin can read; strangers denied; ALL client writes denied
    await assertSucceeds(getDoc(doc(userA, 'serviceRequests', 'req_sched', 'slotProposals', 'sp_v1')));
    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_sched', 'slotProposals', 'sp_v1')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_sched', 'slotProposals', 'sp_v1')));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_sched', 'slotProposals', 'sp_spoof'), {
      id: 'sp_spoof', requestId: 'req_sched', status: 'ACCEPTED',
    }));
    // providerAvailability: ALL client writes denied (Admin-SDK-only via PUT /api/scheduling/availability); reads scoped
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'providerAvailability', 'pro_1'), {
        proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon', 'Tue', 'Wed'],
        startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: new Date(),
      });
    });
    await assertSucceeds(getDoc(doc(pro1, 'providerAvailability', 'pro_1')));
    await assertSucceeds(getDoc(doc(userA, 'providerAvailability', 'pro_1')));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon', 'Tue', 'Wed'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro2, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(admin, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }), 'providerAvailability write denied for admin:true');
    await assertFails(setDoc(doc(developerAdmin, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }), 'providerAvailability write denied for developer:true');
    console.log('PASS [18] Phase 2 Milestone 1 scheduling rules, slotLocks deny-all, slotProposals & providerAvailability server-write-only & address privacy verified');

    // 19. Milestone 1 Remediation: Forged scheduledSlot create, SLOT_PROPOSAL message forgery & providerAvailability hardening
    // Forged scheduledSlot on create MUST fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_forged_sched'), {
      id: 'req_forged_sched', repairId: 'REP-FS-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Forged scheduled slot',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      scheduledSlot: {
        date: '2026-12-28', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T05:30:00.000Z',
        version: 1, proposalId: 'sp_fake', status: 'CONFIRMED', userConfirmedVersion: 1, proConfirmedVersion: 1,
      },
      createdAt: new Date(), updatedAt: new Date(),
    }));
    // Non-zero slotProposalVersion on create MUST fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_forged_ver'), {
      id: 'req_forged_ver', repairId: 'REP-FV-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Forged version',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 5,
      createdAt: new Date(), updatedAt: new Date(),
    }));
    // Malformed requestedSlot (out-of-hours) on create MUST fail; valid requestedSlot succeeds
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_bad_slot'), {
      id: 'req_bad_slot', repairId: 'REP-BS-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Bad requested slot',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-12-28', startTime: '03:00', endTime: '04:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-27T21:30:00.000Z', endUtc: '2026-12-27T22:30:00.000Z',
      },
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_good_slot'), {
      id: 'req_good_slot', repairId: 'REP-GS-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Valid requested slot',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-12-28', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T05:30:00.000Z',
      },
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    // Forged SLOT_PROPOSAL messages MUST fail for customer, pro, and admin web client
    const forgedMsg = {
      id: 'msg_forged_sp', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Forged proposal', messageType: 'SLOT_PROPOSAL',
      slotProposal: {
        proposalId: 'sp_fake', requestId: 'req_sched', date: '2026-12-28',
        startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T05:30:00.000Z',
        proposedBy: 'user_a', proposedByName: 'User A', proposedByRole: 'USER',
        version: 1, status: 'PENDING',
      },
      createdAt: serverTimestamp(),
    };
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_sched', 'messages', 'msg_forged_sp'), forgedMsg));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_sched', 'messages', 'msg_forged_sp_p'), {
      ...forgedMsg, id: 'msg_forged_sp_p', senderId: 'pro_1', senderName: 'Pro One', senderRole: 'SERVICE_PROFESSIONAL',
      slotProposal: { ...forgedMsg.slotProposal, proposedBy: 'pro_1', proposedByRole: 'SERVICE_PROFESSIONAL' },
    }));
    await assertFails(setDoc(doc(admin, 'serviceRequests', 'req_sched', 'messages', 'msg_forged_sp_a'), {
      ...forgedMsg, id: 'msg_forged_sp_a', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
    }), 'SLOT_PROPOSAL message forgery denied for admin:true');
    await assertFails(setDoc(doc(developerAdmin, 'serviceRequests', 'req_sched', 'messages', 'msg_forged_sp_dev'), {
      ...forgedMsg, id: 'msg_forged_sp_dev', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
    }), 'SLOT_PROPOSAL message forgery denied for developer:true');
    // Regular TEXT message still allowed for participants
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_sched', 'messages', 'msg_text_ok'), {
      id: 'msg_text_ok', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Hello, can we do 10 AM?', messageType: 'TEXT', createdAt: serverTimestamp(),
    }));
    // Non-pro customer CANNOT write providerAvailability; invalid workingDays/blockedDates/blockedPeriods denied
    await assertFails(setDoc(doc(userA, 'providerAvailability', 'user_a'), {
      proId: 'user_a', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Funday'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: ['not-a-date'], blockedPeriods: [], updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [],
      blockedPeriods: [{ id: 'b1', date: '2026-12-28', startTime: '14:00', endTime: '13:00' }],
      updatedAt: new Date(),
    }));
    // Client writes to providerAvailability are strictly forbidden even for valid schemas
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon', 'Tue'],
      startHour: 9, endHour: 18, blockedDates: ['2026-12-30'],
      blockedPeriods: [{ id: 'b1', date: '2026-12-28', startTime: '13:00', endTime: '14:00', reason: 'Lunch' }],
      updatedAt: new Date(),
    }));
    console.log('PASS [19] Forged scheduledSlot/version create, SLOT_PROPOSAL message forgery & providerAvailability client-write deny verified');

    // 20. P0 #2 & P1 B Remediation: Direct client CANCELLED bypass on lock-holding states & strict slot/date rules
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const [id, status] of [
        ['req_lock_conf', 'CONFIRMED'],
        ['req_lock_arr', 'PROVIDER_ARRIVED'],
        ['req_lock_prog', 'IN_PROGRESS'],
        ['req_pre_conf', 'SENT_TO_PROVIDERS'],
      ] as const) {
        await setDoc(doc(db, 'serviceRequests', id), {
          id, repairId: `REP-${id}`, userId: 'user_a', userName: 'User A',
          assignedProId: status === 'SENT_TO_PROVIDERS' ? null : 'pro_1',
          assignedProName: status === 'SENT_TO_PROVIDERS' ? null : 'Pro One',
          categoryId: 'plumbing', problemText: 'Cancel bypass test', status,
          agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1, slotProposalVersion: 1,
          invitedProIds: ['pro_1'], createdAt: new Date(), updatedAt: new Date(),
        });
      }
    });
    // Customer, assigned pro, and admin web client CANNOT directly cancel CONFIRMED / PROVIDER_ARRIVED / IN_PROGRESS
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: new Date() }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: new Date() }));
    await assertFails(updateDoc(doc(admin, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }), 'admin:true direct CANCELLED on CONFIRMED booking denied');
    await assertFails(updateDoc(doc(developerAdmin, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }), 'developer:true direct CANCELLED on CONFIRMED booking denied');
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_lock_arr'), { status: 'CANCELLED', updatedAt: new Date() }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_lock_prog'), { status: 'CANCELLED', updatedAt: new Date() }));
    // Pre-confirmation cancellation still succeeds
    await assertSucceeds(updateDoc(doc(userA, 'serviceRequests', 'req_pre_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));

    // P1 B: Invalid calendar dates & multi-hour requestedSlot rejected on create
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_feb30'), {
      id: 'req_feb30', repairId: 'REP-F30', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Feb 30',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-02-30', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-02-30T04:30:00.000Z', endUtc: '2026-02-30T05:30:00.000Z',
      },
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_apr31'), {
      id: 'req_apr31', repairId: 'REP-A31', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Apr 31',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-04-31', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-04-30T04:30:00.000Z', endUtc: '2026-04-30T05:30:00.000Z',
      },
      createdAt: new Date(), updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_2hr_slot'), {
      id: 'req_2hr_slot', repairId: 'REP-2H', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: '2 hour window',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-12-28', startTime: '10:00', endTime: '12:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T06:30:00.000Z',
      },
      createdAt: new Date(), updatedAt: new Date(),
    }));
    console.log('PASS [20] P0 #2 & P1 B: Direct client CANCELLED on lock-holding states, Feb 30 / Apr 31 dates & multi-hour requestedSlot blocked');

    // 21. Critical Issue B: Strict Gregorian calendar-date validation (leap years, 30/31-day boundaries, year/month/day bounds, UTC ISO) + admin MUTUAL_SLOT_ACCEPTED block
    const validUtcPair = { startUtc: '2025-03-01T04:30:00.000Z', endUtc: '2025-03-01T05:30:00.000Z' };
    const makeDateReq = (id: string, date: string, utcPair = validUtcPair) => ({
      id, repairId: `REP-${id}`, userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: `Date rule check ${date}`,
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: { date, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata', ...utcPair },
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    // Invalid dates with VALID startUtc/endUtc prove isValidDateString(slot.date) itself rejects them
    const invalidDates = [
      '2025-02-29', // non-leap year
      '2026-02-29', // non-leap year
      '1900-02-29', // century non-leap year
      '2100-02-29', // century non-leap year
      '2025-02-30',
      '2024-02-30', // even in leap year
      '2025-02-31',
      '2025-04-31',
      '2025-06-31',
      '2025-09-31',
      '2025-11-31',
      '2025-00-15', // invalid month 00
      '2025-13-01', // invalid month 13
      '2025-01-00', // invalid day 00
      '2025-01-32', // invalid day 32
      '0000-01-01', // invalid year 0000
    ];
    for (let i = 0; i < invalidDates.length; i += 1) {
      const d = invalidDates[i];
      await assertFails(setDoc(doc(userA, 'serviceRequests', `req_inv_dt_${i}`), makeDateReq(`req_inv_dt_${i}`, d)));
    }
    // Valid leap-year, 30-day, 31-day, and year boundary dates MUST succeed
    const validDates: Array<[string, { startUtc: string; endUtc: string }]> = [
      ['2000-02-29', { startUtc: '2000-02-29T04:30:00.000Z', endUtc: '2000-02-29T05:30:00.000Z' }],
      ['2024-02-29', { startUtc: '2024-02-29T04:30:00.000Z', endUtc: '2024-02-29T05:30:00.000Z' }],
      ['2028-02-29', { startUtc: '2028-02-29T04:30:00.000Z', endUtc: '2028-02-29T05:30:00.000Z' }],
      ['2025-04-30', { startUtc: '2025-04-30T04:30:00.000Z', endUtc: '2025-04-30T05:30:00.000Z' }],
      ['2025-11-30', { startUtc: '2025-11-30T04:30:00.000Z', endUtc: '2025-11-30T05:30:00.000Z' }],
      ['2025-01-31', { startUtc: '2025-01-31T04:30:00.000Z', endUtc: '2025-01-31T05:30:00.000Z' }],
      ['2025-03-31', { startUtc: '2025-03-31T04:30:00.000Z', endUtc: '2025-03-31T05:30:00.000Z' }],
      ['2025-05-31', { startUtc: '2025-05-31T04:30:00.000Z', endUtc: '2025-05-31T05:30:00.000Z' }],
      ['2025-07-31', { startUtc: '2025-07-31T04:30:00.000Z', endUtc: '2025-07-31T05:30:00.000Z' }],
      ['2025-08-31', { startUtc: '2025-08-31T04:30:00.000Z', endUtc: '2025-08-31T05:30:00.000Z' }],
      ['2025-10-31', { startUtc: '2025-10-31T04:30:00.000Z', endUtc: '2025-10-31T05:30:00.000Z' }],
      ['2025-12-31', { startUtc: '2025-12-31T04:30:00.000Z', endUtc: '2025-12-31T05:30:00.000Z' }],
      ['0001-01-01', { startUtc: '0001-01-01T04:30:00.000Z', endUtc: '0001-01-01T05:30:00.000Z' }],
      ['9999-12-31', { startUtc: '9999-12-31T04:30:00.000Z', endUtc: '9999-12-31T05:30:00.000Z' }],
    ];
    for (let i = 0; i < validDates.length; i += 1) {
      const [d, utcPair] = validDates[i];
      await assertSucceeds(setDoc(doc(userA, 'serviceRequests', `req_val_dt_${i}`), makeDateReq(`req_val_dt_${i}`, d, utcPair)));
    }
    // Invalid date inside startUtc MUST also fail even when slot.date is valid
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_bad_utc_date'), makeDateReq('req_bad_utc_date', '2025-03-01', {
      startUtc: '2025-02-29T04:30:00.000Z',
      endUtc: '2025-03-01T05:30:00.000Z',
    })));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_bad_utc_time'), makeDateReq('req_bad_utc_time', '2025-03-01', {
      startUtc: '2025-03-01T25:00:00.000Z',
      endUtc: '2025-03-01T26:00:00.000Z',
    })));
    // Admin web client cannot directly transition booking to MUTUAL_SLOT_ACCEPTED either
    await assertFails(updateDoc(doc(admin, 'serviceRequests', 'req_sched'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: serverTimestamp(),
    }), 'admin:true direct MUTUAL_SLOT_ACCEPTED transition blocked');
    await assertFails(updateDoc(doc(developerAdmin, 'serviceRequests', 'req_sched'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: serverTimestamp(),
    }), 'developer:true direct MUTUAL_SLOT_ACCEPTED transition blocked');
    console.log('PASS [21] Strict leap-year/calendar-date/UTC-ISO validation & admin MUTUAL_SLOT_ACCEPTED block verified on Emulator');

    // 22. Critical Issue A: REAL Firestore Emulator Admin SDK transaction regression tests
    // Exercises actual server/scheduling.ts transactions via db.runTransaction() against the Firestore Emulator
    // (NOT a mock!), verifying zero read-after-write errors across accept, slot-change lock release, and cancel.
    const adminApp = initializeAdminApp({ projectId: PROJECT_ID }, 'durusto-rules-admin-test');
    const adminDb = getAdminFirestoreSdk(adminApp);
    try {
      setTestSchedulingStore(createFirestoreSchedulingStore(() => adminDb));

      const futureDay = addDaysToDateString(getLocalDateString(new Date(), 'Asia/Kolkata'), 3);
      const futureDay2 = addDaysToDateString(futureDay, 1);

      await adminDb.collection('professionals').doc('pro_tx_1').set({
        uid: 'pro_tx_1', displayName: 'Tx Pro One', isEligible: true,
        verificationStatus: 'Fully Eligible', availability: 'AVAILABLE',
        workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        workingHours: '06:00 – 21:00', visitCharge: 200, expectedArrivalMin: 30,
      });
      await adminDb.collection('professionals').doc('pro_tx_2').set({
        uid: 'pro_tx_2', displayName: 'Tx Pro Two', isEligible: true,
        verificationStatus: 'Fully Eligible', availability: 'AVAILABLE',
        workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        workingHours: '06:00 – 21:00', visitCharge: 220, expectedArrivalMin: 35,
      });
      // Request with agreementVersion: 0 and NO agreements/v1 document yet (exact repro of read-after-write bug)
      await adminDb.collection('serviceRequests').doc('req_tx_first').set({
        id: 'req_tx_first', repairId: 'REP-TX-1', userId: 'user_a', userName: 'User A',
        assignedProId: null, assignedProName: null, categoryId: 'plumbing',
        status: 'SENT_TO_PROVIDERS', visitCharge: 200, initialEstimate: 400,
        agreementVersion: 0, userAgreedVersion: 0, proAgreedVersion: 0, slotProposalVersion: 0,
        invitedProIds: ['pro_tx_1', 'pro_tx_2'],
        requestedSlot: {
          date: futureDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
          startUtc: `${futureDay}T04:30:00.000Z`, endUtc: `${futureDay}T05:30:00.000Z`,
        },
        timeline: [], createdAt: new Date(), updatedAt: new Date(),
      });
      await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_1').set({
        proId: 'pro_tx_1', requestId: 'req_tx_first', userId: 'user_a', status: 'PENDING',
      });
      await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_2').set({
        proId: 'pro_tx_2', requestId: 'req_tx_first', userId: 'user_a', status: 'PENDING',
      });
      // Unrelated active lock belonging to another booking (must never be released by req_tx_first cancel)
      await adminDb.collection('providerSlotLocks').doc('lock_unrelated').set({
        id: 'lock_unrelated', proId: 'pro_tx_1', requestId: 'req_other', repairId: 'REP-OTHER',
        date: futureDay, startUtc: `${futureDay}T08:30:00.000Z`, endUtc: `${futureDay}T09:30:00.000Z`,
        timezone: 'Asia/Kolkata', status: 'LOCKED', createdAt: new Date(), updatedAt: new Date(),
      });

      // First provisional acceptance when agreements/v1 does NOT exist — MUST commit cleanly on real Firestore!
      const accept1 = await acceptRequestProvisionally({ actorUid: 'pro_tx_1', requestId: 'req_tx_first' });
      assert.equal(accept1.ok, true, `First provisional accept failed: ${JSON.stringify(accept1)}`);
      assert.equal(accept1.code, 'PROVISIONALLY_ACCEPTED');
      assert.ok(accept1.data?.proposal, 'Expected requestedSlot proposal v1 to be created');

      const bookingAfterAccept = (await adminDb.collection('serviceRequests').doc('req_tx_first').get()).data()!;
      assert.equal(bookingAfterAccept.assignedProId, 'pro_tx_1');
      assert.equal(bookingAfterAccept.status, 'SLOT_NEGOTIATION');
      assert.equal(bookingAfterAccept.agreementVersion, 1);
      assert.equal(bookingAfterAccept.userAgreedVersion, 0);
      assert.equal(bookingAfterAccept.proAgreedVersion, 0);
      const agrV1 = (await adminDb.collection('serviceRequests').doc('req_tx_first').collection('agreements').doc('v1').get()).data()!;
      assert.equal(agrV1.userConfirmed, false, 'Must not introduce implicit customer consent');
      assert.equal(agrV1.proConfirmed, false, 'Must not introduce implicit provider consent');
      const inv1 = (await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_1').get()).data()!;
      const inv2 = (await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_2').get()).data()!;
      assert.equal(inv1.status, 'ACCEPTED');
      assert.equal(inv2.status, 'CLOSED_OTHER_ACCEPTED');

      // Duplicate / second provider acceptance MUST fail with 409 and never alter agreements/v1
      const accept2 = await acceptRequestProvisionally({ actorUid: 'pro_tx_2', requestId: 'req_tx_first' });
      assert.equal(accept2.statusCode, 409);
      assert.equal(accept2.code, 'ALREADY_ASSIGNED');

      // Pro accepts requestedSlot v1 -> record mutual agreement v1 -> confirm booking (creates real slot lock)
      const propV1Id = accept1.data!.proposal!.id;
      const respV1 = await respondToSlotProposal({
        actorUid: 'pro_tx_1', actorName: 'Tx Pro One', actorRole: 'SERVICE_PROFESSIONAL',
        isAdmin: false, requestId: 'req_tx_first', proposalId: propV1Id, decision: 'ACCEPT', expectedVersion: 1,
      });
      assert.equal(respV1.ok, true, `respondToSlotProposal failed: ${JSON.stringify(respV1)}`);
      await adminDb.collection('serviceRequests').doc('req_tx_first').update({
        agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
      });
      const conf1 = await confirmScheduledBooking({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER',
        isAdmin: false, requestId: 'req_tx_first', expectedSlotVersion: 1, expectedAgreementVersion: 1,
      });
      assert.equal(conf1.ok, true, `confirmScheduledBooking failed: ${JSON.stringify(conf1)}`);
      const lock1Id = conf1.data!.lockId;
      assert.equal((await adminDb.collection('providerSlotLocks').doc(lock1Id).get()).data()!.status, 'LOCKED');

      // Changing slot after CONFIRMED (createSlotProposal) MUST read locks before writes & release old lock cleanly
      const propV2 = await createSlotProposal({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
        requestId: 'req_tx_first', date: futureDay2, startTime: '11:00', endTime: '12:00', timezone: 'Asia/Kolkata',
      });
      assert.equal(propV2.ok, true, `Post-CONFIRMED createSlotProposal failed: ${JSON.stringify(propV2)}`);
      assert.equal((await adminDb.collection('providerSlotLocks').doc(lock1Id).get()).data()!.status, 'RELEASED');
      assert.equal((await adminDb.collection('serviceRequests').doc('req_tx_first').get()).data()!.userAgreedVersion, 0);

      // Re-accept & re-confirm v2, then cancelScheduledBooking MUST commit cleanly & release only owned lock
      const respV2 = await respondToSlotProposal({
        actorUid: 'pro_tx_1', actorName: 'Tx Pro One', actorRole: 'SERVICE_PROFESSIONAL',
        isAdmin: false, requestId: 'req_tx_first', proposalId: propV2.data!.proposal.id, decision: 'ACCEPT', expectedVersion: 2,
      });
      assert.equal(respV2.ok, true);
      await adminDb.collection('serviceRequests').doc('req_tx_first').update({
        agreementVersion: 1, userAgreedVersion: 1, proAgreedVersion: 1,
      });
      const conf2 = await confirmScheduledBooking({
        actorUid: 'pro_tx_1', actorName: 'Tx Pro One', actorRole: 'SERVICE_PROFESSIONAL',
        isAdmin: false, requestId: 'req_tx_first', expectedSlotVersion: 2, expectedAgreementVersion: 1,
      });
      assert.equal(conf2.ok, true);
      const lock2Id = conf2.data!.lockId;
      // Add a residual PENDING invitation to exercise invitation-update + lock-release in the same tx
      await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_residual').set({
        proId: 'pro_tx_residual', requestId: 'req_tx_first', userId: 'user_a', status: 'PENDING',
      });
      const cancelRes = await cancelScheduledBooking({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER',
        requestId: 'req_tx_first', reason: 'Schedule change',
      });
      assert.equal(cancelRes.ok, true, `cancelScheduledBooking failed: ${JSON.stringify(cancelRes)}`);
      assert.deepEqual(cancelRes.data?.releasedLockIds, [lock2Id]);
      assert.equal((await adminDb.collection('providerSlotLocks').doc(lock2Id).get()).data()!.status, 'RELEASED');
      assert.equal((await adminDb.collection('providerSlotLocks').doc('lock_unrelated').get()).data()!.status, 'LOCKED', 'Unrelated lock MUST remain LOCKED');
      assert.equal((await adminDb.collection('serviceRequests').doc('req_tx_first').collection('invitations').doc('pro_tx_residual').get()).data()!.status, 'CANCELLED');
      assert.equal((await adminDb.collection('serviceRequests').doc('req_tx_first').collection('slotProposals').doc(propV2.data!.proposal.id).get()).data()!.status, 'EXPIRED');
      console.log('PASS [22] Real Firestore Emulator transaction regression tests passed (accept v1, retry guard, post-CONFIRMED slot change, cancel & lock isolation)');

      // 23. Phase 2 M2: schedulingIdempotency deny-all rules & real Firestore Emulator atomic idempotency tests
      await adminDb.collection('schedulingIdempotency').doc('schidem_seed_1').set({
        id: 'schidem_seed_1', actorUid: 'user_a', action: 'CREATE_PROPOSAL', requestId: 'req_tx_first',
        statusCode: 201, responseCode: 'SLOT_PROPOSED', responseOk: true,
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
      await assertFails(getDoc(doc(userA, 'schedulingIdempotency', 'schidem_seed_1')), 'schedulingIdempotency customer read');
      await assertFails(getDoc(doc(pro1, 'schedulingIdempotency', 'schidem_seed_1')), 'schedulingIdempotency pro read');
      await assertFails(getDoc(doc(admin, 'schedulingIdempotency', 'schidem_seed_1')), 'schedulingIdempotency admin:true read denied');
      await assertFails(getDoc(doc(developerAdmin, 'schedulingIdempotency', 'schidem_seed_1')), 'schedulingIdempotency developer:true read denied');
      await assertFails(setDoc(doc(userA, 'schedulingIdempotency', 'schidem_spoof'), {
        id: 'schidem_spoof', actorUid: 'user_a',
      }), 'schedulingIdempotency client write');

      const idemDay = addDaysToDateString(futureDay2, 2);
      await adminDb.collection('serviceRequests').doc('req_tx_idem').set({
        id: 'req_tx_idem', repairId: 'REP-TX-IDEM', userId: 'user_a', userName: 'User A',
        assignedProId: 'pro_tx_1', assignedProName: 'Tx Pro One', categoryId: 'plumbing',
        status: 'SLOT_NEGOTIATION', visitCharge: 200, initialEstimate: 400,
        agreementVersion: 1, userAgreedVersion: 0, proAgreedVersion: 0, slotProposalVersion: 0,
        invitedProIds: ['pro_tx_1'], timeline: [], createdAt: new Date(), updatedAt: new Date(),
      });
      const idemKey = 'emu-prop-key-0001';
      const [r1, r2] = await Promise.all([
        createSlotProposal({
          actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
          requestId: 'req_tx_idem', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
          idempotencyKey: idemKey,
        }),
        createSlotProposal({
          actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
          requestId: 'req_tx_idem', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
          idempotencyKey: idemKey,
        }),
      ]);
      assert.equal(r1.ok, true, `Concurrent idempotent call 1 failed: ${JSON.stringify(r1)}`);
      assert.equal(r2.ok, true, `Concurrent idempotent call 2 failed: ${JSON.stringify(r2)}`);
      assert.equal(r1.data!.proposal.id, r2.data!.proposal.id, 'Concurrent retries must return identical proposal ID');
      assert.equal(
        Number(Boolean(r1.idempotentReplay)) + Number(Boolean(r2.idempotentReplay)),
        1,
        'Exactly one concurrent call executes and the other replays from receipt'
      );
      const proposalsSnap = await adminDb.collection('serviceRequests').doc('req_tx_idem').collection('slotProposals').get();
      assert.equal(proposalsSnap.size, 1, 'Concurrent retries must create only ONE slot proposal');

      const mismatchRes = await createSlotProposal({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
        requestId: 'req_tx_idem', date: idemDay, startTime: '11:00', endTime: '12:00', timezone: 'Asia/Kolkata',
        idempotencyKey: idemKey,
      });
      assert.equal(mismatchRes.statusCode, 409);
      assert.equal(mismatchRes.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');

      // Simulate restart by creating a fresh store instance backed by the same Firestore Emulator DB
      setTestSchedulingStore(createFirestoreSchedulingStore(() => adminDb));
      const postRestartReplay = await createSlotProposal({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
        requestId: 'req_tx_idem', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        idempotencyKey: idemKey,
      });
      assert.equal(postRestartReplay.ok, true);
      assert.equal(postRestartReplay.idempotentReplay, true);
      assert.equal(postRestartReplay.data!.proposal.id, r1.data!.proposal.id);

      // Expiry enforcement MUST NOT rely on TTL deletion
      const futureAfterExpiry = new Date(Date.now() + 25 * 3_600_000);
      const expiredRes = await createSlotProposal({
        actorUid: 'user_a', actorName: 'User A', actorRole: 'USER', isAdmin: false,
        requestId: 'req_tx_idem', date: idemDay, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        idempotencyKey: idemKey, now: futureAfterExpiry,
      });
      assert.equal(expiredRes.statusCode, 409);
      assert.equal(expiredRes.code, 'IDEMPOTENCY_KEY_EXPIRED');
      console.log('PASS [23] M2 schedulingIdempotency deny-all rules & Emulator atomic replay/concurrency/mismatch/restart/expiry verified');

      // 24. M3.3.1: TERMS_OF_SERVICE append-only consentRecords rules verification
      const termsDocId = 'terms_user_a_deadbeef_2026-12-v1';
      // verified owner TERMS_OF_SERVICE consent create
      await assertSucceeds(
        setDoc(doc(userA, 'consentRecords', termsDocId), {
          id: termsDocId,
          userId: 'user_a',
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: '2026-12-v1',
          source: 'SIGNUP_NOTICE',
          recordedAt: serverTimestamp(),
        })
      );
      // owner reads own TERMS_OF_SERVICE acceptance
      await assertSucceeds(
        getDoc(doc(userA, 'consentRecords', termsDocId))
      );
      // owner can check a non-existent deterministic terms_ doc cleanly (returns exists() == false, not PERMISSION_DENIED)
      await assertSucceeds(
        getDoc(doc(userA, 'consentRecords', 'terms_user_a_nonexistent_2026-12-v99'))
      );
      // another user cannot probe user_a's non-existent deterministic terms_ doc ID (closes existence oracle)
      await assertFails(
        getDoc(doc(userB, 'consentRecords', 'terms_user_a_nonexistent_2026-12-v99')),
        'cross-user non-existent terms_ doc probe denied'
      );
      // non-terms missing doc read remains denied for non-admins
      await assertFails(
        getDoc(doc(userA, 'consentRecords', 'cns_nonexistent_probe')),
        'non-terms missing consentRecords probe denied'
      );
      // owner can execute userId-scoped list query (exact query used by subscribeUserConsents)
      await assertSucceeds(
        getDocs(query(collection(userA, 'consentRecords'), where('userId', '==', 'user_a'), limit(100)))
      );
      // other user cannot list user_a's consentRecords
      await assertFails(
        getDocs(query(collection(userB, 'consentRecords'), where('userId', '==', 'user_a'), limit(100))),
        'cross-user consentRecords list query denied'
      );
      // unauthenticated cannot list consentRecords
      await assertFails(
        getDocs(query(collection(unauth, 'consentRecords'), where('userId', '==', 'user_a'), limit(100))),
        'unauthenticated consentRecords list query denied'
      );
      await assertFails(
        getDoc(doc(userB, 'consentRecords', termsDocId)),
        'other user cannot read TERMS_OF_SERVICE record'
      );
      await assertFails(
        updateDoc(doc(userA, 'consentRecords', termsDocId), { granted: false }),
        'TERMS_OF_SERVICE record is append-only (no update)'
      );
      await assertFails(
        deleteDoc(doc(userA, 'consentRecords', termsDocId)),
        'TERMS_OF_SERVICE record is append-only (no delete)'
      );
      await assertFails(
        setDoc(doc(userB, 'consentRecords', 'terms_spoof_other'), {
          id: 'terms_spoof_other',
          userId: 'user_a',
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: '2026-12-v1',
          source: 'SIGNUP_NOTICE',
          recordedAt: serverTimestamp(),
        }),
        'cross-user TERMS_OF_SERVICE spoofing denied'
      );
      await assertFails(
        setDoc(doc(unverifiedUser, 'consentRecords', 'terms_unverified'), {
          id: 'terms_unverified',
          userId: 'user_unverified',
          purposeId: 'TERMS_OF_SERVICE',
          granted: true,
          noticeVersion: '2026-12-v1',
          source: 'SIGNUP_NOTICE',
          recordedAt: serverTimestamp(),
        }),
        'unverified email TERMS_OF_SERVICE create denied'
      );
      await assertFails(
        setDoc(doc(userA, 'consentRecords', 'terms_invalid_purpose'), {
          id: 'terms_invalid_purpose',
          userId: 'user_a',
          purposeId: 'SILENT_AUTO_CONSENT',
          granted: true,
          noticeVersion: '2026-12-v1',
          source: 'SIGNUP_NOTICE',
          recordedAt: serverTimestamp(),
        }),
        'invalid consent purposeId denied'
      );
      console.log('PASS [24] M3.3.1 TERMS_OF_SERVICE append-only consentRecords rules verified');

      // 25. M3.3.2: Separate append-only productFeedback collection rules verification
      const feedbackId = 'fbk_test_owner_1';
      // verified owner productFeedback create
      await assertSucceeds(
        setDoc(doc(userA, 'productFeedback', feedbackId), {
          id: feedbackId,
          userId: 'user_a',
          userRole: 'USER',
          category: 'BUG_OR_UI',
          rating: 4,
          subject: 'Slot picker wording clarity',
          message: 'Consider adding a short tooltip explaining one-hour slot locks.',
          pagePath: '/user',
          status: 'NEW',
          createdAt: serverTimestamp(),
        })
      );
      // owner reads own productFeedback
      await assertSucceeds(
        getDoc(doc(userA, 'productFeedback', feedbackId))
      );
      // admin & developer custom-claim reads productFeedback; deletes remain denied
      await assertAllowed(
        getDoc(doc(admin, 'productFeedback', feedbackId)),
        'admin:true read productFeedback'
      );
      await assertAllowed(
        getDoc(doc(developerAdmin, 'productFeedback', feedbackId)),
        'developer:true read productFeedback'
      );
      await assertFails(
        getDoc(doc(userB, 'productFeedback', feedbackId)),
        'other user cannot read productFeedback'
      );
      await assertFails(
        updateDoc(doc(userA, 'productFeedback', feedbackId), { subject: 'Edited' }),
        'productFeedback is append-only (no update)'
      );
      await assertFails(
        deleteDoc(doc(admin, 'productFeedback', feedbackId)),
        'productFeedback is append-only (no delete for admin:true)'
      );
      await assertFails(
        deleteDoc(doc(developerAdmin, 'productFeedback', feedbackId)),
        'productFeedback is append-only (no delete for developer:true)'
      );
      await assertFails(
        setDoc(doc(unverifiedUser, 'productFeedback', 'fbk_unverified'), {
          id: 'fbk_unverified',
          userId: 'user_unverified',
          userRole: 'USER',
          category: 'GENERAL',
          subject: 'Unverified feedback',
          message: 'Should be rejected for unverified email.',
          status: 'NEW',
          createdAt: serverTimestamp(),
        }),
        'unverified email productFeedback create denied'
      );
      await assertFails(
        setDoc(doc(userB, 'productFeedback', 'fbk_spoof_user'), {
          id: 'fbk_spoof_user',
          userId: 'user_a',
          userRole: 'USER',
          category: 'GENERAL',
          subject: 'Spoof owner',
          message: 'Cross-user feedback spoof attempt.',
          status: 'NEW',
          createdAt: serverTimestamp(),
        }),
        'cross-user productFeedback create denied'
      );
      await assertFails(
        setDoc(doc(userA, 'productFeedback', 'fbk_spoof_admin'), {
          id: 'fbk_spoof_admin',
          userId: 'user_a',
          userRole: 'ADMIN',
          category: 'GENERAL',
          subject: 'Role spoof',
          message: 'Standard user cannot claim ADMIN role.',
          status: 'NEW',
          createdAt: serverTimestamp(),
        }),
        'non-admin claiming ADMIN userRole denied'
      );
      await assertFails(
        setDoc(doc(userA, 'productFeedback', 'fbk_bad_rating'), {
          id: 'fbk_bad_rating',
          userId: 'user_a',
          userRole: 'USER',
          category: 'GENERAL',
          rating: 9,
          subject: 'Out of range rating',
          message: 'Rating must stay between 1 and 5.',
          status: 'NEW',
          createdAt: serverTimestamp(),
        }),
        'invalid productFeedback rating denied'
      );
      await assertFails(
        setDoc(doc(userA, 'productFeedback', 'fbk_bad_cat'), {
          id: 'fbk_bad_cat',
          userId: 'user_a',
          userRole: 'USER',
          category: 'UNKNOWN_CATEGORY',
          subject: 'Bad category',
          message: 'Category must belong to allowed enum.',
          status: 'NEW',
          createdAt: serverTimestamp(),
        }),
        'invalid productFeedback category denied'
      );
      await assertFails(
        setDoc(doc(userA, 'productFeedback', 'fbk_bad_status'), {
          id: 'fbk_bad_status',
          userId: 'user_a',
          userRole: 'USER',
          category: 'GENERAL',
          subject: 'Bad status',
          message: 'Initial status must strictly be NEW.',
          status: 'RESOLVED',
          createdAt: serverTimestamp(),
        }),
        'non-NEW initial productFeedback status denied'
      );
      console.log('PASS [25] M3.3.2 append-only productFeedback rules verified');

      // [26] Owner-isolated savedProfessionalIds inside users/{uid}/private/info (max 50)
      // owner writes savedProfessionalIds
      await assertSucceeds(
        setDoc(
          doc(userA, 'users', 'user_a', 'private', 'info'),
          {
            uid: 'user_a',
            email: 'user_a@example.com',
            savedProfessionalIds: ['pro_1', 'pro_2'],
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
      );
      // owner reads savedProfessionalIds
      await assertSucceeds(
        getDoc(doc(userA, 'users', 'user_a', 'private', 'info'))
      );
      await assertFails(
        getDoc(doc(userB, 'users', 'user_a', 'private', 'info')),
        'other user cannot read savedProfessionalIds'
      );
      await assertFails(
        setDoc(
          doc(userB, 'users', 'user_a', 'private', 'info'),
          {
            uid: 'user_a',
            email: 'user_a@example.com',
            savedProfessionalIds: ['pro_evil'],
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        'other user cannot overwrite savedProfessionalIds'
      );
      const tooManySavedPros = Array.from({ length: 51 }, (_, i) => `pro_${i}`);
      await assertFails(
        setDoc(
          doc(userA, 'users', 'user_a', 'private', 'info'),
          {
            uid: 'user_a',
            email: 'user_a@example.com',
            savedProfessionalIds: tooManySavedPros,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        'savedProfessionalIds list over 50 denied'
      );
      console.log('PASS [26] owner-isolated savedProfessionalIds list and 50-item cap verified');

    // Keep adminApp/adminDb alive across [22]-[30] (test [30] performs real Admin SDK governance mutations)

    // [27] Full-schema custom-claim-only admin authorization matrix
    // Proves every admin-protected collection & subcollection rejects email-only, mixed-case email,
    // unverified email, missing claims, false claims, string "true" claims, and forged /admins/{uid} docs,
    // while allowing verified server-issued `admin: true` and `developer: true` custom claims.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'auditLogs', 'log_admin_matrix_1'), {
        id: 'log_admin_matrix_1', actorId: 'admin_uid', actorRole: 'ADMIN', action: 'MATRIX_CHECK',
        targetType: 'SYSTEM', targetId: 'security_matrix', summary: 'Seeded audit log for admin matrix',
        createdAt: new Date(),
      });
    });

    type RulesClientDb = typeof admin;
    const negativeContexts: Array<[string, RulesClientDb]> = [
      ['emailOnlyUser', emailOnlyUser],
      ['emailOnlyMixedCaseUser', emailOnlyMixedCaseUser],
      ['emailOnlyUnverifiedUser', emailOnlyUnverifiedUser],
      ['missingFieldsUser', missingFieldsUser],
      ['falseAdminClaimUser', falseAdminClaimUser],
      ['falseDeveloperClaimUser', falseDeveloperClaimUser],
      ['stringAdminClaimUser', stringAdminClaimUser],
      ['stringDeveloperClaimUser', stringDeveloperClaimUser],
      ['spoofAdminDocUser', spoofAdminDocUser],
    ];

    const protectedPaths: Array<[string, string[]]> = [
      ['admins/spoof_admin_doc_uid', ['admins', 'spoof_admin_doc_uid']],
      ['users/user_a', ['users', 'user_a']],
      ['users/user_a/private/info', ['users', 'user_a', 'private', 'info']],
      ['professionals/pro_1/private/verification', ['professionals', 'pro_1', 'private', 'verification']],
      ['serviceRequests/req_1', ['serviceRequests', 'req_1']],
      ['serviceRequests/req_1/private/address', ['serviceRequests', 'req_1', 'private', 'address']],
      ['serviceRequests/req_race/invitations/pro_1', ['serviceRequests', 'req_race', 'invitations', 'pro_1']],
      ['serviceRequests/req_1/agreements/v1', ['serviceRequests', 'req_1', 'agreements', 'v1']],
      ['serviceRequests/req_sched/slotProposals/sp_v1', ['serviceRequests', 'req_sched', 'slotProposals', 'sp_v1']],
      ['serviceRequests/req_1/evidence/ev_before_1', ['serviceRequests', 'req_1', 'evidence', 'ev_before_1']],
      ['repairCards/card_valid_1', ['repairCards', 'card_valid_1']],
      ['complaints/cmp_ok', ['complaints', 'cmp_ok']],
      ['complaints/cmp_ok/messages/cm_priv', ['complaints', 'cmp_ok', 'messages', 'cm_priv']],
      ['complaints/cmp_ok/evidence/cev_1', ['complaints', 'cmp_ok', 'evidence', 'cev_1']],
      ['notifications/ntf_admin_verify_pro1', ['notifications', 'ntf_admin_verify_pro1']],
      ['auditLogs/log_admin_matrix_1', ['auditLogs', 'log_admin_matrix_1']],
      ['consentRecords/cns_1', ['consentRecords', 'cns_1']],
      ['privacyRequests/prv_1', ['privacyRequests', 'prv_1']],
      ['incidentRegisters/inc_1', ['incidentRegisters', 'inc_1']],
      ['dataRetentionRuns/ret_1', ['dataRetentionRuns', 'ret_1']],
      ['productFeedback/fbk_test_owner_1', ['productFeedback', 'fbk_test_owner_1']],
    ];

    const docRef = (db: RulesClientDb, segments: string[]) =>
      doc(db, segments[0], ...segments.slice(1));

    // Positive: admin:true and developer:true read every protected collection/subcollection
    for (const [label, segments] of protectedPaths) {
      await assertAllowed(getDoc(docRef(admin, segments)), `[27] admin:true get ${label}`);
      await assertAllowed(getDoc(docRef(developerAdmin, segments)), `[27] developer:true get ${label}`);
      await assertAllowed(getDoc(docRef(adminClaimOnly, segments)), `[27] adminClaimOnly get ${label}`);
      await assertAllowed(getDoc(docRef(developerClaimOnly, segments)), `[27] developerClaimOnly get ${label}`);
    }

    // List checks on strictly admin-only collections
    for (const colName of ['admins', 'users', 'auditLogs', 'incidentRegisters', 'dataRetentionRuns']) {
      await assertAllowed(getDocs(collection(admin, colName)), `[27] admin:true list ${colName}`);
      await assertAllowed(getDocs(collection(developerAdmin, colName)), `[27] developer:true list ${colName}`);
    }

    // Negative: every non-admin context denied on every protected path (except spoofAdminDocUser owning admins/spoof_admin_doc_uid)
    for (const [ctxName, ctxDb] of negativeContexts) {
      for (const [label, segments] of protectedPaths) {
        if (ctxName === 'spoofAdminDocUser' && label === 'admins/spoof_admin_doc_uid') {
          await assertAllowed(getDoc(docRef(ctxDb, segments)), `[27] owner spoofAdminDocUser get own ${label}`);
          continue;
        }
        await assertFails(getDoc(docRef(ctxDb, segments)), `[27] ${ctxName} get ${label} denied`);
      }
      for (const colName of ['admins', 'users', 'auditLogs', 'incidentRegisters', 'dataRetentionRuns']) {
        await assertFails(getDocs(collection(ctxDb, colName)), `[27] ${ctxName} list ${colName} denied`);
      }
      await assertFails(getDoc(doc(ctxDb, 'serviceRequests', 'req_1', 'messages', 'msg_1')), `[27] ${ctxName} get serviceRequests/req_1/messages/msg_1 denied`);
      await assertFails(setDoc(doc(ctxDb, 'serviceRequests', 'req_1', 'messages', `msg_sys_${ctxName}`), {
        id: `msg_sys_${ctxName}`, senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
        body: 'Forged system message', createdAt: serverTimestamp(),
      }), `[27] ${ctxName} create SYSTEM message denied`);
      await assertFails(updateDoc(doc(ctxDb, 'professionals', 'pro_unverified'), {
        isEligible: false, verificationStatus: 'Temporarily Suspended', updatedAt: serverTimestamp(),
      }), `[27] ${ctxName} admin eligibility override denied`);
      await assertFails(setDoc(doc(ctxDb, 'notifications', `ntf_forged_${ctxName}`), {
        id: `ntf_forged_${ctxName}`, recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
        title: 'Forged admin notice', body: 'Should be denied', read: false, createdAt: serverTimestamp(),
      }), `[27] ${ctxName} arbitrary notification create denied`);
      await assertFails(updateDoc(doc(ctxDb, 'privacyRequests', 'prv_1'), {
        status: 'COMPLETED', responseNote: 'Forged completion', updatedAt: serverTimestamp(),
      }), `[27] ${ctxName} privacyRequests update denied`);
      await assertFails(setDoc(doc(ctxDb, 'incidentRegisters', `inc_forged_${ctxName}`), {
        id: `inc_forged_${ctxName}`, title: 'Forged incident', framework: 'CERT_IN_CYBER', severity: 'HIGH',
        category: 'Test', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
        certInRequired: true, dpdpBreachRequired: false, containmentSummary: 'x', evidencePreserved: true,
        createdBy: ctxName, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }), `[27] ${ctxName} incidentRegisters create denied`);
      await assertFails(setDoc(doc(ctxDb, 'dataRetentionRuns', `ret_forged_${ctxName}`), {
        id: `ret_forged_${ctxName}`, runMode: 'DRY_RUN', scope: 'forged', evaluatedCount: 0,
        eligibleForAnonymisation: 0, heldForLegalException: 0, summary: 'Forged',
        executedBy: ctxName, createdAt: serverTimestamp(),
      }), `[27] ${ctxName} dataRetentionRuns create denied`);
    }

    // Separate owner-access checks (independent from isAdmin)
    await assertAllowed(getDoc(doc(userA, 'users', 'user_a')), '[27] owner userA get users/user_a');
    await assertAllowed(getDoc(doc(userA, 'users', 'user_a', 'private', 'info')), '[27] owner userA get users/user_a/private/info');
    await assertAllowed(getDoc(doc(pro1, 'professionals', 'pro_1', 'private', 'verification')), '[27] owner pro1 get own verification');
    await assertAllowed(getDoc(doc(userA, 'serviceRequests', 'req_1', 'private', 'address')), '[27] owner userA get own private/address');
    await assertFails(getDoc(doc(userA, 'auditLogs', 'log_admin_matrix_1')), '[27] owner userA denied auditLogs');
    await assertFails(getDoc(doc(userA, 'incidentRegisters', 'inc_1')), '[27] owner userA denied incidentRegisters');
    await assertFails(getDoc(doc(userA, 'dataRetentionRuns', 'ret_1')), '[27] owner userA denied dataRetentionRuns');

    // Deny-all server-only collections stay denied for BOTH admin:true and developer:true
    for (const [label, segments] of [
      ['verificationChallenges/vch_test_1', ['verificationChallenges', 'vch_test_1']],
      ['counters/complaints_2026', ['counters', 'complaints_2026']],
      ['providerSlotLocks/lock_test_1', ['providerSlotLocks', 'lock_test_1']],
      ['schedulingIdempotency/schidem_seed_1', ['schedulingIdempotency', 'schidem_seed_1']],
    ] as Array<[string, string[]]>) {
      await assertFails(getDoc(docRef(admin, segments)), `[27] admin:true denied server-only ${label}`);
      await assertFails(getDoc(docRef(developerAdmin, segments)), `[27] developer:true denied server-only ${label}`);
      await assertFails(getDoc(docRef(emailOnlyUser, segments)), `[27] emailOnlyUser denied server-only ${label}`);
    }

    // Default deny on unmatched collection path
    await assertFails(getDoc(doc(admin, 'unmatchedCollection', 'doc_1')), '[27] admin:true denied unmatched collection (default deny)');
    await assertFails(getDoc(doc(developerAdmin, 'unmatchedCollection', 'doc_1')), '[27] developer:true denied unmatched collection (default deny)');
    console.log('PASS [27] Full-schema custom-claim-only admin matrix, negative claim/email denials & owner isolation verified');

    // [28] Mission 04: privateCustomerAddresses owner isolation & addressShareAuthorizations server-only deny-all
    await assertSucceeds(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
      uid: 'user_a',
      locality: 'Karanjade, Panvel',
      city: 'Navi Mumbai',
      state: 'Maharashtra',
      postalCode: '410206',
      buildingNumber: 'Flat 302',
      streetRoad: 'Sector 4 Main Road',
      landmark: 'Near Bus Stop',
      completeAddress: 'Flat 302, Sai Residency, Sector 4, Karanjade, Panvel 410206',
      latitude: 18.9901,
      longitude: 73.1175,
      localityVerified: true,
      locationSource: 'MANUAL',
      updatedAt: serverTimestamp(),
    }));
    await assertAllowed(getDoc(doc(userA, 'privateCustomerAddresses', 'user_a')), '[28] owner userA read own privateCustomerAddresses');
    await assertFails(getDoc(doc(userB, 'privateCustomerAddresses', 'user_a')), '[28] stranger userB denied privateCustomerAddresses');
    await assertFails(getDoc(doc(pro1, 'privateCustomerAddresses', 'user_a')), '[28] pro1 denied privateCustomerAddresses');
    await assertFails(getDoc(doc(admin, 'privateCustomerAddresses', 'user_a')), '[28] admin:true denied direct privateCustomerAddresses');
    await assertFails(getDocs(collection(admin, 'privateCustomerAddresses')), '[28] admin:true denied listing privateCustomerAddresses');
    await assertFails(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
      uid: 'user_a', locality: 'Karanjade', city: 'Panvel', state: 'Maharashtra',
      postalCode: '4102', buildingNumber: '1', streetRoad: 'Main', landmark: 'Park',
      completeAddress: '1 Main Park Karanjade', updatedAt: serverTimestamp(),
    }), '[28] invalid 4-digit PIN rejected on privateCustomerAddresses');
    await assertFails(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
      uid: 'user_a', locality: 'Karanjade', city: 'Panvel', state: 'Maharashtra',
      postalCode: '010206', buildingNumber: '1', streetRoad: 'Main', landmark: 'Park',
      completeAddress: '1 Main Park Karanjade', updatedAt: serverTimestamp(),
    }), '[28] leading-zero Indian PIN 010206 rejected on privateCustomerAddresses');
    await assertFails(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
      uid: 'user_a', locality: 'Karanjade', city: 'Panvel', state: 'Maharashtra',
      postalCode: '410206', buildingNumber: '1', streetRoad: 'Main', landmark: 'Park',
      completeAddress: '1 Main Park Karanjade', geohash: 'te7m2x', updatedAt: serverTimestamp(),
    }), '[28] precision-6 geohash rejected on privateCustomerAddresses');
    for (const badSrc of ['GPS', 'PHOTON', 'NOMINATIM', 'UNKNOWN_SRC']) {
      await assertFails(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
        uid: 'user_a', locality: 'Karanjade', city: 'Panvel', state: 'Maharashtra',
        postalCode: '410206', buildingNumber: '1', streetRoad: 'Main', landmark: 'Park',
        completeAddress: '1 Main Park Karanjade', locationSource: badSrc, updatedAt: serverTimestamp(),
      }), `[28] non-canonical locationSource ${badSrc} rejected`);
    }
    for (const okSrc of ['MAPPLS', 'PHOTON_OSM', 'NOMINATIM_OSM', 'INDIA_POST_PIN_API', 'MAP_PIN', 'MANUAL']) {
      await assertSucceeds(setDoc(doc(userA, 'privateCustomerAddresses', 'user_a'), {
        uid: 'user_a', locality: 'Karanjade', city: 'Panvel', state: 'Maharashtra',
        postalCode: '410206', buildingNumber: 'Flat 302', streetRoad: 'Sector 4 Main Road',
        landmark: 'Near Bus Stop', completeAddress: 'Flat 302, Sai Residency, Sector 4, Karanjade 410206',
        geohash: 'te7m2', locationSource: okSrc, updatedAt: serverTimestamp(),
      }));
    }
    await assertFails(setDoc(doc(userA, 'addressShareAuthorizations', 'req_1'), {
      requestId: 'req_1', status: 'GRANTED',
    }), '[28] client write to addressShareAuthorizations denied');
    await assertFails(getDoc(doc(admin, 'addressShareAuthorizations', 'req_1')), '[28] admin:true read of addressShareAuthorizations denied');
    console.log('PASS [28] Mission 04.1 privateCustomerAddresses isolation, PIN/source/geohash-5 bounds & addressShareAuthorizations deny-all verified');

    // [29] Mission 04.1: Immutable booking addressSnapshot & public approxGeohash precision-5 cap
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'serviceRequests', 'req_1', 'private', 'addressSnapshot'), {
        requestId: 'req_1',
        customerUid: 'user_a',
        snapshotVersion: 1,
        locality: 'Karanjade, Panvel',
        city: 'Navi Mumbai',
        state: 'Maharashtra',
        postalCode: '410206',
        buildingNumber: 'Flat 302',
        streetRoad: 'Sector 4 Main Road',
        landmark: 'Near Bus Stop',
        completeAddress: 'Flat 302, Sai Residency, Sector 4, Karanjade 410206',
        approxGeohash: 'te7m2',
        latitude: 18.9901,
        longitude: 73.1175,
        capturedAt: new Date(),
        updatedAt: new Date(),
      });
    });
    await assertAllowed(getDoc(doc(userA, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] owner userA read own addressSnapshot');
    await assertAllowed(getDoc(doc(admin, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] admin:true read addressSnapshot');
    await assertAllowed(getDoc(doc(developerAdmin, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] developer:true read addressSnapshot');
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] assigned pro1 denied direct addressSnapshot read');
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] stranger userB denied addressSnapshot read');
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_1', 'private', 'addressSnapshot'), {
      requestId: 'req_1', snapshotVersion: 2, completeAddress: 'Tampered',
    }), '[29] customer client write to addressSnapshot denied');
    await assertFails(setDoc(doc(admin, 'serviceRequests', 'req_1', 'private', 'addressSnapshot'), {
      requestId: 'req_1', snapshotVersion: 2, completeAddress: 'Admin client write',
    }), '[29] admin:true client write to addressSnapshot denied');
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1', 'private', 'addressSnapshot'), {
      completeAddress: 'Edited',
    }), '[29] customer client update to addressSnapshot denied');
    await assertFails(deleteDoc(doc(admin, 'serviceRequests', 'req_1', 'private', 'addressSnapshot')), '[29] admin:true client delete of addressSnapshot denied');
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_bad_gh6'), {
      id: 'req_bad_gh6', repairId: 'REP-GH6', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'High-precision geohash leak attempt',
      status: 'SUBMITTED', agreementVersion: 0, approxGeohash: 'te7m2x',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }), '[29] precision-6 approxGeohash rejected on serviceRequests');
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_ok_gh5'), {
      id: 'req_ok_gh5', repairId: 'REP-GH5', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Coarse precision-5 geohash allowed',
      status: 'SUBMITTED', agreementVersion: 0, approxGeohash: 'te7m2',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    console.log('PASS [29] Mission 04.1 immutable addressSnapshot owner/admin-read-only, pro-deny, write-deny & approxGeohash-5 cap verified');

    // [30] Mission 04.3 Final P1: Server-only governance sidecars deny-all rules & client hasOnly() compatibility
    const govStore = createFirestoreAdminDataStore(() => adminDb);
    const govCollections = [
      ['userGovernance', 'user_a'],
      ['professionalGovernance', 'pro_1'],
      ['bookingGovernance', 'req_gov_1'],
      ['complaintGovernance', 'cmp_gov_1'],
    ] as const;

    await adminDb.collection('users').doc('user_a').set({
      uid: 'user_a', role: 'USER', displayName: 'User A', preferredLanguage: 'en',
      verificationStatus: 'Active', createdAt: new Date(), updatedAt: new Date(),
    });
    await adminDb.collection('professionals').doc('pro_1').set({
      uid: 'pro_1', displayName: 'Pro One', primaryCategory: 'plumbing', locality: 'Indiranagar',
      visitCharge: 200, availability: 'OFFLINE', verificationStatus: 'Documents Submitted',
      isEligible: false, updatedAt: new Date(),
    });
    await adminDb.collection('serviceRequests').doc('req_gov_1').set({
      id: 'req_gov_1', repairId: 'DUR-GOV-1', userId: 'user_a', userName: 'User A',
      categoryId: 'plumbing', problemText: 'Gov sidecar hold test', status: 'SUBMITTED',
      agreementVersion: 0, createdAt: new Date(), updatedAt: new Date(),
    });
    await adminDb.collection('complaints').doc('cmp_gov_1').set({
      id: 'cmp_gov_1', requestId: 'req_gov_1', repairId: 'DUR-GOV-1', raisedBy: 'user_a',
      status: 'SUBMITTED', reason: 'Reviewer sidecar test', auditHistory: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });

    // Execute real Admin SDK governance mutations
    const custRes = await govStore.updateCustomerStatus({
      uid: 'user_a', actorUid: 'admin_1', action: 'RESTRICT', reason: 'Sidecar test restriction', note: 'Internal note',
    });
    assert.equal(custRes?.accountStatus, 'RESTRICTED');
    const proRes = await govStore.updateProfessionalVerification({
      proId: 'pro_1', actorUid: 'admin_1', action: 'APPROVE', targetStatus: 'Fully Eligible', isEligible: true, reason: 'Verified via sidecar',
    });
    assert.equal(proRes?.isEligible, true);
    const holdRes = await govStore.interveneBooking({
      requestId: 'req_gov_1', actorUid: 'admin_1', action: 'FLAG_DISPUTE_HOLD', reason: 'Holding for sidecar review',
    });
    assert.equal(holdRes.ok, true);
    const asnRes = await govStore.assignComplaint({
      complaintId: 'cmp_gov_1', actorUid: 'admin_1', reviewerLabel: 'Ops Lead',
    });
    assert.equal(asnRes.ok, true);

    // Every sidecar collection MUST deny read & write for ALL client identities including admin:true & developer:true
    for (const [col, id] of govCollections) {
      await assertFails(getDoc(doc(unauth, col, id)), `[30] unauth read ${col}`);
      await assertFails(getDoc(doc(userA, col, id)), `[30] owner read ${col}`);
      await assertFails(getDoc(doc(userB, col, id)), `[30] cross-user read ${col}`);
      await assertFails(getDoc(doc(pro1, col, id)), `[30] pro read ${col}`);
      await assertFails(getDoc(doc(admin, col, id)), `[30] admin:true read ${col}`);
      await assertFails(getDoc(doc(developerAdmin, col, id)), `[30] developer:true read ${col}`);
      await assertFails(setDoc(doc(userA, col, id), { tampered: true }), `[30] owner write ${col}`);
      await assertFails(setDoc(doc(admin, col, id), { tampered: true }), `[30] admin:true write ${col}`);
      await assertFails(setDoc(doc(developerAdmin, col, id), { tampered: true }), `[30] developer:true write ${col}`);
    }

    // Client profile, pro profile, and booking updates MUST still pass existing hasOnly() rules!
    await assertSucceeds(updateDoc(doc(userA, 'users', 'user_a'), {
      displayName: 'User A Updated', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      description: 'Updated bio after admin approval', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(userA, 'serviceRequests', 'req_gov_1'), {
      timeline: ['Updated note while hold active in sidecar'], updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_gov_1'), {
      problemText: 'Immutable field update must stay denied', updatedAt: serverTimestamp(),
    }), '[30] customer cannot mutate immutable problemText on serviceRequests');

    // Verify reviewer label persisted strictly in complaintGovernance and NOT on complaints/{id}
    const rawComplaint = (await adminDb.collection('complaints').doc('cmp_gov_1').get()).data()!;
    assert.equal('assignedReviewer' in rawComplaint, false);
    const reviewers = await govStore.getComplaintReviewers(['cmp_gov_1']);
    assert.equal(reviewers['cmp_gov_1'], 'Ops Lead');

    // Pre-execution admin cancel writes cancelledAt/adminCancellationReason to sidecar & stays rule-clean
    const cancelGov = await govStore.interveneBooking({
      requestId: 'req_gov_1', actorUid: 'admin_1', action: 'CANCEL_WITH_REASON', reason: 'Pre-execution admin cancel test',
    });
    assert.equal(cancelGov.ok, true);
    const rawReq = (await adminDb.collection('serviceRequests').doc('req_gov_1').get()).data()!;
    assert.equal(rawReq.status, 'CANCELLED');
    assert.equal('adminHold' in rawReq, false);
    assert.equal('adminHoldReason' in rawReq, false);
    assert.equal('adminCancellationReason' in rawReq, false);
    assert.equal('cancelledAt' in rawReq, false);
    const auditSnap = await adminDb.collection('auditLogs').where('actorId', '==', 'admin_1').get();
    assert.ok(auditSnap.size >= 5, `Expected >= 5 audit logs for governance mutations, got ${auditSnap.size}`);
    console.log('PASS [30] Mission 04.3 server-only governance sidecars deny-all, client hasOnly() compatibility & reviewer persistence verified');

    console.log('ALL FIRESTORE EMULATOR SECURITY, CONCURRENCY, AGREEMENT & IDEMPOTENCY TESTS PASSED.');
    } finally {
      setTestSchedulingStore(null);
      try {
        await adminDb.terminate();
      } finally {
        await deleteApp(adminApp);
      }
    }
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Firestore Emulator test suite failed:', err);
  process.exit(1);
});