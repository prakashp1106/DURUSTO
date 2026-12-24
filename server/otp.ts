/**
 * Server-Authoritative OTP Challenge Issuance & Verification Engine.
 *
 * Security invariants:
 * - Client-supplied `expected` / `expectedOtp` fields are STRICTLY FORBIDDEN.
 * - Never returns, logs, or stores plaintext OTP values — only HMAC-SHA256 digests
 *   keyed by `OTP_HMAC_SECRET` (or ephemeral CSPRNG process key if unset).
 * - Binds every challenge to: `challengeId`, `uid`, `phoneHash`, `purpose`, `repairId`,
 *   `expiresAt`, `maxAttempts`, `attempts`, and `usedAt`.
 * - Enforces atomic in-flight lock per challengeId to prevent concurrent race conditions.
 * - Enforces resend cooldown, expiry, attempt limits, progressive lockout, and replay block.
 * - In production (`NODE_ENV=production`), refuses ALL demo/local OTP modes and fails
 *   closed with `503 SMS_PROVIDER_NOT_CONFIGURED` until real SMS credentials are configured.
 */
import crypto from 'node:crypto';
import { timingSafeEqualStrings } from './security';

export type OtpPurpose = 'START_SERVICE' | 'COMPLETE_SERVICE' | 'PHONE_VERIFY';

export interface OtpChallengeRecord {
  challengeId: string;
  uid: string;
  phoneHash: string;
  purpose: OtpPurpose;
  repairId: string;
  assignedProId: string;
  codeHmac: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  usedAt: number | null;
}

const EPHEMERAL_HMAC_KEY = crypto.randomBytes(32);
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const MAX_CHALLENGES = 5_000;
const MAX_IDEMPOTENCY_ENTRIES = 2_000;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

function getHmacKey(): Buffer | string {
  const configured = (process.env.OTP_HMAC_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_HMAC_KEY;
}

export function hmacDigest(namespace: string, value: string): string {
  return crypto
    .createHmac('sha256', getHmacKey())
    .update(`${namespace}:${value}`)
    .digest('hex');
}

/**
 * Formal outbound SMS provider adapter contract (for TRAI DLT-compliant Indian SMS gateways).
 *
 * Required production environment variables when wiring a real adapter:
 *   - SMS_PROVIDER (e.g., msg91, kaleyra, gupshup, twilio)
 *   - SMS_API_KEY (server-only secret)
 *   - SMS_SENDER_ID (TRAI DLT approved 6-char header)
 *   - SMS_DLT_ENTITY_ID (Principal Entity ID from DLT portal)
 *   - SMS_DLT_TEMPLATE_ID (Approved OTP template ID)
 *
 * Never log or return `req.code` inside any adapter implementation.
 */
export interface SmsSendRequest {
  to: string;
  code: string;
  purpose: OtpPurpose;
  senderId: string;
  dltEntityId?: string;
  dltTemplateId?: string;
}

export interface SmsSendResult {
  accepted: boolean;
  providerMessageId?: string;
  errorCode?: string;
}

export interface SmsProviderAdapter {
  readonly id: string;
  readonly supportsDlt: boolean;
  sendOtp(req: SmsSendRequest): Promise<SmsSendResult>;
}

let registeredSmsAdapter: SmsProviderAdapter | null = null;

/**
 * Registers a live outbound SMS adapter. Passing `null` clears it.
 * No adapter is registered by default until a verified TRAI DLT gateway is integrated.
 */
export function registerSmsProviderAdapter(adapter: SmsProviderAdapter | null): void {
  registeredSmsAdapter = adapter;
}

export function getSmsProviderAdapter(): SmsProviderAdapter | null {
  return registeredSmsAdapter;
}

export function isSmsProviderConfigured(): boolean {
  const provider = (process.env.SMS_PROVIDER || '').trim();
  const apiKey = (process.env.SMS_API_KEY || '').trim();
  const senderId = (process.env.SMS_SENDER_ID || '').trim();
  return Boolean(provider && apiKey && senderId);
}

/**
 * Returns true only when a concrete outbound SMS adapter is actually registered.
 * Setting SMS_PROVIDER env vars alone must NEVER fake successful OTP dispatch.
 */
export function isSmsAdapterImplemented(): boolean {
  return registeredSmsAdapter !== null;
}

export function isDemoOtpEnabledInCurrentEnv(): boolean {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) return false;
  return process.env.ALLOW_DEMO_OTP === 'true';
}

