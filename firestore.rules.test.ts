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
    // Pro confirms v2 -> booking becomes CONFIRMED -> exact address unlocked ONLY for pro_1
    const confirmV2 = writeBatch(pro1);
    confirmV2.update(doc(pro1, 'serviceRequests', 'req_1', 'agreements', 'v2'), {
      proConfirmed: true, updatedAt: serverTimestamp(),
    });
    confirmV2.update(doc(pro1, 'serviceRequests', 'req_1'), {
      proAgreedVersion: 2, status: 'CONFIRMED', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(confirmV2.commit());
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
    console.log('PASS [6-7] Invalid transitions blocked, mutual agreement v1->v2 invalidation/locking, post-CONFIRMED address release & PROVIDER_ARRIVED transition');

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

    console.log('ALL FIRESTORE EMULATOR SECURITY, CONCURRENCY & AGREEMENT TESTS PASSED.');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Firestore Emulator test suite failed:', err);
  process.exit(1);
});
