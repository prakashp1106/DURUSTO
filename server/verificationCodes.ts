/**
 * Server-Authoritative In-App 6-Digit Start & Completion Verification Code Engine.
 *
 * Security design (zero SMS / zero Phone Auth dependency):
 * - Independent 6-digit numeric codes generated with `crypto.randomInt(100_000, 1_000_000)`.
 * - Bound to: booking requestId/repairId, purpose (`START_SERVICE` | `COMPLETE_SERVICE`),
 *   customerUid, assignedProId, and agreementVersion.
 * - Storage:
 *   - Verification digest: HMAC-SHA256(OTP_HMAC_SECRET, challengeId|repairId|purpose|code)
 *   - Customer-displayable encrypted copy: AES-256-GCM using a key derived via HKDF-SHA256
 *     from `OTP_HMAC_SECRET`. Decrypted ONLY inside the customer-authorized endpoint.
 *   - Non-sensitive 2-digit prefix (`prefix2`) stored for assigned-professional hint (`87 ••••`).
 *   - Plaintext 6-digit code is NEVER written to Firestore, logs, audit events, errors, or admin APIs.
 * - Production fail-closed:
 *   - When `NODE_ENV === 'production'`, missing or short (<16 chars) `OTP_HMAC_SECRET`
 *     immediately returns `503 VERIFICATION_SECRET_MISSING`.
 * - Atomic state transitions:
 *   - All issue, regenerate, verify, expire, and revoke operations execute atomically
 *     through `VerificationChallengeStore.runAtomic(...)` (Firestore `runTransaction()` in prod).
 *   - Completion code verification NEVER auto-marks customer resolution (`RESOLVED`).
 */
import crypto from 'node:crypto';
import { getAdminFirestore } from './authority';
import { logSecurityEvent } from './security';

export type VerificationCodePurpose = 'START_SERVICE' | 'COMPLETE_SERVICE';

export type VerificationCodeStatus =
  | 'ACTIVE'
  | 'VERIFIED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'LOCKED'
  | 'SUPERSEDED';

export type VerificationAuditAction =
  | 'START_CODE_ISSUED'
  | 'START_CODE_VERIFICATION_FAILED'
  | 'START_CODE_VERIFIED'
  | 'COMPLETION_CODE_ISSUED'
  | 'COMPLETION_CODE_VERIFICATION_FAILED'
  | 'COMPLETION_CODE_VERIFIED'
  | 'CODE_EXPIRED'
  | 'CODE_REVOKED'
  | 'CODE_REGENERATED';

export const CUSTOMER_CODE_WARNING =
  'Share this code with your assigned service professional only when you are ready to begin the service.';
export const CUSTOMER_COMPLETION_CODE_WARNING =
  'Share this completion handover code only after inspecting the work. Confirming handover does not automatically mark the problem as resolved.';
export const WRONG_CODE_MESSAGE =
  'Incorrect verification code. Please check with the customer.';

export const CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
export const CODE_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
export const MAX_REGENERATIONS_PER_HOUR = 5;

const ALLOWED_START_ISSUE_STATUSES = new Set([
  'CONFIRMED',
  'PROVIDER_ARRIVED',
]);

const ALLOWED_COMPLETION_ISSUE_STATUSES = new Set([
  'IN_PROGRESS',
  'AFTER_EVIDENCE_PENDING',
  'COMPLETION_PENDING',
]);

const NON_REVOCABLE_TERMINAL = new Set(['VERIFIED', 'REVOKED', 'EXPIRED', 'SUPERSEDED']);

export interface StoredVerificationChallenge {
  id: string;
  requestId: string;
  repairId: string;
  purpose: VerificationCodePurpose;
  customerUid: string;
  assignedProId: string;
  agreementVersion: number;
  codeHmac: string;
  encryptedCode: string; // base64(iv).base64(authTag).base64(ciphertext)
  prefix2: string; // Exactly first 2 digits, for assigned pro UI hint only
  status: VerificationCodeStatus;
  attemptsUsed: number;
  maxAttempts: number;
  lockedUntilMs: number | null;
  expiresAtMs: number;
  issuedAtMs: number;
  issuedByUid: string;
  verifiedAtMs: number | null;
  verifiedByProId: string | null;
  revokedAtMs: number | null;
  revokedReason: string | null;
  idempotencyKey: string | null;
  generationCount: number;
  updatedAtMs: number;
}

export interface StoredBookingSnapshot {
  id: string;
  repairId: string;
  userId: string;
  assignedProId: string | null;
  assignedProName: string | null;
  status: string;
  agreementVersion: number;
  userAgreedVersion: number;
  proAgreedVersion: number;
  startCodeVerifiedAt?: string | null;
  startCodeVerifiedByProId?: string | null;
  completionCodeVerifiedAt?: string | null;
  completionCodeVerifiedByProId?: string | null;
  proReportedCompletionAt?: string | null;
  finalReportedPrice?: number | null;
  warrantyNote?: string | null;
  timeline: Array<{ at: string; actor: string; label: string; status: string }>;
}