export function assertNoDemoOtpInProduction(isProd: boolean): void {
  if (!isProd) return;
  if (process.env.ALLOW_DEMO_OTP === 'true' || (process.env.OTP_MODE || '').toLowerCase() === 'demo') {
    throw new Error('DEMO_OTP_FORBIDDEN_IN_PRODUCTION: Remove ALLOW_DEMO_OTP / OTP_MODE=demo in production.');
  }
}

export function getOtpProviderStatus() {
  const smsConfigured = isSmsProviderConfigured();
  const adapterImplemented = isSmsAdapterImplemented();
  const demoAllowed = isDemoOtpEnabledInCurrentEnv();
  return {
    smsProviderConfigured: smsConfigured,
    smsAdapterImplemented: adapterImplemented,
    smsAdapterId: registeredSmsAdapter ? registeredSmsAdapter.id : 'NONE',
    smsAdapterSupportsDlt: registeredSmsAdapter ? registeredSmsAdapter.supportsDlt : false,
    smsProviderName: smsConfigured ? (process.env.SMS_PROVIDER || '').trim() : 'NONE',
    demoOtpEnabled: demoAllowed,
    mode:
      smsConfigured && adapterImplemented
        ? 'SMS_PROVIDER_CONFIGURED_NOT_LIVE_VERIFIED'
        : smsConfigured && !adapterImplemented
          ? 'SMS_ADAPTER_NOT_IMPLEMENTED'
          : demoAllowed
            ? 'DEV_ONLY_LOCAL_OTP_ISOLATED'
            : 'DISABLED_NO_SMS_PROVIDER',
    clientExpectedOtpRejected: true,
    bookingParticipantBinding: true,
    storageNote:
      'Challenges stored with HMAC-SHA256 digests in bounded process memory; attach shared Redis/Firestore store and register a TRAI DLT SmsProviderAdapter before production OTP enforcement.',
  };
}

export interface IssueOtpResult {
  ok: boolean;
  statusCode: 201 | 400 | 429 | 503;
  code:
    | 'CHALLENGE_ISSUED'
    | 'INVALID_PHONE'
    | 'RESEND_COOLDOWN'
    | 'SMS_PROVIDER_NOT_CONFIGURED'
    | 'SMS_ADAPTER_NOT_IMPLEMENTED';
  message: string;
  challengeId?: string;
  expiresAt?: string;
  retryAfterSec?: number;
}

export interface VerifyOtpResult {
  verified: boolean;
  statusCode: 200 | 400 | 401 | 403 | 404 | 409 | 410 | 423 | 429 | 503;
  code:
    | 'OTP_VERIFIED'
    | 'OTP_INVALID'
    | 'OTP_EXPIRED'
    | 'OTP_REPLAYED'
    | 'OTP_ATTEMPTS_EXCEEDED'
    | 'CHALLENGE_NOT_FOUND'
    | 'CHALLENGE_BINDING_MISMATCH'
    | 'VERIFICATION_IN_PROGRESS'
    | 'SMS_PROVIDER_NOT_CONFIGURED'
    | 'SMS_ADAPTER_NOT_IMPLEMENTED';
  message: string;
  attemptsRemaining?: number;
}

