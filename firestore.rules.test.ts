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

    // 4. Private conversation access & sender spoofing prevention
    await assertFails(getDoc(doc(pro2, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertFails(getDoc(doc(userB, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertSucceeds(getDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_1')));
    await assertFails(setDoc(doc(pro1, 'serviceRequests', 'req_1', 'messages', 'msg_spoof'), {
      id: 'msg_spoof', senderId: 'user_a', senderName: 'User A', senderRole: 'USER',
      body: 'Spoofed message', createdAt: serverTimestamp(),
    }));

    // 5. Role escalation, self-eligibility & Admin-only protections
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
    await assertFails(setDoc(doc(userA, 'notifications', 'ntf_fake'), {
      id: 'ntf_fake', recipientId: 'admin_uid', recipientRole: 'ADMIN', title: 'Spam',
      body: 'Fake', read: false, createdAt: serverTimestamp(),
    }));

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
    await assertSucceeds(dispatch.commit());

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
        tx.set(doc(client, 'serviceRequests', 'req_race', 'messages', `sys_${pid}`), {
          id: `sys_${pid}`, senderId: 'system', senderName: 'DURUSTO', senderRole: 'SYSTEM',
          body: `${name} accepted provisionally.`, createdAt: serverTimestamp(),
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

    // 9. Admin governance check
    await assertSucceeds(updateDoc(doc(admin, 'professionals', 'pro_unverified'), {
      isEligible: true, verificationStatus: 'Fully Eligible', updatedAt: serverTimestamp(),
    }));

    console.log('ALL FIRESTORE EMULATOR SECURITY, CONCURRENCY & AGREEMENT TESTS PASSED.');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error('Firestore Emulator test suite failed:', err);
  process.exit(1);
});