export interface VerificationAuditEvent {
  id: string;
  actorId: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  action: VerificationAuditAction;
  targetType: 'BOOKING';
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface VerificationTxContext {
  getBooking(requestIdOrRepairId: string): Promise<StoredBookingSnapshot | null>;
  getChallengesForBooking(requestId: string, purpose: VerificationCodePurpose): Promise<StoredVerificationChallenge[]>;
  saveChallenge(challenge: StoredVerificationChallenge): Promise<void>;
  updateBooking(requestId: string, patch: Record<string, unknown>): Promise<void>;
  updateRepairCardIfExists(repairId: string, patch: Record<string, unknown>): Promise<void>;
  appendAuditEvent(event: VerificationAuditEvent): Promise<void>;
}

export interface VerificationChallengeStore {
  readonly mode: 'FIRESTORE_ADMIN' | 'INJECTED_MOCK';
  runAtomic<T>(fn: (tx: VerificationTxContext) => Promise<T>): Promise<T>;
}

export class VerificationStoreUnavailableError extends Error {
  constructor(message = 'VERIFICATION_STORE_UNAVAILABLE') {
    super(message);
    this.name = 'VerificationStoreUnavailableError';
  }
}

export class VerificationSecretMissingError extends Error {
  constructor() {
    super('VERIFICATION_SECRET_MISSING');
    this.name = 'VerificationSecretMissingError';
  }
}

let testStore: VerificationChallengeStore | null = null;
let devEphemeralSecret: string | null = null;

export function setTestVerificationStore(store: VerificationChallengeStore | null): void {
  if (store !== null && process.env.NODE_ENV === 'production') {
    throw new Error('TEST_VERIFICATION_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  testStore = store;
}

export function resolveCodeSecret(): { secret: string; ephemeral: boolean } {
  const envSecret = (process.env.OTP_HMAC_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return { secret: envSecret, ephemeral: false };
  }
  // Strict fail-closed requirement in production (unless explicitly running isolated unit test with mock store)
  if (process.env.NODE_ENV === 'production') {
    throw new VerificationSecretMissingError();
  }
  if (!devEphemeralSecret) {
    devEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return { secret: devEphemeralSecret, ephemeral: true };
}

export function isVerificationCodeSecretConfigured(): boolean {
  return (process.env.OTP_HMAC_SECRET || '').trim().length >= 16;
}

function deriveEncryptionKey(secret: string): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    Buffer.from('durusto-verification-code-salt-v1', 'utf8'),
    Buffer.from('durusto-customer-code-aes256gcm', 'utf8'),
    32
  );
  return Buffer.from(derived);
}

export function computeCodeHmac(
  secret: string,
  params: { challengeId: string; repairId: string; purpose: VerificationCodePurpose; code: string }
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${params.challengeId}|${params.repairId}|${params.purpose}|${params.code}`)
    .digest('hex');
}

export function encryptCodeForCustomer(secret: string, code: string, aad: string): string {
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptCodeForCustomer(secret: string, blob: string, aad: string): string {
  const parts = blob.split('.');
  if (parts.length !== 3) throw new Error('CORRUPT_ENCRYPTED_CODE');
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveEncryptionKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function buildAad(requestId: string, repairId: string, purpose: VerificationCodePurpose, customerUid: string): string {
  return `${requestId}|${repairId}|${purpose}|${customerUid}`;
}

function auditId(): string {
  return `aud_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
}

function challengeId(): string {
  return `vch_${crypto.randomBytes(12).toString('hex')}`;
}

function isFirestoreErrorRetryableOrIam(err: unknown): boolean {
  return Boolean(err);
}

function createFirestoreVerificationStore(): VerificationChallengeStore {
  return {
    mode: 'FIRESTORE_ADMIN',
    async runAtomic<T>(fn: (tx: VerificationTxContext) => Promise<T>): Promise<T> {
      let db: ReturnType<typeof getAdminFirestore>;
      try {
        db = getAdminFirestore();
      } catch (err) {
        throw new VerificationStoreUnavailableError(
          err instanceof Error ? err.message : 'FIRESTORE_ADMIN_NOT_INITIALIZED'
        );
      }
      try {
        return await db.runTransaction(async (fTx) => {
          const ctx: VerificationTxContext = {
            async getBooking(requestIdOrRepairId: string) {
              const directRef = db.collection('serviceRequests').doc(requestIdOrRepairId);
              const directSnap = await fTx.get(directRef);
              if (directSnap.exists) {
                const d = directSnap.data() || {};
                return mapBooking(directSnap.id, d);
              }
              const qSnap = await fTx.get(
                db.collection('serviceRequests').where('repairId', '==', requestIdOrRepairId).limit(1)
              );
              if (qSnap.empty) return null;
              const doc = qSnap.docs[0];
              return mapBooking(doc.id, doc.data() || {});
            },
            async getChallengesForBooking(requestId: string, purpose: VerificationCodePurpose) {
              const qSnap = await fTx.get(
                db
                  .collection('verificationChallenges')
                  .where('requestId', '==', requestId)
                  .where('purpose', '==', purpose)
              );
              return qSnap.docs.map((doc) => doc.data() as StoredVerificationChallenge);
            },
            async saveChallenge(challenge: StoredVerificationChallenge) {
              fTx.set(db.collection('verificationChallenges').doc(challenge.id), challenge);
            },
            async updateBooking(requestId: string, patch: Record<string, unknown>) {
              fTx.update(db.collection('serviceRequests').doc(requestId), {
                ...patch,
                updatedAt: new Date(),
              });
            },
            async updateRepairCardIfExists(repairId: string, patch: Record<string, unknown>) {
              const ref = db.collection('repairCards').doc(repairId);
              const snap = await fTx.get(ref);
              if (snap.exists) {
                fTx.update(ref, { ...patch, updatedAt: new Date() });
              }
            },
            async appendAuditEvent(event: VerificationAuditEvent) {
              fTx.set(db.collection('auditLogs').doc(event.id), {
                ...event,
                createdAt: new Date(),
              });
            },
          };
          return fn(ctx);
        });
      } catch (err) {
        if (err instanceof VerificationStoreUnavailableError || err instanceof VerificationSecretMissingError) {
          throw err;
        }
        if (isFirestoreErrorRetryableOrIam(err)) {
          throw new VerificationStoreUnavailableError(
            err instanceof Error ? err.message : 'FIRESTORE_TX_FAILED'
          );
        }
        throw err;
      }
    },
  };
}

function mapBooking(id: string, d: Record<string, unknown>): StoredBookingSnapshot {
  return {
    id,
    repairId: String(d.repairId || id),
    userId: String(d.userId || ''),
    assignedProId: d.assignedProId ? String(d.assignedProId) : null,
    assignedProName: d.assignedProName ? String(d.assignedProName) : null,
    status: String(d.status || ''),
    agreementVersion: Number(d.agreementVersion || 0),
    userAgreedVersion: Number(d.userAgreedVersion || 0),
    proAgreedVersion: Number(d.proAgreedVersion || 0),
    startCodeVerifiedAt: d.startCodeVerifiedAt ? String(d.startCodeVerifiedAt) : null,
    startCodeVerifiedByProId: d.startCodeVerifiedByProId ? String(d.startCodeVerifiedByProId) : null,
    completionCodeVerifiedAt: d.completionCodeVerifiedAt ? String(d.completionCodeVerifiedAt) : null,
    completionCodeVerifiedByProId: d.completionCodeVerifiedByProId ? String(d.completionCodeVerifiedByProId) : null,
    proReportedCompletionAt: d.proReportedCompletionAt ? String(d.proReportedCompletionAt) : null,
    finalReportedPrice: typeof d.finalReportedPrice === 'number' ? d.finalReportedPrice : null,
    warrantyNote: d.warrantyNote ? String(d.warrantyNote) : null,
    timeline: Array.isArray(d.timeline)
      ? (d.timeline as Array<{ at: string; actor: string; label: string; status: string }>)
      : [],
  };
}

export function getActiveVerificationStore(): VerificationChallengeStore {
  return testStore ?? createFirestoreVerificationStore();
}

export interface IssueCodeResult {
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  challengeId?: string;
  purpose?: VerificationCodePurpose;
  repairId?: string;
  prefix2?: string;
  masked?: string;
  expiresAt?: string;
  attemptsRemaining?: number;
  bookingStatus?: string;
  regenerated?: boolean;
  idempotentReplay?: boolean;
}

/**
 * Generates or regenerates a 6-digit Start or Completion verification code.
 * - Strictly invoked ONLY by the assigned professional (or admin/system when testing/recovering).
 * - Start code: only after booking is CONFIRMED (agreement confirmed) or PROVIDER_ARRIVED.
 * - Completion code: only when booking is in IN_PROGRESS / AFTER_EVIDENCE_PENDING / COMPLETION_PENDING.
 * - Never returns the full 6-digit code in the response!
 */
export async function issueVerificationCode(params: {
  actorUid: string;
  actorRole: 'SERVICE_PROFESSIONAL' | 'ADMIN';
  repairIdOrRequestId: string;
  purpose: VerificationCodePurpose;
  regenerate?: boolean;
  idempotencyKey?: string;
  nowMs?: number;
  store?: VerificationChallengeStore;
}): Promise<IssueCodeResult> {
  let secret: string;
  try {
    secret = resolveCodeSecret().secret;
  } catch (err) {
    if (err instanceof VerificationSecretMissingError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'VERIFICATION_SECRET_MISSING',
        message: 'Verification code secret is not configured on the server.',
      };
    }
    throw err;
  }

  const store = params.store ?? getActiveVerificationStore();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  try {
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(params.repairIdOrRequestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      }

      if (!booking.assignedProId) {
        return {
          ok: false,
          statusCode: 409,
          code: 'NO_ASSIGNED_PROFESSIONAL',
          message: 'A verification code can only be issued after a professional is assigned.',
        };
      }

      if (params.actorRole !== 'ADMIN' && booking.assignedProId !== params.actorUid) {
        return {
          ok: false,
          statusCode: 403,
          code: 'NOT_ASSIGNED_PROFESSIONAL',
          message: 'Only the assigned service professional may request this verification code.',
        };
      }

      const allowedStatuses =
        params.purpose === 'START_SERVICE' ? ALLOWED_START_ISSUE_STATUSES : ALLOWED_COMPLETION_ISSUE_STATUSES;
      if (!allowedStatuses.has(booking.status)) {
        return {
          ok: false,
          statusCode: 409,
          code: 'INVALID_BOOKING_STATE',
          message:
            params.purpose === 'START_SERVICE'
              ? 'Start code can only be generated after the booking is CONFIRMED.'
              : 'Completion code can only be generated during active service completion.',
        };
      }

      if (
        params.purpose === 'START_SERVICE' &&
        (booking.agreementVersion < 1 ||
          booking.userAgreedVersion !== booking.agreementVersion ||
          booking.proAgreedVersion !== booking.agreementVersion)
      ) {
        return {
          ok: false,
          statusCode: 409,
          code: 'MUTUAL_AGREEMENT_REQUIRED',
          message: 'Both customer and professional must confirm the latest agreement before generating a start code.',
        };
      }

      const existing = await tx.getChallengesForBooking(booking.id, params.purpose);

      // Idempotency replay returns non-sensitive masked metadata only (never full code)
      if (params.idempotencyKey) {
        const replayMatch = existing.find((c) => c.idempotencyKey === params.idempotencyKey);
        if (replayMatch) {
          return {
            ok: true,
            statusCode: 200,
            code: 'CODE_IDEMPOTENT_REPLAY',
            message: 'Verification code already issued for this request.',
            challengeId: replayMatch.id,
            purpose: replayMatch.purpose,
            repairId: replayMatch.repairId,
            prefix2: replayMatch.prefix2,
            masked: `${replayMatch.prefix2} ••••`,
            expiresAt: new Date(replayMatch.expiresAtMs).toISOString(),
            attemptsRemaining: Math.max(0, replayMatch.maxAttempts - replayMatch.attemptsUsed),
            bookingStatus: booking.status,
            idempotentReplay: true,
          };
        }
      }

      // Already verified for this booking lifecycle step -> block duplicate generation
      const verifiedAlready = existing.some((c) => c.status === 'VERIFIED');
      if (verifiedAlready) {
        return {
          ok: false,
          statusCode: 409,
          code: 'CODE_ALREADY_VERIFIED',
          message: 'This verification step has already been completed.',
        };
      }

      // Expire stale active challenges
      for (const ch of existing) {
        if (ch.status === 'ACTIVE' && nowMs >= ch.expiresAtMs) {
          await tx.saveChallenge({ ...ch, status: 'EXPIRED', updatedAtMs: nowMs });
          await tx.appendAuditEvent({
            id: auditId(),
            actorId: 'system',
            actorRole: 'SYSTEM',
            action: 'CODE_EXPIRED',
            targetType: 'BOOKING',
            targetId: booking.repairId,
            summary: `${params.purpose} verification code expired before verification.`,
            createdAt: nowIso,
          });
          ch.status = 'EXPIRED';
        }
      }

      const active = existing
        .filter((c) => c.status === 'ACTIVE' || (c.status === 'LOCKED' && c.lockedUntilMs !== null && nowMs < c.lockedUntilMs))
        .sort((a, b) => b.issuedAtMs - a.issuedAtMs)[0];

      // Enforce hourly regeneration cap
      const oneHourAgo = nowMs - 60 * 60 * 1000;
      const recentIssues = existing.filter((c) => c.issuedAtMs >= oneHourAgo).length;
      if (recentIssues >= MAX_REGENERATIONS_PER_HOUR) {
        return {
          ok: false,
          statusCode: 429,
          code: 'CODE_REGENERATION_LIMIT',
          message: 'Too many code generation attempts. Please wait before requesting a new code.',
        };
      }

      if (active) {
        if (active.status === 'LOCKED' && active.lockedUntilMs !== null && nowMs < active.lockedUntilMs) {
          return {
            ok: false,
            statusCode: 423,
            code: 'CODE_LOCKED',
            message: 'Verification is temporarily locked due to too many failed attempts. Please try again later.',
          };
        }
        if (!params.regenerate) {
          return {
            ok: true,
            statusCode: 200,
            code: 'CODE_ALREADY_ACTIVE',
            message: 'An active verification code is already available for the customer.',
            challengeId: active.id,
            purpose: active.purpose,
            repairId: active.repairId,
            prefix2: active.prefix2,
            masked: `${active.prefix2} ••••`,
            expiresAt: new Date(active.expiresAtMs).toISOString(),
            attemptsRemaining: Math.max(0, active.maxAttempts - active.attemptsUsed),
            bookingStatus: booking.status,
          };
        }
        if (nowMs - active.issuedAtMs < CODE_RESEND_COOLDOWN_MS) {
          return {
            ok: false,
            statusCode: 429,
            code: 'CODE_RESEND_COOLDOWN',
            message: 'Please wait at least 30 seconds before regenerating the verification code.',
          };
        }
        // Atomically supersede previous active challenge
        await tx.saveChallenge({
          ...active,
          status: 'SUPERSEDED',
          revokedAtMs: nowMs,
          revokedReason: 'REGENERATED',
          updatedAtMs: nowMs,
        });
      }

      // Independent CSPRNG 6-digit numeric code (100000..999999)
      const numericCode = String(crypto.randomInt(100_000, 1_000_000));
      const id = challengeId();
      const aad = buildAad(booking.id, booking.repairId, params.purpose, booking.userId);
      const codeHmac = computeCodeHmac(secret, {
        challengeId: id,
        repairId: booking.repairId,
        purpose: params.purpose,
        code: numericCode,
      });
      const encryptedCode = encryptCodeForCustomer(secret, numericCode, aad);
      const prefix2 = numericCode.slice(0, 2);
      const expiresAtMs = nowMs + CODE_TTL_MS;

      const newChallenge: StoredVerificationChallenge = {
        id,
        requestId: booking.id,
        repairId: booking.repairId,
        purpose: params.purpose,
        customerUid: booking.userId,
        assignedProId: booking.assignedProId,
        agreementVersion: booking.agreementVersion,
        codeHmac,
        encryptedCode,
        prefix2,
        status: 'ACTIVE',
        attemptsUsed: 0,
        maxAttempts: CODE_MAX_ATTEMPTS,
        lockedUntilMs: null,
        expiresAtMs,
        issuedAtMs: nowMs,
        issuedByUid: params.actorUid,
        verifiedAtMs: null,
        verifiedByProId: null,
        revokedAtMs: null,
        revokedReason: null,
        idempotencyKey: params.idempotencyKey ?? null,
        generationCount: existing.length + 1,
        updatedAtMs: nowMs,
      };

      await tx.saveChallenge(newChallenge);

      // Move booking status forward safely when first issuing start or completion code
      let nextStatus = booking.status;
      let timelineLabel = '';
      if (params.purpose === 'START_SERVICE' && booking.status === 'CONFIRMED') {
        nextStatus = 'PROVIDER_ARRIVED';
        timelineLabel = 'Professional arrived and requested 6-digit start verification code';
      } else if (params.purpose === 'COMPLETE_SERVICE' && booking.status === 'IN_PROGRESS') {
        nextStatus = 'COMPLETION_PENDING';
        timelineLabel = 'Professional requested 6-digit completion handover code';
      } else if (params.purpose === 'COMPLETE_SERVICE' && booking.status === 'AFTER_EVIDENCE_PENDING') {
        nextStatus = 'COMPLETION_PENDING';
        timelineLabel = 'Professional requested 6-digit completion handover code';
      }

      if (nextStatus !== booking.status) {
        await tx.updateBooking(booking.id, {
          status: nextStatus,
          timeline: [
            ...booking.timeline,
            { at: nowIso, actor: booking.assignedProName || 'Assigned Professional', label: timelineLabel, status: nextStatus },
          ],
        });
      }

      await tx.appendAuditEvent({
        id: auditId(),
        actorId: params.actorUid,
        actorRole: params.actorRole,
        action: active
          ? 'CODE_REGENERATED'
          : params.purpose === 'START_SERVICE'
            ? 'START_CODE_ISSUED'
            : 'COMPLETION_CODE_ISSUED',
        targetType: 'BOOKING',
        targetId: booking.repairId,
        summary: `${params.purpose} 6-digit verification code ${active ? 'regenerated (prior code invalidated)' : 'issued'} for booking ${booking.repairId}.`,
        createdAt: nowIso,
      });

      logSecurityEvent({
        level: 'INFO',
        code: 'VERIFICATION_CODE_ISSUED',
        meta: {
          repairId: booking.repairId,
          purpose: params.purpose,
          regenerated: Boolean(active),
          actorUid: params.actorUid,
        },
      });

      return {
        ok: true,
        statusCode: 201,
        code: active ? 'CODE_REGENERATED' : 'CODE_ISSUED',
        message: 'Verification code generated and made available to the customer in-app.',
        challengeId: id,
        purpose: params.purpose,
        repairId: booking.repairId,
        prefix2,
        masked: `${prefix2} ••••`,
        expiresAt: new Date(expiresAtMs).toISOString(),
        attemptsRemaining: CODE_MAX_ATTEMPTS,
        bookingStatus: nextStatus,
        regenerated: Boolean(active),
      };
    });
  } catch (err) {
    if (err instanceof VerificationStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'VERIFICATION_STORE_UNAVAILABLE',
        message: 'Verification service is temporarily unavailable.',
      };
    }
    throw err;
  }
}