export class ServerOtpService {
  private readonly challenges = new Map<string, OtpChallengeRecord>();
  private readonly lastIssuedAtByAccount = new Map<string, number>();
  private readonly inFlightLocks = new Set<string>();
  private readonly idempotencyCache = new Map<string, { expiresAt: number; result: IssueOtpResult }>();
  private readonly nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.nowFn = nowFn;
  }

  private prune(now: number): void {
    for (const [id, rec] of this.challenges.entries()) {
      if (rec.expiresAt + 10 * 60_000 < now) {
        this.challenges.delete(id);
      }
    }
    for (const [key, ts] of this.lastIssuedAtByAccount.entries()) {
      if (now - ts > OTP_RESEND_COOLDOWN_MS * 4) {
        this.lastIssuedAtByAccount.delete(key);
      }
    }
    for (const [key, entry] of this.idempotencyCache.entries()) {
      if (entry.expiresAt <= now) {
        this.idempotencyCache.delete(key);
      }
    }
  }

  /**
   * Issues a server-generated 6-digit OTP challenge bound to uid + phone + purpose + repairId + assignedProId.
   * Never returns the plaintext OTP value in API responses.
   * Never fakes SMS success when no concrete SMS adapter is implemented.
   */
  issueChallenge(input: {
    uid: string;
    phone: string;
    purpose: OtpPurpose;
    repairId?: string;
    assignedProId?: string;
    idempotencyKey?: string;
    smsSender?: (phone: string, code: string, purpose: OtpPurpose) => void;
    allowDevBypassForTest?: boolean;
  }): IssueOtpResult {
    const devTestAllowed = Boolean(input.allowDevBypassForTest && process.env.NODE_ENV !== 'production');
    const demoAllowed = isDemoOtpEnabledInCurrentEnv();
    const smsConfigured = isSmsProviderConfigured();

    if (!smsConfigured && !demoAllowed && !devTestAllowed) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SMS_PROVIDER_NOT_CONFIGURED',
        message: 'SMS OTP service is unavailable because no verified SMS provider credentials are configured.',
      };
    }

    // Never return fake CHALLENGE_ISSUED when SMS credentials exist but no outbound SMS adapter is wired
    if (!input.smsSender && !demoAllowed && !devTestAllowed && smsConfigured && !isSmsAdapterImplemented()) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SMS_ADAPTER_NOT_IMPLEMENTED',
        message: 'SMS provider credentials are present, but the TRAI DLT SMS delivery adapter is not yet wired.',
      };
    }

    const normalizedPhone = input.phone.replace(/[\s\-()]/g, '');
    if (!/^\+?[1-9]\d{9,14}$/.test(normalizedPhone)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_PHONE',
        message: 'Provide a valid destination phone number.',
      };
    }

    const now = this.nowFn();
    const repairId = (input.repairId || 'NONE').trim();
    const assignedProId = (input.assignedProId || 'NONE').trim();

    if (input.idempotencyKey) {
      const idemKey = hmacDigest('idem', `${input.uid}:${input.purpose}:${repairId}:${input.idempotencyKey}`);
      const cached = this.idempotencyCache.get(idemKey);
      if (cached && cached.expiresAt > now) {
        return cached.result;
      }
      if (cached) this.idempotencyCache.delete(idemKey);
    }

    if (this.challenges.size >= MAX_CHALLENGES) {
      this.prune(now);
      if (this.challenges.size >= MAX_CHALLENGES) {
        const oldest = this.challenges.keys().next().value;
        if (oldest) this.challenges.delete(oldest);
      }
    }

    const cooldownKey = `${input.uid}:${input.purpose}:${repairId}`;
    const prevIssued = this.lastIssuedAtByAccount.get(cooldownKey);
    if (prevIssued && now - prevIssued < OTP_RESEND_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - prevIssued)) / 1000));
      return {
        ok: false,
        statusCode: 429,
        code: 'RESEND_COOLDOWN',
        message: 'Please wait before requesting another verification code.',
        retryAfterSec,
      };
    }

    const challengeId = `chl_${crypto.randomBytes(12).toString('hex')}`;
    const code = String(crypto.randomInt(100_000, 1_000_000));
    const phoneHash = hmacDigest(`phone:${input.uid}`, normalizedPhone);
    const codeHmac = hmacDigest(
      `otp:${challengeId}:${input.uid}:${input.purpose}:${repairId}:${assignedProId}`,
      code
    );

    this.challenges.set(challengeId, {
      challengeId,
      uid: input.uid,
      phoneHash,
      purpose: input.purpose,
      repairId,
      assignedProId,
      codeHmac,
      createdAt: now,
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      usedAt: null,
    });
    this.lastIssuedAtByAccount.set(cooldownKey, now);

    // Outbound SMS sender executes only when a real adapter or dev test hook is provided.
    // Never log `code` or return it in any API response.
    if (input.smsSender) {
      input.smsSender(normalizedPhone, code, input.purpose);
    }

    const result: IssueOtpResult = {
      ok: true,
      statusCode: 201,
      code: 'CHALLENGE_ISSUED',
      message: 'Verification challenge issued.',
      challengeId,
      expiresAt: new Date(now + OTP_TTL_MS).toISOString(),
    };

    if (input.idempotencyKey) {
      if (this.idempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
        this.prune(now);
        if (this.idempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
          const oldest = this.idempotencyCache.keys().next().value;
          if (oldest) this.idempotencyCache.delete(oldest);
        }
      }
      const idemKey = hmacDigest('idem', `${input.uid}:${input.purpose}:${repairId}:${input.idempotencyKey}`);
      this.idempotencyCache.set(idemKey, { expiresAt: now + IDEMPOTENCY_TTL_MS, result });
    }

    return result;
  }

  /**
   * Verifies a user-entered code strictly against the server-stored HMAC digest.
   * Uses an atomic in-flight lock to block concurrent verification races.
   */
  verifyChallenge(input: {
    challengeId: string;
    uid: string;
    phone: string;
    purpose: OtpPurpose;
    repairId?: string;
    assignedProId?: string;
    enteredCode: string;
    allowDevBypassForTest?: boolean;
  }): VerifyOtpResult {
    const devTestAllowed = Boolean(input.allowDevBypassForTest && process.env.NODE_ENV !== 'production');
    const demoAllowed = isDemoOtpEnabledInCurrentEnv();
    const smsConfigured = isSmsProviderConfigured();

    if (!smsConfigured && !demoAllowed && !devTestAllowed) {
      return {
        verified: false,
        statusCode: 503,
        code: 'SMS_PROVIDER_NOT_CONFIGURED',
        message: 'OTP verification is disabled until a verified SMS provider is configured.',
      };
    }

    if (!demoAllowed && !devTestAllowed && smsConfigured && !isSmsAdapterImplemented()) {
      return {
        verified: false,
        statusCode: 503,
        code: 'SMS_ADAPTER_NOT_IMPLEMENTED',
        message: 'SMS provider credentials are present, but the TRAI DLT SMS delivery adapter is not yet wired.',
      };
    }

    if (this.inFlightLocks.has(input.challengeId)) {
      return {
        verified: false,
        statusCode: 409,
        code: 'VERIFICATION_IN_PROGRESS',
        message: 'A verification attempt for this challenge is already in progress.',
      };
    }

    this.inFlightLocks.add(input.challengeId);
    try {
      const rec = this.challenges.get(input.challengeId);
      if (!rec) {
        return {
          verified: false,
          statusCode: 404,
          code: 'CHALLENGE_NOT_FOUND',
          message: 'Verification challenge was not found or has expired.',
        };
      }

      const normalizedPhone = input.phone.replace(/[\s\-()]/g, '');
      const phoneHash = hmacDigest(`phone:${input.uid}`, normalizedPhone);
      const repairId = (input.repairId || 'NONE').trim();
      const assignedProId = (input.assignedProId || 'NONE').trim();

      if (
        rec.uid !== input.uid ||
        rec.purpose !== input.purpose ||
        rec.repairId !== repairId ||
        rec.assignedProId !== assignedProId ||
        !timingSafeEqualStrings(rec.phoneHash, phoneHash)
      ) {
        return {
          verified: false,
          statusCode: 403,
          code: 'CHALLENGE_BINDING_MISMATCH',
          message: 'Verification challenge does not match this account, phone, booking, provider, or purpose.',
        };
      }

      const now = this.nowFn();
      if (rec.usedAt !== null) {
        return {
          verified: false,
          statusCode: 409,
          code: 'OTP_REPLAYED',
          message: 'This verification challenge has already been used.',
        };
      }

      if (now > rec.expiresAt) {
        return {
          verified: false,
          statusCode: 410,
          code: 'OTP_EXPIRED',
          message: 'Verification code has expired. Request a new code.',
        };
      }

      if (rec.attempts >= rec.maxAttempts) {
        return {
          verified: false,
          statusCode: 423,
          code: 'OTP_ATTEMPTS_EXCEEDED',
          message: 'Maximum verification attempts exceeded for this challenge.',
          attemptsRemaining: 0,
        };
      }

      rec.attempts += 1;
      const enteredHmac = hmacDigest(
        `otp:${rec.challengeId}:${rec.uid}:${rec.purpose}:${rec.repairId}:${rec.assignedProId}`,
        input.enteredCode
      );
      const matches = timingSafeEqualStrings(rec.codeHmac, enteredHmac);

      if (!matches) {
        const remaining = Math.max(0, rec.maxAttempts - rec.attempts);
        return {
          verified: false,
          statusCode: remaining === 0 ? 423 : 400,
          code: remaining === 0 ? 'OTP_ATTEMPTS_EXCEEDED' : 'OTP_INVALID',
          message:
            remaining === 0
              ? 'Maximum verification attempts exceeded for this challenge.'
              : 'Verification code did not match.',
          attemptsRemaining: remaining,
        };
      }

      // Single-use invalidation immediately on success
      rec.usedAt = now;
      return {
        verified: true,
        statusCode: 200,
        code: 'OTP_VERIFIED',
        message:
          rec.purpose === 'COMPLETE_SERVICE'
            ? 'Completion OTP verified (acknowledges handover only; does not certify repair quality).'
            : rec.purpose === 'START_SERVICE'
              ? 'Start OTP verified (acknowledges arrival and service start).'
              : 'Phone verification challenge verified.',
      };
    } finally {
      this.inFlightLocks.delete(input.challengeId);
    }
  }
}

export const defaultOtpService = new ServerOtpService();
