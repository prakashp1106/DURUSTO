/**
 * Production-Grade Rate Limiting & OTP Abuse Protection.
 *
 * - Supports shared Redis / Redis-compatible stores when `REDIS_URL` is configured
 *   (e.g., Upstash Redis, Render Key Value, self-hosted Redis with TLS `rediss://`).
 * - Uses atomic Lua script (`INCR` + `PEXPIRE`) for accurate multi-instance counters.
 * - Fails safely (`503 RATE_LIMIT_STORE_UNAVAILABLE`) when `REQUIRE_REDIS_RATE_LIMIT=true`
 *   and Redis is absent or disconnected.
 * - Preserves single-instance in-memory mode for local development or single-instance
 *   deployments without paid Redis infrastructure (explicitly reported in admin status).
 * - Builds composite keys from normalized IP + verified UID (when authenticated) +
 *   fixed endpoint route key (never mutable query strings).
 * - Includes OTP cooldown, progressive backoff, and capped temporary lockouts to prevent
 *   brute-force without permanently locking shared IPs.
 */
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { rateLimit, type ClientRateLimitInfo, type IncrementResponse, type Store } from 'express-rate-limit';
import Redis from 'ioredis';
import type { AuthedRequest } from './auth';
import { logSecurityEvent } from './security';