export interface CustomerCodeViewResult {
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  verificationCode?: string;
  purpose?: VerificationCodePurpose;
  repairId?: string;
  status?: VerificationCodeStatus;
  warning?: string;
  expiresAt?: string;
  verifiedAt?: string | null;
}

/**
 * Customer-ONLY endpoint to read the full 6-digit verification code in-app.
 * Strictly blocks assigned professionals, other customers, and admins.
 */
export async function getCustomerVerificationCode(params: {
  actorUid: string;
  repairIdOrRequestId: string;
  purpose: VerificationCodePurpose;
  nowMs?: number;
  store?: VerificationChallengeStore;
}): Promise<CustomerCodeViewResult> {
  let secret: string;
  try {
    secret = resolveCodeSecret().secret;
  } catch (err) {
    if (err instanceof VerificationSecretMissingError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'VERIFICATION_SECRET_MISSING',
        message: 'Verification code secret is not configured on the server.',
      };
    }
    throw err;
  }

  const store = params.store ?? getActiveVerificationStore();
  const nowMs = params.nowMs ?? Date.now();

  try {
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(params.repairIdOrRequestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      }

      // STRICT: ONLY the owning customer may retrieve the full 6-digit code.
      // Professionals and admins are deliberately denied!
      if (booking.userId !== params.actorUid) {
        return {
          ok: false,
          statusCode: 403,
          code: 'CUSTOMER_ONLY_RESOURCE',
          message: 'Only the booking customer can view the full verification code.',
        };
      }

      const challenges = await tx.getChallengesForBooking(booking.id, params.purpose);
      const latest = challenges.sort((a, b) => b.issuedAtMs - a.issuedAtMs)[0];
      if (!latest) {
        return {
          ok: false,
          statusCode: 404,
          code: 'NO_ACTIVE_CODE',
          message: 'No verification code has been requested yet for this stage.',
        };
      }

      if (latest.status === 'ACTIVE' && nowMs >= latest.expiresAtMs) {
        await tx.saveChallenge({ ...latest, status: 'EXPIRED', updatedAtMs: nowMs });
        return {
          ok: false,
          statusCode: 410,
          code: 'CODE_EXPIRED',
          message: 'Verification code has expired. Ask your professional to request a new code.',
          status: 'EXPIRED',
        };
      }

      if (latest.status === 'VERIFIED') {
        return {
          ok: true,
          statusCode: 200,
          code: 'CODE_ALREADY_VERIFIED',
          message: 'This verification code has already been used.',
          repairId: latest.repairId,
          purpose: latest.purpose,
          status: 'VERIFIED',
          verifiedAt: latest.verifiedAtMs ? new Date(latest.verifiedAtMs).toISOString() : null,
        };
      }

      if (latest.status === 'REVOKED' || latest.status === 'SUPERSEDED') {
        return {
          ok: false,
          statusCode: 410,
          code: 'CODE_REVOKED',
          message: 'This verification code is no longer valid.',
          status: latest.status,
        };
      }

      if (latest.status === 'LOCKED') {
        return {
          ok: false,
          statusCode: 423,
          code: 'CODE_LOCKED',
          message: 'This verification code is locked after repeated failed attempts. Ask for a new code once unlocked.',
          status: 'LOCKED',
        };
      }

      const aad = buildAad(booking.id, booking.repairId, params.purpose, booking.userId);
      const plaintext = decryptCodeForCustomer(secret, latest.encryptedCode, aad);

      return {
        ok: true,
        statusCode: 200,
        code: 'CODE_AVAILABLE',
        message: 'Verification code retrieved for booking customer.',
        verificationCode: plaintext,
        purpose: latest.purpose,
        repairId: latest.repairId,
        status: latest.status,
        warning:
          params.purpose === 'START_SERVICE'
            ? CUSTOMER_CODE_WARNING
            : CUSTOMER_COMPLETION_CODE_WARNING,
        expiresAt: new Date(latest.expiresAtMs).toISOString(),
      };
    });
  } catch (err) {
    if (err instanceof VerificationStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'VERIFICATION_STORE_UNAVAILABLE',
        message: 'Verification service is temporarily unavailable.',
      };
    }
    throw err;
  }
}

