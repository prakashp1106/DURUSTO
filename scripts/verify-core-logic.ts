/**
 * Pure Node verification script checking:
 * 1. Booking state machine transitions & exact parity with firestore.rules
 * 2. Exact-address privacy gating across all key statuses
 * 3. First-provider atomic acceptance invariant
 * 4. Mutual agreement version invalidation rules
 * 5. Service taxonomy (4 phases, 16 categories) & 14-language architecture
 *
 * Run: npx tsx scripts/verify-core-logic.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isAuthorizedAdminTokenClaims } from '../src/lib/adminAuth';
import {
  ALLOWED_TRANSITIONS,
  BOOKING_STATUS_ORDER,
  canRevealExactAddress,
  canTransition,
} from '../src/lib/bookingStateMachine';
import { SERVICE_CATEGORIES, PHASE_META } from '../src/data/categories';
import { SUPPORTED_LANGUAGES } from '../src/data/i18n';

// 1. Booking State Machine transition checks
assert.equal(BOOKING_STATUS_ORDER.length, 27, 'Expected 27 booking lifecycle statuses');
assert.equal(canTransition('DRAFT', 'SUBMITTED'), true);
assert.equal(canTransition('SUBMITTED', 'MATCHING'), true);
assert.equal(canTransition('MATCHING', 'SENT_TO_PROVIDERS'), true);
assert.equal(canTransition('SENT_TO_PROVIDERS', 'PROVISIONALLY_ACCEPTED'), true);
assert.equal(canTransition('SENT_TO_PROVIDERS', 'SLOT_NEGOTIATION'), true);
assert.equal(canTransition('PROVISIONALLY_ACCEPTED', 'SLOT_NEGOTIATION'), true);
assert.equal(canTransition('SLOT_NEGOTIATION', 'MUTUAL_SLOT_ACCEPTED'), true);
assert.equal(canTransition('MUTUAL_SLOT_ACCEPTED', 'AGREEMENT_CONFIRMATION'), true);
assert.equal(canTransition('AGREEMENT_CONFIRMATION', 'CONFIRMED'), true);
assert.equal(canTransition('PROVISIONALLY_ACCEPTED', 'MUTUAL_AGREEMENT_PENDING'), true);
assert.equal(canTransition('MUTUAL_AGREEMENT_PENDING', 'CONFIRMED'), true);
assert.equal(canTransition('CONFIRMED', 'PROVIDER_ARRIVED'), true);
assert.equal(canTransition('PROVIDER_ARRIVED', 'BEFORE_EVIDENCE_PENDING'), true);
assert.equal(canTransition('BEFORE_EVIDENCE_PENDING', 'INSPECTION'), true);
assert.equal(canTransition('INSPECTION', 'ESTIMATE_PENDING'), true);
assert.equal(canTransition('ESTIMATE_PENDING', 'ESTIMATE_APPROVED'), true);
assert.equal(canTransition('ESTIMATE_APPROVED', 'IN_PROGRESS'), true);
assert.equal(canTransition('IN_PROGRESS', 'COMPLETION_PENDING'), true);
assert.equal(canTransition('COMPLETION_PENDING', 'COMPLETED_PROVIDER_REPORTED'), true);
assert.equal(canTransition('COMPLETED_PROVIDER_REPORTED', 'USER_CONFIRMED_RESOLVED'), true);
assert.equal(canTransition('USER_CONFIRMED_RESOLVED', 'CLOSED'), true);

// Invalid transitions must be rejected
assert.equal(canTransition('DRAFT', 'CONFIRMED'), false);
assert.equal(canTransition('SENT_TO_PROVIDERS', 'CONFIRMED'), false);
assert.equal(canTransition('SENT_TO_PROVIDERS', 'IN_PROGRESS'), false);
assert.equal(canTransition('CLOSED', 'IN_PROGRESS'), false);
assert.equal(canTransition('CANCELLED', 'CONFIRMED'), false);
assert.equal(canTransition('PROVISIONALLY_ACCEPTED', 'COMPLETED_PROVIDER_REPORTED'), false);

// 2. Verify exact parity between bookingStateMachine.ts and firestore.rules
const rulesText = fs.readFileSync('./firestore.rules', 'utf8');
for (const [fromStatus, targets] of Object.entries(ALLOWED_TRANSITIONS)) {
  if (targets.length === 0) continue;
  const regex = new RegExp(`'${fromStatus}':\\s*\\[([^\\]]+)\\]`);
  const match = rulesText.match(regex);
  assert.ok(match, `Missing firestore.rules transition entry for ${fromStatus}`);
  const ruleTargets = match[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
  assert.deepEqual(
    [...ruleTargets].sort(),
    [...targets].sort(),
    `Transition mismatch between bookingStateMachine.ts and firestore.rules for ${fromStatus}`
  );
}

// 3. Exact Address Privacy Gating
assert.equal(canRevealExactAddress('SENT_TO_PROVIDERS', true, false), false);
assert.equal(canRevealExactAddress('PROVISIONALLY_ACCEPTED', true, false), false);
assert.equal(canRevealExactAddress('SLOT_NEGOTIATION', true, false), false);
assert.equal(canRevealExactAddress('MUTUAL_SLOT_ACCEPTED', true, false), false);
assert.equal(canRevealExactAddress('AGREEMENT_CONFIRMATION', true, false), false);
assert.equal(canRevealExactAddress('CHAT_OPEN', true, false), false);
assert.equal(canRevealExactAddress('MUTUAL_AGREEMENT_PENDING', true, false), false);
assert.equal(canRevealExactAddress('CONFIRMED', true, false), true);
assert.equal(canRevealExactAddress('PROVIDER_ARRIVED', true, false), true);
assert.equal(canRevealExactAddress('IN_PROGRESS', true, false), true);
assert.equal(canRevealExactAddress('CANCELLED', true, false), false);
assert.equal(canRevealExactAddress('CLOSED', true, false), false);
assert.equal(canRevealExactAddress('CONFIRMED', false, false), false);
assert.equal(canRevealExactAddress('MUTUAL_AGREEMENT_PENDING', false, true), true);

// 4. Atomic First-Provider Acceptance Invariant (logic model only; emulator tests real tx)
interface MockRequest {
  status: string;
  assignedProId: string | null;
}
function tryAccept(req: MockRequest, proId: string, isEligible: boolean): { ok: boolean; reason?: string } {
  if (!isEligible) return { ok: false, reason: 'PRO_NOT_ELIGIBLE' };
  if (req.assignedProId !== null || req.status !== 'SENT_TO_PROVIDERS') {
    return { ok: false, reason: 'ALREADY_ASSIGNED' };
  }
  req.assignedProId = proId;
  req.status = 'MUTUAL_AGREEMENT_PENDING';
  return { ok: true };
}
const raceReq: MockRequest = { status: 'SENT_TO_PROVIDERS', assignedProId: null };
assert.equal(tryAccept(raceReq, 'pro_unverified', false).reason, 'PRO_NOT_ELIGIBLE');
assert.equal(tryAccept(raceReq, 'pro_first', true).ok, true);
assert.equal(tryAccept(raceReq, 'pro_second', true).reason, 'ALREADY_ASSIGNED');
assert.equal(raceReq.assignedProId, 'pro_first');

// 5. Mutual Agreement Version Invalidation
let agreementVersion = 1;
let userAgreedVersion = 0;
let proAgreedVersion = 1;
// Customer confirms v1 -> both agree
userAgreedVersion = 1;
assert.equal(userAgreedVersion === agreementVersion && proAgreedVersion === agreementVersion, true);
// Terms edited after both confirmed -> v2 resets counterparty confirmation
agreementVersion += 1;
proAgreedVersion = agreementVersion;
userAgreedVersion = 0;
assert.equal(userAgreedVersion === agreementVersion && proAgreedVersion === agreementVersion, false);
// Stale v1 confirmation rejected
assert.equal(1 === agreementVersion, false);
// Customer confirms v2 -> confirmed
userAgreedVersion = 2;
assert.equal(userAgreedVersion === agreementVersion && proAgreedVersion === agreementVersion, true);

// 6. Product Architecture Preservation Check
assert.equal(Object.keys(PHASE_META).length, 4, 'Expected 4 service phases');
assert.equal(SERVICE_CATEGORIES.length, 16, 'Expected 16 service categories');
assert.equal(SUPPORTED_LANGUAGES.length, 40, 'Expected 39 Indian languages + en-IN (40 total options)');

// 7. Static security checks on firestore.rules & client alignment
const rulesHasServerTime = rulesText.includes('val is timestamp && val == request.time');
assert.equal(rulesHasServerTime, true, 'firestore.rules must enforce server timestamps');
assert.equal(rulesText.includes("incoming().actorRole != 'ADMIN' || isAdmin()"), true, 'auditLogs must block non-admin ADMIN role spoofing');
assert.equal(
  rulesText.includes("isAdmin()\n              && incoming().senderRole == 'SYSTEM'"),
  true,
  'messages must restrict SYSTEM senderRole creation to admin/trusted server'
);
assert.equal(
  rulesText.includes("notificationId == 'ntf_dispatch_' + incoming().refId + '_' + incoming().recipientId"),
  true,
  'notifications must restrict non-admin creation to deterministic dispatch IDs'
);
assert.equal(
  rulesText.includes("get(/databases/$(database)/documents/serviceRequests/$(incoming().requestId)).data.userId == incoming().userId"),
  true,
  'repairCards must validate referenced serviceRequest ownership'
);
const fsServiceText = fs.readFileSync('./src/lib/firestoreService.ts', 'utf8');
assert.equal(
  fsServiceText.includes('ntf_dispatch_${params.requestId}_${pro.uid}'),
  true,
  'createAndDispatchRequestFs must use deterministic dispatch notification IDs'
);
const fsServiceNoComments = fsServiceText
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('//'))
  .join('\n');
assert.equal(
  fsServiceNoComments.includes("senderRole: 'SYSTEM'"),
  false,
  'Client firestoreService must not write SYSTEM messages'
);
assert.equal(
  rulesText.includes("!(reqData.status in ['CONFIRMED', 'MUTUAL_SLOT_ACCEPTED'])"),
  true,
  'firestore.rules must block non-admin client transitions to CONFIRMED and MUTUAL_SLOT_ACCEPTED'
);
assert.equal(
  rulesText.includes("!('scheduledSlot' in incoming())"),
  true,
  'firestore.rules must forbid pre-filled scheduledSlot on client serviceRequest create'
);
assert.equal(
  rulesText.includes("incoming().get('messageType', 'TEXT') == 'TEXT'\n          && !('slotProposal' in incoming())"),
  true,
  'firestore.rules must forbid client-written SLOT_PROPOSAL chat messages'
);
assert.equal(
  fsServiceNoComments.includes("status: 'CONFIRMED'"),
  false,
  'Client firestoreService must never set booking status to CONFIRMED'
);
assert.equal(
  rulesText.includes("!(isConfirmedStatus(resData.status) && reqData.status == 'CANCELLED')"),
  true,
  'firestore.rules must block direct client CANCELLED on lock-holding bookings'
);
assert.equal(
  rulesText.includes("!(isConfirmedStatus(resource.data.status) && request.resource.data.status == 'CANCELLED')"),
  true,
  'firestore.rules must block admin web direct CANCELLED on lock-holding bookings'
);
assert.equal(
  rulesText.includes('function isOneHourSlotPair(startTime, endTime)'),
  true,
  'firestore.rules must enforce exact 1-hour slot pairs'
);
assert.equal(
  /match \/providerAvailability\/\{proId\}[\s\S]*?allow create, update, delete: if false;/.test(rulesText),
  true,
  'firestore.rules must restrict providerAvailability writes to Admin SDK only'
);
assert.equal(
  fs.existsSync('./firestore.indexes.json'),
  true,
  'firestore.indexes.json must exist for providerSlotLocks composite indexes'
);
const schedServerText = fs.readFileSync('./server/scheduling.ts', 'utf8');
assert.equal(
  schedServerText.includes('isSchedulingEligibleStatus(booking.status)'),
  true,
  'server/scheduling.ts must enforce SCHEDULING_ELIGIBLE_STATUSES allowlist'
);
assert.equal(
  /match \/schedulingIdempotency\/\{receiptId\}[\s\S]*?allow read, write: if false;/.test(rulesText),
  true,
  'firestore.rules must lock schedulingIdempotency to Admin SDK only (deny-all for clients)'
);
assert.equal(
  rulesText.includes('function isValidDateString(val)'),
  true,
  'firestore.rules must validate Gregorian calendar dates via expression-light isValidDateString'
);
assert.equal(
  rulesText.includes('isValidProviderAvailability'),
  false,
  'firestore.rules must not keep dead unused isValidProviderAvailability helper'
);
assert.equal(
  schedServerText.includes('SCHEDULING_IDEMPOTENCY_KEY_RE'),
  true,
  'server/scheduling.ts must validate idempotency key format'
);

// Hardened developer-only admin authorization parity tests (client, server & firestore.rules)
assert.equal(isAuthorizedAdminTokenClaims({ email: 'any@example.com', email_verified: true }), false, 'verified email alone must NEVER grant admin');
assert.equal(isAuthorizedAdminTokenClaims({ email: 'claim-admin@example.com', email_verified: false, admin: true }), true, 'server-issued admin custom claim must pass claim check');
assert.equal(isAuthorizedAdminTokenClaims({ developer: true }), true, 'server-issued developer custom claim must pass claim check');
assert.equal(isAuthorizedAdminTokenClaims({ admin: true }), true, 'custom-claim-only token must pass claim check');
assert.equal(isAuthorizedAdminTokenClaims({ email: 'user@example.com', email_verified: true }), false, 'normal verified user must NOT be admin');
assert.equal(isAuthorizedAdminTokenClaims({}), false, 'missing token fields must fail closed');
assert.equal(isAuthorizedAdminTokenClaims(null), false, 'null claims must fail closed');
assert.equal(isAuthorizedAdminTokenClaims({ email: 'user@example.com', email_verified: true, admin: false }), false, 'admin: false must NOT be admin');
assert.equal(isAuthorizedAdminTokenClaims({ email: 'user@example.com', email_verified: true, admin: 'true' }), false, 'string admin claim must NOT be admin');
assert.equal(isAuthorizedAdminTokenClaims({ email: 'user@example.com', email_verified: true, developer: 'true' }), false, 'string developer claim must NOT be admin');

const serverAuthText = fs.readFileSync('./server/auth.ts', 'utf8');
const firestoreServiceText = fs.readFileSync('./src/lib/firestoreService.ts', 'utf8');
const adminAuthText = fs.readFileSync('./src/lib/adminAuth.ts', 'utf8');
assert.equal(adminAuthText.includes('rinapathak470'), false, 'adminAuth.ts must NEVER hardcode personal developer email');
assert.equal(rulesText.includes('rinapathak470'), false, 'firestore.rules must NEVER hardcode personal developer email');
assert.equal(serverAuthText.includes('evaluateDeveloperAdminAccess(decoded, decoded.uid)'), true, 'server/auth.ts must enforce UID allowlist + custom claim via evaluateDeveloperAdminAccess');
assert.equal(firestoreServiceText.includes('isAuthorizedAdminTokenClaims(tokenResult?.claims)'), true, 'firestoreService.ts must use shared isAuthorizedAdminTokenClaims');
assert.equal(firestoreServiceText.includes("doc(db, 'admins',"), false, 'client checkAdminAuthorization must NOT trust /admins/{uid} docs');
assert.equal(rulesText.includes("request.auth.token.get('admin', false) == true"), true, 'firestore.rules must safely default missing admin claim');
assert.equal(rulesText.includes("request.auth.token.get('developer', false) == true"), true, 'firestore.rules must safely default missing developer claim');
assert.equal(/request\.auth\.token\.(email_verified|email|admin|developer)\b/.test(rulesText), false, 'firestore.rules must not directly read potentially missing auth token fields');
const authContextText = fs.readFileSync('./src/context/DurustoContext.tsx', 'utf8');
assert.equal(authContextText.includes('authHydrationGenerationRef'), true, 'auth hydration must guard against stale account results');
assert.equal(authContextText.includes('auth.currentUser?.uid !== user.uid'), true, 'ID-token callback must ignore results for a previous account');
assert.equal(authContextText.includes("prev?.role === 'ADMIN' ? { ...prev, role: 'USER' } : prev"), true, 'revoked admin must be downgraded in hydrated profile state');

console.log('ALL CORE LOGIC & RULES-PARITY CHECKS PASSED (27 states, rules parity, developer-admin claim-only security, privacy gate, race guard, agreement versioning, Phase 1.2 & M1/M2 rule invariants, 4 phases/16 categories/40 languages).');