const ATOMIC_INCR_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
return { current, pttl }
`;

let redisClient: Redis | null = null;
let redisStatus: 'NOT_CONFIGURED' | 'CONNECTING' | 'READY' | 'ERROR' | 'CLOSED' = 'NOT_CONFIGURED';
let redisLastError: string | null = null;

function getRedisClient(): Redis | null {
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) {
    redisStatus = 'NOT_CONFIGURED';
    return null;
  }
  if (redisClient) return redisClient;

  redisStatus = 'CONNECTING';
  const client = new Redis(url, {
    lazyConnect: false,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 4000,
    retryStrategy: (times) => Math.min(times * 500, 10_000),
  });

  client.on('ready', () => {
    redisStatus = 'READY';
    redisLastError = null;
  });
  client.on('error', (err) => {
    redisStatus = 'ERROR';
    redisLastError = err.message.slice(0, 120);
  });
  client.on('close', () => {
    if (redisStatus !== 'CLOSED') redisStatus = 'ERROR';
  });

  redisClient = client;
  return client;
}

class RedisRateLimitStore implements Store {
  private client: Redis;
  prefix: string;
  private windowMs = 15 * 60 * 1000;
  localKeys = false;

  constructor(client: Redis, prefix: string) {
    this.client = client;
    this.prefix = prefix;
  }

  init(options: { windowMs: number }): void {
    this.windowMs = options.windowMs;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const namespaced = `${this.prefix}:${key}`;
    const [rawCount, rawTtl] = await Promise.all([
      this.client.get(namespaced),
      this.client.pttl(namespaced),
    ]);
    if (!rawCount) return undefined;
    return {
      totalHits: Number(rawCount),
      resetTime: rawTtl > 0 ? new Date(Date.now() + rawTtl) : undefined,
    };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const namespaced = `${this.prefix}:${key}`;
    const res = (await this.client.eval(
      ATOMIC_INCR_SCRIPT,
      1,
      namespaced,
      String(this.windowMs)
    )) as [number, number];
    const totalHits = Number(res[0]);
    const pttl = Number(res[1]);
    return {
      totalHits,
      resetTime: new Date(Date.now() + (pttl > 0 ? pttl : this.windowMs)),
    };
  }

  async decrement(key: string): Promise<void> {
    await this.client.decr(`${this.prefix}:${key}`);
  }

  async resetKey(key: string): Promise<void> {
    await this.client.del(`${this.prefix}:${key}`);
  }
}

export function normalizeIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unknown';
  return raw.replace(/^::ffff:/, '').slice(0, 64);
}

/**
 * Composite key generator resistant to query-parameter mutation bypasses.
 * Combines normalized IP, verified Firebase UID (if present), and fixed route scope.
 */
export function buildCompositeKey(req: Request, scope: string): string {
  const ip = normalizeIp(req);
  const uid = (req as AuthedRequest).auth?.uid || 'anon';
  const pathKey = `${req.baseUrl || ''}${req.path || ''}`.toLowerCase().slice(0, 80);
  return `${scope}:ip:${ip}:uid:${uid}:ep:${pathKey}`;
}

/**
 * Middleware that fails closed (503) if `REQUIRE_REDIS_RATE_LIMIT=true` and Redis is unavailable.
 */
export function requireRateLimitStoreIfRequired(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const required = process.env.REQUIRE_REDIS_RATE_LIMIT === 'true';
  if (!required) {
    next();
    return;
  }
  const client = getRedisClient();
  if (!client || redisStatus !== 'READY') {
    logSecurityEvent({
      level: 'ERROR',
      code: 'RATE_LIMIT_STORE_UNAVAILABLE',
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: 503,
      meta: { redisStatus },
    });
    res.status(503).json({
      code: 'RATE_LIMIT_STORE_UNAVAILABLE',
      error: 'Rate-limiting store is temporarily unavailable. Request rejected for safety.',
    });
    return;
  }
  next();
}

function makeLimiter(opts: {
  scope: string;
  windowMs: number;
  max: number;
  message: string;
  redis: Redis | null;
}) {
  return rateLimit({
    windowMs: opts.windowMs,
    max: opts.max,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: process.env.REQUIRE_REDIS_RATE_LIMIT !== 'true',
    store: opts.redis ? new RedisRateLimitStore(opts.redis, `durusto:rl:${opts.scope}`) : undefined,
    keyGenerator: (req) => buildCompositeKey(req, opts.scope),
    validate: { xForwardedForHeader: false, ip: false, default: true },
    message: {
      code: 'RATE_LIMITED',
      error: opts.message,
    },
  });
}

export function createProductionRateLimiters() {
  const redis = getRedisClient();

  return {
    // Lightweight IP-level limiter executed BEFORE express.json body parsing
    preParseIpLimiter: makeLimiter({
      scope: 'pre_ip',
      windowMs: 15 * 60 * 1000,
      max: 240,
      message: 'Too many requests from this IP address, please try again shortly.',
      redis,
    }),
    // Separate generous policy for Render / orchestrator health probes
    healthLimiter: makeLimiter({
      scope: 'health',
      windowMs: 60 * 1000,
      max: 120,
      message: 'Health check rate limit reached.',
      redis,
    }),
    apiLimiter: makeLimiter({
      scope: 'api',
      windowMs: 15 * 60 * 1000,
      max: 120,
      message: 'Too many requests, please try again shortly.',
      redis,
    }),
    aiLimiter: makeLimiter({
      scope: 'ai',
      windowMs: 15 * 60 * 1000,
      max: (process.env.ZERO_COST_MODE || 'true').trim().toLowerCase() !== 'false' ? 5 : 20,
      message: 'Too many AI classification requests. Please wait a few minutes and try again.',
      redis,
    }),
    mediaLimiter: makeLimiter({
      scope: 'media',
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many media signature requests. Please wait briefly and try again.',
      redis,
    }),
    otpLimiter: makeLimiter({
      scope: 'otp',
      windowMs: 15 * 60 * 1000,
      max: 10,
      message: 'Too many verification attempts. Please wait before retrying.',
      redis,
    }),
    complianceLimiter: makeLimiter({
      scope: 'compliance',
      windowMs: 15 * 60 * 1000,
      max: 60,
      message: 'Too many compliance requests. Please try again shortly.',
      redis,
    }),
    mapplsLimiter: makeLimiter({
      scope: 'mappls',
      windowMs: 15 * 60 * 1000,
      max: 60,
      message: 'Too many location requests. Please wait briefly and try again.',
      redis,
    }),
    securityAdminLimiter: makeLimiter({
      scope: 'sec_admin',
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many admin security requests. Please try again shortly.',
      redis,
    }),
    speechLimiter: makeLimiter({
      scope: 'speech',
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: 'Too many speech requests. Please wait briefly and try again.',
      redis,
    }),
  };
}

// ---- OTP Cooldown, Progressive Delay & Capped Lockout (Non-Leaking) ----
interface OtpAttemptRecord {
  failures: number;
  lastAttemptAt: number;
  lockedUntil: number;
}

const otpAttemptMap = new Map<string, OtpAttemptRecord>();
const otpReplayCache = new Map<string, number>(); // SHA-256 digest -> expiresAt ms (never stores raw OTP)
const MAX_OTP_TRACKED_KEYS = 5_000;
const OTP_COOLDOWN_MS = 2_000;
const OTP_REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_LOCKOUT_MS = 10 * 60 * 1000; // Capped at 10 min so shared IPs are never permanently locked

function pruneExpiredOtpCaches(now: number): void {
  for (const [k, v] of otpAttemptMap.entries()) {
    if (v.lockedUntil < now && now - v.lastAttemptAt > MAX_LOCKOUT_MS) {
      otpAttemptMap.delete(k);
    }
  }
  for (const [k, expiresAt] of otpReplayCache.entries()) {
    if (expiresAt <= now) {
      otpReplayCache.delete(k);
    }
  }
}

function getOtpKey(req: AuthedRequest): string {
  const ip = normalizeIp(req);
  const uid = req.auth?.uid || 'anon';
  const purpose =
    typeof req.body?.purpose === 'string' &&
    ['START_SERVICE', 'COMPLETE_SERVICE', 'PHONE_VERIFY'].includes(req.body.purpose)
      ? req.body.purpose
      : 'GENERAL';
  return `${ip}:${uid}:${purpose}`;
}

export function computeOtpReplayDigest(uid: string, purpose: string, entered: string, repairId?: string): string {
  return crypto
    .createHash('sha256')
    .update(`${uid}:${purpose}:${repairId || 'none'}:${entered}`)
    .digest('hex');
}

export function isOtpReplayed(uid: string, purpose: string, entered: string, repairId?: string): boolean {
  const now = Date.now();
  const digest = computeOtpReplayDigest(uid, purpose, entered, repairId);
  const exp = otpReplayCache.get(digest);
  if (!exp) return false;
  if (exp <= now) {
    otpReplayCache.delete(digest);
    return false;
  }
  return true;
}

export function markOtpUsed(uid: string, purpose: string, entered: string, repairId?: string): void {
  const now = Date.now();
  if (otpReplayCache.size >= MAX_OTP_TRACKED_KEYS) {
    pruneExpiredOtpCaches(now);
    if (otpReplayCache.size >= MAX_OTP_TRACKED_KEYS) {
      const oldest = otpReplayCache.keys().next().value;
      if (oldest) otpReplayCache.delete(oldest);
    }
  }
  const digest = computeOtpReplayDigest(uid, purpose, entered, repairId);
  otpReplayCache.set(digest, now + OTP_REPLAY_TTL_MS);
}

export function otpAbuseGuard(req: AuthedRequest, res: Response, next: NextFunction): void {
  const now = Date.now();
  if (otpAttemptMap.size > 250) pruneExpiredOtpCaches(now);
  const key = getOtpKey(req);
  const entry = otpAttemptMap.get(key);

  if (entry) {
    if (entry.lockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        code: 'OTP_COOLDOWN',
        verified: false,
        error: 'Too many attempts. Please wait briefly before trying again.',
        retryAfterSec,
      });
      return;
    }
    const elapsed = now - entry.lastAttemptAt;
    if (elapsed < OTP_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        code: 'OTP_COOLDOWN',
        verified: false,
        error: 'Please wait a moment before submitting another code.',
        retryAfterSec,
      });
      return;
    }
  }

  next();
}

export function recordOtpResult(req: AuthedRequest, verified: boolean): void {
  const now = Date.now();
  const key = getOtpKey(req);

  if (verified) {
    otpAttemptMap.delete(key);
    return;
  }

  if (otpAttemptMap.size >= MAX_OTP_TRACKED_KEYS) {
    pruneExpiredOtpCaches(now);
    if (otpAttemptMap.size >= MAX_OTP_TRACKED_KEYS) {
      const oldest = otpAttemptMap.keys().next().value;
      if (oldest) otpAttemptMap.delete(oldest);
    }
  }

  const prev = otpAttemptMap.get(key) || { failures: 0, lastAttemptAt: 0, lockedUntil: 0 };
  const failures = prev.failures + 1;

  // Progressive cooldown: 0s (<3 fails), 30s (3), 120s (4), 300s (5), capped 600s (>=6)
  let lockMs = 0;
  if (failures === 3) lockMs = 30_000;
  else if (failures === 4) lockMs = 120_000;
  else if (failures === 5) lockMs = 300_000;
  else if (failures >= 6) lockMs = MAX_LOCKOUT_MS;

  otpAttemptMap.set(key, {
    failures,
    lastAttemptAt: now,
    lockedUntil: lockMs > 0 ? now + lockMs : 0,
  });
}

export function getRateLimitStoreStatus() {
  const configured = Boolean((process.env.REDIS_URL || '').trim());
  const required = process.env.REQUIRE_REDIS_RATE_LIMIT === 'true';
  return {
    rateLimitingMode: configured
      ? redisStatus === 'READY'
        ? 'REDIS_SHARED_ACTIVE'
        : 'REDIS_CONFIGURED_DISCONNECTED'
      : 'IN_MEMORY_SINGLE_INSTANCE',
    redisConfigured: configured,
    redisRequired: required,
    redisStatus,
    redisLastError,
    compositeKeyStrategy: 'IP_PLUS_VERIFIED_UID_PLUS_ROUTE_PATH',
    otpAbuseProtection: {
      enabled: true,
      minCooldownMs: OTP_COOLDOWN_MS,
      maxLockoutMs: MAX_LOCKOUT_MS,
      permanentSharedIpLockout: false,
    },
    freeAlternativeNote:
      'Without REDIS_URL, DURUSTO runs safely on a single Render instance using in-memory counters. Use Upstash Redis free tier or Render Key Value only if scaling horizontally.',
  };
}

export async function closeRateLimitRedis(): Promise<void> {
  if (!redisClient) return;
  redisStatus = 'CLOSED';
  try {
    await redisClient.quit();
  } catch {
    redisClient.disconnect();
  } finally {
    redisClient = null;
  }
}