export interface ProviderHintResult {
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  repairId?: string;
  purpose?: VerificationCodePurpose;
  status?: VerificationCodeStatus;
  prefix2?: string;
  masked?: string;
  expiresAt?: string;
  attemptsRemaining?: number;
  verifiedAt?: string | null;
}

/**
 * Assigned-professional-only masked hint endpoint.
 * NEVER returns remaining 4 digits or full 6-digit code.
 */
export async function getProviderCodeHint(params: {
  actorUid: string;
  actorRole: 'SERVICE_PROFESSIONAL' | 'ADMIN';
  repairIdOrRequestId: string;
  purpose: VerificationCodePurpose;
  nowMs?: number;
  store?: VerificationChallengeStore;
}): Promise<ProviderHintResult> {
  const store = params.store ?? getActiveVerificationStore();
  const nowMs = params.nowMs ?? Date.now();

  try {
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(params.repairIdOrRequestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
      }

      if (params.actorRole !== 'ADMIN' && booking.assignedProId !== params.actorUid) {
        return {
          ok: false,
          statusCode: 403,
          code: 'NOT_ASSIGNED_PROFESSIONAL',
          message: 'Only the assigned service professional may view this masked hint.',
        };
      }

      const challenges = await tx.getChallengesForBooking(booking.id, params.purpose);
      const latest = challenges.sort((a, b) => b.issuedAtMs - a.issuedAtMs)[0];
      if (!latest) {
        return {
          ok: false,
          statusCode: 404,
          code: 'NO_ACTIVE_CODE',
          message: 'No verification code has been issued yet for this step.',
        };
      }

      let effectiveStatus = latest.status;
      if (effectiveStatus === 'ACTIVE' && nowMs >= latest.expiresAtMs) {
        await tx.saveChallenge({ ...latest, status: 'EXPIRED', updatedAtMs: nowMs });
        effectiveStatus = 'EXPIRED';
      }

      return {
        ok: true,
        statusCode: 200,
        code: effectiveStatus === 'VERIFIED' ? 'CODE_ALREADY_VERIFIED' : 'HINT_AVAILABLE',
        message: 'Masked prefix retrieved.',
        repairId: latest.repairId,
        purpose: latest.purpose,
        status: effectiveStatus,
        prefix2: latest.prefix2,
        masked: `${latest.prefix2} ••••`,
        expiresAt: new Date(latest.expiresAtMs).toISOString(),
        attemptsRemaining: Math.max(0, latest.maxAttempts - latest.attemptsUsed),
        verifiedAt: latest.verifiedAtMs ? new Date(latest.verifiedAtMs).toISOString() : null,
      };
    });
  } catch (err) {
    if (err instanceof VerificationStoreUnavailableError) {
      return {
        ok: false,
        statusCode: 503,
        code: 'VERIFICATION_STORE_UNAVAILABLE',
        message: 'Verification service is temporarily unavailable.',
      };
    }
    throw err;
  }
}

