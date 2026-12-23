# DURUSTO Security Specification & Red-Team Audit Summary

## Core Data Invariants
1. A user cannot self-assign `role: 'ADMIN'` or alter their `role` after account creation.
2. A Service Professional cannot self-verify or set `isEligible: true` or change `verificationStatus` outside onboarding states.
3. Exact customer addresses live in `/serviceRequests/{requestId}/private/address` and are readable only by the customer, an admin, or the assigned professional **after** booking status reaches `CONFIRMED` or later.
4. A booking cannot transition to `CONFIRMED` unless both `userAgreedVersion` and `proAgreedVersion` equal the latest `agreementVersion`.
5. Only the first eligible invited professional can transition `assignedProId` from `null` to their UID under status `SENT_TO_PROVIDERS`.
6. A Service Professional cannot mark a booking `USER_CONFIRMED_RESOLVED` or `PARTIALLY_RESOLVED`.
7. Professional verification records live in `/professionals/{uid}/private/verification` and are never publicly readable.
8. Audit logs are append-only (`update` and `delete` denied).

## Red-Team Checks Applied
- **Shadow Update / Ghost Fields**: Blocked via `keys().hasOnly(...)` on create and `diff(existing()).affectedKeys().hasOnly(...)` on update.
- **Email Spoofing**: `isAdmin()` requires `request.auth.token.email_verified == true`.
- **PII Blanket Reads**: No blanket `allow read: if isSignedIn()` on `/users`, `/users/{uid}/private/info`, `/professionals/{uid}/private/verification`, or `/serviceRequests/{requestId}/private/address`.
- **Query Trust**: All `allow list` rules explicitly evaluate `existing().userId`, `existing().assignedProId`, `existing().proId`, `existing().recipientId`, or `isAdmin()`.
- **ID Poisoning**: Single-document operations validate `isValidId(id)`.

## Remaining Production Hardening Recommendations
Before opening DURUSTO broadly in production, review and test `firestore.rules` using the Firebase Emulator Suite (`@firebase/rules-unit-testing`), move OTP generation/verification and Cloudinary signed upload secrets strictly server-side with Firebase Admin ID token verification, and add automated abuse monitoring.
