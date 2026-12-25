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
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'durusto-rules-test';
const ADMIN_EMAIL = 'rinapathak470@gmail.com';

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
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true }).firestore();
    const userB = testEnv.authenticatedContext('user_b', { email: 'b@example.com', email_verified: true }).firestore();
    const pro1 = testEnv.authenticatedContext('pro_1', { email: 'p1@example.com', email_verified: true }).firestore();
    const pro2 = testEnv.authenticatedContext('pro_2', { email: 'p2@example.com', email_verified: true }).firestore();
    const proUnv = testEnv.authenticatedContext('pro_unverified', { email: 'p3@example.com', email_verified: true }).firestore();
    const admin = testEnv.authenticatedContext('admin_uid', { email: ADMIN_EMAIL, email_verified: true }).firestore();

    // 1. User-to-user & private info isolation
    await assertFails(getDoc(doc(userB, 'users', 'user_a')));
    await assertFails(getDoc(doc(userB, 'users', 'user_a', 'private', 'info')));
    await assertSucceeds(getDoc(doc(userA, 'users', 'user_a', 'private', 'info')));
    console.log('PASS [1] User-to-user & private info isolation');

    // 2. Pro-to-pro verification document isolation + spoof protection
    await assertFails(getDoc(doc(pro2, 'professionals', 'pro_1', 'private', 'verification')));
    await assertSucceeds(getDoc(doc(pro1, 'professionals', 'pro_1', 'private', 'verification')));
    await assertSucceeds(getDoc(doc(admin, 'professionals', 'pro_1', 'private', 'verification')));
    await assertFails(setDoc(doc(proUnv, 'professionals', 'pro_unverified', 'private', 'verification'), {
      uid: 'pro_unverified', legalName: 'Spoof', policeCheckStatus: 'CLEARED', updatedAt: serverTimestamp(),
    }));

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
      body: 'Spoofed message', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_1', 'messages', 'msg_sys_user'), {
      id: 'msg_sys_user', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Spoofed refund approval', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_sys_pro'), {
      id: 'msg_sys_pro', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Spoofed OTP bypass', createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_1', 'messages', 'msg_user_ok'), {
      id: 'msg_user_ok', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Legitimate customer message', createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_pro_ok'), {
      id: 'msg_pro_ok', senderId: 'pro_1', senderName: 'Pro One', senderRole: 'SERVICE_PROFESSIONAL',
      body: 'Legitimate pro message', createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(admin, 'serviceRequests', 'req_1', 'messages', 'msg_sys_admin'), {
      id: 'msg_sys_admin', senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
      body: 'Trusted admin system notice', createdAt: serverTimestamp(),
    }));
    console.log('PASS [4] Private chat isolation, SYSTEM message spoofing blocked & legitimate/admin messages allowed');

    // 5. Role escalation, self-eligibility, notification scoping & Admin-only protections
    await assertFails(updateDoc(doc(userA, 'users', 'user_a'), { role: 'ADMIN', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(proUnv, 'professionals', 'pro_unverified'), {
      isEligible: true, verificationStatus: 'Fully Eligible', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(proUnv, 'professionals', 'pro_unverified'), {
      verificationStatus: 'Documents Submitted', updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userA, 'auditLogs', 'log_1')));
    await assertFails(setDoc(doc(userA, 'auditLogs', 'log_fake_admin'), {
      id: 'log_fake_admin', actorId: 'user_a', actorRole: 'ADMIN', action: 'FAKE',
      targetType: 'USER', targetId: 'user_a', summary: 'Spoof', createdAt: serverTimestamp(),
    }));
    // Notification spoofing checks: arbitrary recipients, ADMIN target, standalone pro spam, unverified target
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_fake'), {
      id: 'ntf_fake', recipientId: 'admin_uid', recipientRole: 'ADMIN', title: 'Spam',
      body: 'Fake', read: false, createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_to_user_b'), {
      id: 'ntf_to_user_b', recipientId: 'user_b', recipientRole: 'USER', title: 'Spam',
      body: 'Arbitrary user notification', read: false, createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_to_pro_standalone'), {
      id: 'ntf_to_pro_standalone', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL', title: 'Spam',
      body: 'No pending invite batch', read: false, createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_dispatch_req_1_pro_unverified'), {
      id: 'ntf_dispatch_req_1_pro_unverified', recipientId: 'pro_unverified', recipientRole: 'SERVICE_PROFESSIONAL',
      refId: 'req_1', title: 'Spam', body: 'Unverified recipient', read: false, createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(admin, 'notifications', 'ntf_admin_verify_pro1'), {
      id: 'ntf_admin_verify_pro1', recipientId: 'pro_1', recipientRole: 'SERVICE_PROFESSIONAL',
      title: 'Verification status: Fully Eligible', body: 'Admin approved.', read: false, createdAt: serverTimestamp(),
    }));
    console.log('PASS [5] Role escalation blocked, unauthorized notifications blocked & admin notification allowed');

    // 6. Invalid booking transitions & unauthorized agreement forgery
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: serverTimestamp(), // missing mutual agreement
    }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'IN_PROGRESS', updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      version: 2, proposedBy: 'pro_1', proposedByRole: 'SERVICE_PROFESSIONAL',
      visitCharge: 200, inspectionTerms: 'Terms', initialEstimate: 0, expectedArrival: '30m',
      userConfirmed: true, proConfirmed: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro2, 'serviceRequests', 'req_1', 'agreements', 'v1'), {
      proConfirmed: true, updatedAt: serverTimestamp(),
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
      userConfirmed: true, updatedAt: serverTimestamp(),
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
      status: 'CONFIRMED', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(admin, 'serviceRequests', 'req_1'), {
      status: 'CONFIRMED', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'MUTUAL_SLOT_ACCEPTED', updatedAt: serverTimestamp(),
    }));
    // Address MUST remain locked while status is still pre-CONFIRMED
    await assertFails(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    // Trusted server Admin SDK confirms booking (bypasses rules only inside server scheduling tx)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'serviceRequests', 'req_1'), {
        status: 'CONFIRMED', updatedAt: new Date(),
      });
    });
    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'private', 'address')));
    // Cannot flip confirmed back to false
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      proConfirmed: false, updatedAt: serverTimestamp(),
    }));
    // Assigned pro must be able to advance a CONFIRMED booking through the state machine
    await assertSucceeds(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      status: 'PROVIDER_ARRIVED', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'private', 'address')));
    console.log('PASS [6-7] Invalid transitions & direct client CONFIRMED bypass blocked, agreement v1->v2 locking, Admin-SDK CONFIRMED address release & PROVIDER_ARRIVED transition');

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
      read: false, createdAt: serverTimestamp(),
    }));

    const raceAccept = (client: ReturnType<typeof testEnv.authenticatedContext>['firestore'], pid: string, name: string, charge: number) =>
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
    assert.equal(wins.length, 1, 'Exactly one eligible pro must win the race');
    assert.equal(losses.length, 1, 'Exactly one eligible pro must be rejected');
    console.log('PASS [8] Batched dispatch notifications succeeded, duplicate notification ID blocked & atomic first-pro acceptance race passed');

    // 9. Repair Card ownership & relational validation
    await assertFails(setDoc(doc(userB, 'repairCards', 'card_cross_user'), {
      id: 'card_cross_user', requestId: 'req_1', userId: 'user_b', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userB, 'repairCards', 'card_forged_owner'), {
      id: 'card_forged_owner', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_missing_req'), {
      id: 'card_missing_req', requestId: 'req_does_not_exist', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_wrong_pro'), {
      id: 'card_wrong_pro', requestId: 'req_1', userId: 'user_a', proId: 'pro_2',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'repairCards', 'card_wrong_cat'), {
      id: 'card_wrong_cat', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'electrical', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'repairCards', 'card_by_pro'), {
      id: 'card_by_pro', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'repairCards', 'card_valid_1'), {
      id: 'card_valid_1', requestId: 'req_1', userId: 'user_a', proId: 'pro_1',
      categoryId: 'plumbing', resolutionStatus: 'RESOLVED', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'repairCards', 'card_valid_1'), {
      requestId: 'req_race', updatedAt: serverTimestamp(),
    }));
    console.log('PASS [9] Repair Card ownership/relational checks (cross-user, forged owner, missing req, wrong pro, wrong cat, pro create, immutable link blocked; valid create allowed)');

    // 10. Admin governance check
    await assertSucceeds(updateDoc(doc(admin, 'professionals', 'pro_unverified'), {
      isEligible: true, verificationStatus: 'Fully Eligible', updatedAt: serverTimestamp(),
    }));
    console.log('PASS [10] Admin governance update succeeded');

    // 11. Mappls location validation & private coordinate isolation
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 99, lng: 77.64, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 12.97, lng: 200, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 0, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      serviceRadiusKm: 150, updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(pro1, 'professionals', 'pro_1'), {
      lat: 12.9716, lng: 77.6412, city: 'Bengaluru', state: 'Karnataka',
      postalCode: '560038', eLoc: 'MMI001', serviceRadiusKm: 12,
      formattedAddress: 'Indiranagar, Bengaluru', locationUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    // Customer can save structured coordinates + eLoc inside private/address, while invalid coords fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_race', 'private', 'address'), {
      fullAddress: 'Flat 401, Indiranagar', latitude: -95, longitude: 77.64, updatedAt: serverTimestamp(),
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
      mediaType: 'video', storageProvider: 'LOCAL_PREVIEW_ONLY', createdAt: serverTimestamp(),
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
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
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
      granted: true, noticeVersion: '2026-12-v1', source: 'PRIVACY_CENTER', recordedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(admin, 'consentRecords', 'cns_1')));

    // Privacy requests: owner creates RECEIVED only; cannot forge responseNote or COMPLETED
    await assertFails(setDoc(doc(userA, 'privacyRequests', 'prv_spoof'), {
      id: 'prv_spoof', userId: 'user_a', userRole: 'USER', requestType: 'ERASURE', status: 'COMPLETED',
      subject: 'Fake completion', details: 'Testing spoof', responseNote: 'Forged',
      acknowledgementDueAt: '2026-12-25T00:00:00Z', resolutionDueAt: '2027-01-22T00:00:00Z',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(userA, 'privacyRequests', 'prv_1'), {
      id: 'prv_1', userId: 'user_a', userRole: 'USER', requestType: 'DATA_EXPORT', status: 'RECEIVED',
      subject: 'Export my data', details: 'DPDP access request',
      acknowledgementDueAt: '2026-12-25T00:00:00Z', resolutionDueAt: '2027-01-22T00:00:00Z',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userB, 'privacyRequests', 'prv_1')));
    await assertFails(updateDoc(doc(userA, 'privacyRequests', 'prv_1'), {
      status: 'COMPLETED', responseNote: 'Self-completed', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(admin, 'privacyRequests', 'prv_1'), {
      status: 'ACKNOWLEDGED', responseNote: 'Acknowledged within 48h SLA.', updatedAt: serverTimestamp(),
    }));

    // Incident registers & data retention runs: strictly ADMIN-ONLY
    await assertFails(setDoc(doc(userA, 'incidentRegisters', 'inc_spoof'), {
      id: 'inc_spoof', title: 'Unauthorized incident', framework: 'CERT_IN_CYBER', severity: 'HIGH',
      category: 'Test', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
      certInRequired: true, dpdpBreachRequired: false, containmentSummary: 'x', evidencePreserved: true,
      createdBy: 'user_a', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(admin, 'incidentRegisters', 'inc_1'), {
      id: 'inc_1', title: 'Drill CERT-In + DPDP test', framework: 'DUAL_TRACK', severity: 'MEDIUM',
      category: 'Drill', status: 'OPEN', detectedAt: '2026-12-23T06:00:00Z',
      certInRequired: true, certInDueAt: '2026-12-23T12:00:00Z',
      dpdpBreachRequired: true, dpdpInitialNoticeStatus: 'PENDING', dpdpDetailedDueAt: '2026-12-26T06:00:00Z',
      containmentSummary: 'Tabletop exercise.', evidencePreserved: true,
      createdBy: 'admin_uid', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userA, 'incidentRegisters', 'inc_1')));
    await assertFails(getDoc(doc(pro1, 'incidentRegisters', 'inc_1')));
    await assertSucceeds(setDoc(doc(admin, 'dataRetentionRuns', 'ret_1'), {
      id: 'ret_1', runMode: 'DRY_RUN', scope: 'test', evaluatedCount: 2,
      eligibleForAnonymisation: 1, heldForLegalException: 1, summary: 'Dry run',
      executedBy: 'admin_uid', createdAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(userA, 'dataRetentionRuns', 'ret_1')));
    await assertFails(updateDoc(doc(admin, 'dataRetentionRuns', 'ret_1'), { summary: 'Tampered' }));
    console.log('PASS [13] Compliance collections (consent, privacyRequests, incidentRegisters, retentionRuns) locked down');

    // 14. Counterparty agreement spoof, role forgery, path/version mismatch & unsafe evidence URLs
    // On req_race (agreementVersion: 1, proAgreedVersion: 1, userAgreedVersion: 0):
    // Pro cannot spoof userAgreedVersion to 1 without customer consent
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_race'), {
      userAgreedVersion: 1, updatedAt: serverTimestamp(),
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
      proAgreedVersion: 2, updatedAt: serverTimestamp(),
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
      createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_http'), {
      id: 'ev_http', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'photo', storageProvider: 'CLOUDINARY', url: 'http://insecure.example.com/a.jpg',
      createdAt: serverTimestamp(),
    }));
    console.log('PASS [14] Counterparty agreement spoofing, role forgery, path/version mismatch & unsafe evidence URLs blocked');

    // 15. Root-level hardening: complaint forgery, role-separated transitions, live OTP write locks & create-time sensitive fields
    // Complaint against uninvolved pro or nonexistent request must fail
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_wrong_pro'), {
      id: 'cmp_wrong_pro', requestId: 'req_1', raisedBy: 'user_a', againstProId: 'pro_2',
      status: 'OPEN', reason: 'Wrong pro spoof', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userB, 'complaints', 'cmp_outsider'), {
      id: 'cmp_outsider', requestId: 'req_1', raisedBy: 'user_b', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Outsider complaint', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_missing_req'), {
      id: 'cmp_missing_req', requestId: 'req_does_not_exist', raisedBy: 'user_a', againstProId: 'pro_1',
      status: 'OPEN', reason: 'Nonexistent booking', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    // Pre-populating OTP or payment/price fields on serviceRequest create must fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_prefill_otp'), {
      id: 'req_prefill_otp', repairId: 'REP-PRE-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Leaky valve',
      status: 'SUBMITTED', agreementVersion: 0, startOtp: '1234',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    // Non-demo live booking: neither customer nor assigned pro may write startOtp/completionOtp
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      startOtp: '9999', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_1'), {
      completionOtp: '9999', updatedAt: serverTimestamp(),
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
      status: 'PROVIDER_ARRIVED', updatedAt: serverTimestamp(),
    }));
    // Unauthorized customer transitions from PROVIDER_ARRIVED (req_1) -> START_OTP_VERIFIED / BEFORE_EVIDENCE_PENDING MUST fail
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'START_OTP_VERIFIED', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_1'), {
      status: 'BEFORE_EVIDENCE_PENDING', updatedAt: serverTimestamp(),
    }));
    // Legitimate counterpart: assigned pro CAN transition CONFIRMED -> PROVIDER_ARRIVED
    await assertSucceeds(updateDoc(doc(pro1, 'serviceRequests', 'req_confirmed_guard'), {
      status: 'PROVIDER_ARRIVED', updatedAt: serverTimestamp(),
    }));
    // Unauthenticated client cannot read or update protected bookings
    const unauth = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauth, 'serviceRequests', 'req_1')));
    await assertFails(updateDoc(doc(unauth, 'serviceRequests', 'req_1'), {
      status: 'CANCELLED', updatedAt: serverTimestamp(),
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
      status: 'ESTIMATE_APPROVED', updatedAt: serverTimestamp(),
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
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_bad_type'), {
      id: 'ev_bad_type', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'executable', storageProvider: 'CLOUDINARY',
      createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'evidence', 'ev_bad_provider'), {
      id: 'ev_bad_provider', repairId: 'REP-1001', stage: 'BEFORE', uploaderId: 'pro_1',
      mediaType: 'video', storageProvider: 'UNKNOWN_BUCKET',
      createdAt: serverTimestamp(),
    }));
    // Assigned booking complaint with againstProId: null must fail
    await assertFails(setDoc(doc(userA, 'complaints', 'cmp_null_pro'), {
      id: 'cmp_null_pro', requestId: 'req_1', raisedBy: 'user_a', againstProId: null,
      status: 'OPEN', reason: 'Bypass assigned pro check', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    // Unsafe photoUrl scheme on user profile must fail
    await assertFails(updateDoc(doc(userA, 'users', 'user_a'), {
      photoUrl: 'javascript:alert(1)', updatedAt: serverTimestamp(),
    }));
    // Oversized repairCard text field must fail
    await assertFails(setDoc(doc(userA, 'repairCards', 'REP-BIG-1'), {
      id: 'REP-BIG-1', requestId: 'req_1', userId: 'user_a', proId: 'pro_1', categoryId: 'plumbing',
      resolutionStatus: 'RESOLVED', problemText: 'x'.repeat(2500),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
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
      body: 'Should be rejected on closed booking', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_closed', 'evidence', 'ev_after_close'), {
      id: 'ev_after_close', repairId: 'REP-CLOSED-1', stage: 'AFTER', uploaderId: 'pro_1',
      mediaType: 'video', storageProvider: 'CLOUDINARY', createdAt: serverTimestamp(),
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
    await assertFails(getDoc(doc(admin, 'verificationChallenges', 'vch_test_1')));
    await assertFails(setDoc(doc(userA, 'verificationChallenges', 'vch_spoof'), { status: 'VERIFIED' }));
    await assertFails(getDoc(doc(admin, 'counters', 'complaints_2026')));
    await assertFails(setDoc(doc(userA, 'counters', 'complaints_2026'), { seq: 999 }));
    // complaint messages: participants read PARTICIPANTS only, never INTERNAL_ADMIN; admin reads both; no client writes
    await assertSucceeds(getDoc(doc(userA, 'complaints', 'cmp_ok', 'messages', 'cm_pub')));
    await assertSucceeds(getDoc(doc(pro1, 'complaints', 'cmp_ok', 'messages', 'cm_pub')));
    await assertFails(getDoc(doc(userB, 'complaints', 'cmp_ok', 'messages', 'cm_pub')));
    await assertFails(getDoc(doc(pro2, 'complaints', 'cmp_ok', 'messages', 'cm_pub')));
    await assertFails(getDoc(doc(userA, 'complaints', 'cmp_ok', 'messages', 'cm_priv')));
    await assertFails(getDoc(doc(pro1, 'complaints', 'cmp_ok', 'messages', 'cm_priv')));
    await assertSucceeds(getDoc(doc(admin, 'complaints', 'cmp_ok', 'messages', 'cm_priv')));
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
      status: 'PRO_RESPONDED', proResponse: 'Should fail cleanly', updatedAt: serverTimestamp(),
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
    await assertFails(getDoc(doc(admin, 'providerSlotLocks', 'lock_test_1')));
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
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro2, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(admin, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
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
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    // Non-zero slotProposalVersion on create MUST fail
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_forged_ver'), {
      id: 'req_forged_ver', repairId: 'REP-FV-1', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Forged version',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 5,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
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
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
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
    }));
    // Regular TEXT message still allowed for participants
    await assertSucceeds(setDoc(doc(userA, 'serviceRequests', 'req_sched', 'messages', 'msg_text_ok'), {
      id: 'msg_text_ok', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Hello, can we do 10 AM?', messageType: 'TEXT', createdAt: serverTimestamp(),
    }));
    // Non-pro customer CANNOT write providerAvailability; invalid workingDays/blockedDates/blockedPeriods denied
    await assertFails(setDoc(doc(userA, 'providerAvailability', 'user_a'), {
      proId: 'user_a', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Funday'],
      startHour: 9, endHour: 18, blockedDates: [], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: ['not-a-date'], blockedPeriods: [], updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon'],
      startHour: 9, endHour: 18, blockedDates: [],
      blockedPeriods: [{ id: 'b1', date: '2026-12-28', startTime: '14:00', endTime: '13:00' }],
      updatedAt: serverTimestamp(),
    }));
    // Client writes to providerAvailability are strictly forbidden even for valid schemas
    await assertFails(setDoc(doc(pro1, 'providerAvailability', 'pro_1'), {
      proId: 'pro_1', timezone: 'Asia/Kolkata', workingDays: ['Mon', 'Tue'],
      startHour: 9, endHour: 18, blockedDates: ['2026-12-30'],
      blockedPeriods: [{ id: 'b1', date: '2026-12-28', startTime: '13:00', endTime: '14:00', reason: 'Lunch' }],
      updatedAt: serverTimestamp(),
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
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(admin, 'serviceRequests', 'req_lock_conf'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(userA, 'serviceRequests', 'req_lock_arr'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(pro1, 'serviceRequests', 'req_lock_prog'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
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
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_apr31'), {
      id: 'req_apr31', repairId: 'REP-A31', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: 'Apr 31',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-04-31', startTime: '10:00', endTime: '11:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-04-30T04:30:00.000Z', endUtc: '2026-04-30T05:30:00.000Z',
      },
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(userA, 'serviceRequests', 'req_2hr_slot'), {
      id: 'req_2hr_slot', repairId: 'REP-2H', userId: 'user_a', userName: 'User A',
      assignedProId: null, categoryId: 'plumbing', problemText: '2 hour window',
      status: 'SENT_TO_PROVIDERS', agreementVersion: 0, slotProposalVersion: 0,
      requestedSlot: {
        date: '2026-12-28', startTime: '10:00', endTime: '12:00', timezone: 'Asia/Kolkata',
        startUtc: '2026-12-28T04:30:00.000Z', endUtc: '2026-12-28T06:30:00.000Z',
      },
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    console.log('PASS [20] P0 #2 & P1 B: Direct client CANCELLED on lock-holding states, Feb 30 / Apr 31 dates & multi-hour requestedSlot blocked');

    console.log('ALL FIRESTORE EMULATOR SECURITY, CONCURRENCY & AGREEMENT TESTS PASSED.');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Firestore Emulator test suite failed:', err);
  process.exit(1);
});