export interface VerifyCodeResult {
  ok: boolean;
  verified: boolean;
  statusCode: number;
  code: string;
  message: string;
  repairId?: string;
  purpose?: VerificationCodePurpose;
  verifiedAt?: string;
  attemptsRemaining?: number;
  bookingStatus?: string;
}

/**
 * Atomic single-use verification of a 6-digit Start or Completion code submitted by the assigned pro.
 * - Never reveals the expected code.
 * - Wrong code always returns exact message: "Incorrect verification code. Please check with the customer."
 * - Completion verification transitions to `COMPLETED_PROVIDER_REPORTED` ONLY — NEVER sets customer `RESOLVED`!
 */
export async function verifyVerificationCode(params: {
  actorUid: string;
  actorName?: string;
  repairIdOrRequestId: string;
  purpose: VerificationCodePurpose;
  enteredCode: string;
  finalReportedPrice?: number;
  warrantyNote?: string;
  nowMs?: number;
  store?: VerificationChallengeStore;
}): Promise<VerifyCodeResult> {
  const cleanCode = params.enteredCode.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      verified: false,
      statusCode: 400,
      code: 'CODE_INVALID_FORMAT',
      message: WRONG_CODE_MESSAGE,
    };
  }

  let secret: string;
  try {
    secret = resolveCodeSecret().secret;
  } catch (err) {
    if (err instanceof VerificationSecretMissingError) {
      return {
        ok: false,
        verified: false,
        statusCode: 503,
        code: 'VERIFICATION_SECRET_MISSING',
        message: 'Verification code secret is not configured on the server.',
      };
    }
    throw err;
  }

  const store = params.store ?? getActiveVerificationStore();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  try {
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(params.repairIdOrRequestId);
      if (!booking) {
        return {
          ok: false,
          verified: false,
          statusCode: 404,
          code: 'BOOKING_NOT_FOUND',
          message: 'Booking not found.',
        };
      }

      if (!booking.assignedProId || booking.assignedProId !== params.actorUid) {
        return {
          ok: false,
          verified: false,
          statusCode: 403,
          code: 'NOT_ASSIGNED_PROFESSIONAL',
          message: 'Only the assigned service professional can verify this code.',
        };
      }

      const challenges = await tx.getChallengesForBooking(booking.id, params.purpose);
      const latest = challenges.sort((a, b) => b.issuedAtMs - a.issuedAtMs)[0];

      if (!latest) {
        return {
          ok: false,
          verified: false,
          statusCode: 404,
          code: 'NO_ACTIVE_CODE',
          message: 'No active verification code exists for this booking step.',
        };
      }

      if (latest.status === 'VERIFIED') {
        return {
          ok: false,
          verified: false,
          statusCode: 409,
          code: 'CODE_REPLAYED',
          message: 'This verification code has already been used.',
        };
      }

      if (latest.status === 'REVOKED' || latest.status === 'SUPERSEDED') {
        return {
          ok: false,
          verified: false,
          statusCode: 410,
          code: 'CODE_REVOKED',
          message: 'This verification code is no longer valid.',
        };
      }

      const allowedVerifyStatuses =
        params.purpose === 'START_SERVICE'
          ? ALLOWED_START_ISSUE_STATUSES
          : ALLOWED_COMPLETION_ISSUE_STATUSES;
      if (!allowedVerifyStatuses.has(booking.status)) {
        return {
          ok: false,
          verified: false,
          statusCode: 409,
          code: 'INVALID_BOOKING_STATE',
          message:
            params.purpose === 'START_SERVICE'
              ? 'Booking is no longer in a valid state for start verification.'
              : 'Booking is no longer in a valid state for completion verification.',
        };
      }

      // Cross-binding sanity checks
      if (
        latest.requestId !== booking.id ||
        latest.repairId !== booking.repairId ||
        latest.purpose !== params.purpose ||
        latest.assignedProId !== params.actorUid ||
        latest.customerUid !== booking.userId ||
        latest.agreementVersion !== booking.agreementVersion
      ) {
        return {
          ok: false,
          verified: false,
          statusCode: 403,
          code: 'CHALLENGE_BINDING_MISMATCH',
          message: 'Verification code is no longer bound to this booking assignment.',
        };
      }

      if (latest.status === 'LOCKED' && latest.lockedUntilMs !== null && nowMs < latest.lockedUntilMs) {
        return {
          ok: false,
          verified: false,
          statusCode: 423,
          code: 'CODE_LOCKED',
          message: 'Verification temporarily locked due to too many failed attempts. Please try again later.',
          attemptsRemaining: 0,
        };
      }

      if (nowMs >= latest.expiresAtMs || latest.status === 'EXPIRED') {
        if (latest.status !== 'EXPIRED') {
          await tx.saveChallenge({ ...latest, status: 'EXPIRED', updatedAtMs: nowMs });
          await tx.appendAuditEvent({
            id: auditId(),
            actorId: params.actorUid,
            actorRole: 'SERVICE_PROFESSIONAL',
            action: 'CODE_EXPIRED',
            targetType: 'BOOKING',
            targetId: booking.repairId,
            summary: `${params.purpose} verification code expired before successful check.`,
            createdAt: nowIso,
          });
        }
        return {
          ok: false,
          verified: false,
          statusCode: 410,
          code: 'CODE_EXPIRED',
          message: 'Verification code has expired. Request a fresh code.',
        };
      }

      const candidateHmac = computeCodeHmac(secret, {
        challengeId: latest.id,
        repairId: latest.repairId,
        purpose: latest.purpose,
        code: cleanCode,
      });

      const matched = timingSafeHexEqual(candidateHmac, latest.codeHmac);
      if (!matched) {
        const nextAttempts = latest.attemptsUsed + 1;
        const locked = nextAttempts >= latest.maxAttempts;
        await tx.saveChallenge({
          ...latest,
          attemptsUsed: nextAttempts,
          status: locked ? 'LOCKED' : 'ACTIVE',
          lockedUntilMs: locked ? nowMs + CODE_LOCKOUT_MS : null,
          updatedAtMs: nowMs,
        });
        await tx.appendAuditEvent({
          id: auditId(),
          actorId: params.actorUid,
          actorRole: 'SERVICE_PROFESSIONAL',
          action:
            params.purpose === 'START_SERVICE'
              ? 'START_CODE_VERIFICATION_FAILED'
              : 'COMPLETION_CODE_VERIFICATION_FAILED',
          targetType: 'BOOKING',
          targetId: booking.repairId,
          summary: `${params.purpose} verification attempt failed (${nextAttempts}/${latest.maxAttempts})${locked ? ' — challenge locked' : ''}.`,
          createdAt: nowIso,
        });
        logSecurityEvent({
          level: 'WARN',
          code: 'VERIFICATION_CODE_FAILED',
          meta: {
            repairId: booking.repairId,
            purpose: params.purpose,
            attemptsUsed: nextAttempts,
            locked,
            actorUid: params.actorUid,
          },
        });
        return {
          ok: false,
          verified: false,
          statusCode: locked ? 423 : 400,
          code: locked ? 'CODE_LOCKED' : 'CODE_INVALID',
          message: locked
            ? 'Verification temporarily locked due to too many failed attempts. Please try again later.'
            : WRONG_CODE_MESSAGE,
          attemptsRemaining: Math.max(0, latest.maxAttempts - nextAttempts),
        };
      }

      // Single-use consumption + booking state update
      await tx.saveChallenge({
        ...latest,
        status: 'VERIFIED',
        verifiedAtMs: nowMs,
        verifiedByProId: params.actorUid,
        updatedAtMs: nowMs,
      });

      const actorLabel = params.actorName || booking.assignedProName || 'Assigned Professional';
      const nextStatus =
        params.purpose === 'START_SERVICE' ? 'BEFORE_EVIDENCE_PENDING' : 'COMPLETED_PROVIDER_REPORTED';

      const bookingPatch: Record<string, unknown> = {
        status: nextStatus,
        timeline: [
          ...booking.timeline,
          {
            at: nowIso,
            actor: actorLabel,
            label:
              params.purpose === 'START_SERVICE'
                ? '6-digit Start Code verified by server — proceed to before-service evidence & work'
                : `6-digit Completion Code verified by server (handover only) — awaiting customer outcome confirmation`,
            status: nextStatus,
          },
        ],
      };

      const cardPatch: Record<string, unknown> = {};
      if (params.purpose === 'START_SERVICE') {
        bookingPatch.startCodeVerifiedAt = nowIso;
        bookingPatch.startCodeVerifiedByProId = params.actorUid;
        cardPatch.startVerificationStatus = 'VERIFIED';
        cardPatch.startVerifiedAt = nowIso;
      } else {
        bookingPatch.completionCodeVerifiedAt = nowIso;
        bookingPatch.completionCodeVerifiedByProId = params.actorUid;
        bookingPatch.proReportedCompletionAt = nowIso;
        if (typeof params.finalReportedPrice === 'number' && Number.isFinite(params.finalReportedPrice) && params.finalReportedPrice >= 0) {
          bookingPatch.finalReportedPrice = Math.round(params.finalReportedPrice);
        }
        if (typeof params.warrantyNote === 'string') {
          bookingPatch.warrantyNote = params.warrantyNote.trim().slice(0, 300);
        }
        cardPatch.completionVerificationStatus = 'VERIFIED';
        cardPatch.completionVerifiedAt = nowIso;
        cardPatch.proReportedCompletionAt = nowIso;
      }

      await tx.updateBooking(booking.id, bookingPatch);
      await tx.updateRepairCardIfExists(booking.repairId, cardPatch);

      await tx.appendAuditEvent({
        id: auditId(),
        actorId: params.actorUid,
        actorRole: 'SERVICE_PROFESSIONAL',
        action:
          params.purpose === 'START_SERVICE' ? 'START_CODE_VERIFIED' : 'COMPLETION_CODE_VERIFIED',
        targetType: 'BOOKING',
        targetId: booking.repairId,
        summary:
          params.purpose === 'START_SERVICE'
            ? `6-digit Start Code verified and consumed once for booking ${booking.repairId}.`
            : `6-digit Completion Code verified and consumed once for booking ${booking.repairId}. Awaiting explicit customer resolution.`,
        createdAt: nowIso,
      });

      logSecurityEvent({
        level: 'INFO',
        code: 'VERIFICATION_CODE_VERIFIED',
        meta: {
          repairId: booking.repairId,
          purpose: params.purpose,
          actorUid: params.actorUid,
          nextStatus,
        },
      });

      return {
        ok: true,
        verified: true,
        statusCode: 200,
        code: 'CODE_VERIFIED',
        message:
          params.purpose === 'START_SERVICE'
            ? 'Start verification code confirmed. You may proceed to before-service evidence and work.'
            : 'Completion handover code confirmed. Awaiting customer resolution decision.',
        repairId: booking.repairId,
        purpose: params.purpose,
        verifiedAt: nowIso,
        bookingStatus: nextStatus,
      };
    });
  } catch (err) {
    if (err instanceof VerificationStoreUnavailableError) {
      return {
        ok: false,
        verified: false,
        statusCode: 503,
        code: 'VERIFICATION_STORE_UNAVAILABLE',
        message: 'Verification service is temporarily unavailable.',
      };
    }
    throw err;
  }
}

/**
 * Revokes any active Start/Completion code for a booking (on cancellation, reassignment, or admin intervention).
 */
export async function revokeBookingVerificationCodes(params: {
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN' | 'SYSTEM';
  repairIdOrRequestId: string;
  purpose?: VerificationCodePurpose;
  reason: string;
  nowMs?: number;
  store?: VerificationChallengeStore;
}): Promise<{ ok: boolean; statusCode: number; code: string; revokedCount: number }> {
  const store = params.store ?? getActiveVerificationStore();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const purposes: VerificationCodePurpose[] = params.purpose
    ? [params.purpose]
    : ['START_SERVICE', 'COMPLETE_SERVICE'];

  try {
    return await store.runAtomic(async (tx) => {
      const booking = await tx.getBooking(params.repairIdOrRequestId);
      if (!booking) {
        return { ok: false, statusCode: 404, code: 'BOOKING_NOT_FOUND', revokedCount: 0 };
      }

      if (
        params.actorRole !== 'ADMIN' &&
        params.actorRole !== 'SYSTEM' &&
        booking.userId !== params.actorUid &&
        booking.assignedProId !== params.actorUid
      ) {
        return { ok: false, statusCode: 403, code: 'BOOKING_ACCESS_DENIED', revokedCount: 0 };
      }

      let revokedCount = 0;
      for (const purpose of purposes) {
        const list = await tx.getChallengesForBooking(booking.id, purpose);
        for (const ch of list) {
          if (!NON_REVOCABLE_TERMINAL.has(ch.status)) {
            await tx.saveChallenge({
              ...ch,
              status: 'REVOKED',
              revokedAtMs: nowMs,
              revokedReason: params.reason.slice(0, 120),
              updatedAtMs: nowMs,
            });
            revokedCount += 1;
          }
        }
      }

      if (revokedCount > 0) {
        await tx.appendAuditEvent({
          id: auditId(),
          actorId: params.actorUid,
          actorRole: params.actorRole,
          action: 'CODE_REVOKED',
          targetType: 'BOOKING',
          targetId: booking.repairId,
          summary: `Revoked ${revokedCount} active verification code(s) for ${booking.repairId}. Reason: ${params.reason.slice(0, 120)}.`,
          createdAt: nowIso,
        });
      }

      return { ok: true, statusCode: 200, code: 'CODES_REVOKED', revokedCount };
    });
  } catch (err) {
    if (err instanceof VerificationStoreUnavailableError) {
      return { ok: false, statusCode: 503, code: 'VERIFICATION_STORE_UNAVAILABLE', revokedCount: 0 };
    }
    throw err;
  }
}
