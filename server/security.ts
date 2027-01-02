/**
 * Backend Zero-Trust Security, Redacted Structured Logging, CERT-In Log-Sink Forwarder,
 * SSRF & Header Utilities.
 *
 * Honesty notice:
 * - Server stdout / Render console output does NOT satisfy CERT-In's 180-day
 *   Indian-jurisdiction retention requirement. Configure `CERTIN_LOG_SINK_URL`
 *   pointing to an India-region HTTPS log archive before claiming retention compliance.
 * - `backupAndRestoreVerified` remains `false` until a real restore drill succeeds
 *   with measured RPO/RTO.
 */
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const REQUEST_ID_RE = /^[a-zA-Z0-9._\-]{8,64}$/;

const SENSITIVE_KEY_RE = /(api[_-]?key|secret|token|password|authorization|cookie|credential|otp|verificationcode|startcode|completioncode|encryptedcode|codehmac|entered|enteredcode|expected|expectedotp|phonehash|challengeid|problemtext|signature|aadhaar|pan|mobile|phone|email|address|latitude|longitude|imagebase64)/i;

export function toIstIso(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.toISOString().slice(0, 19)}+05:30`;
}

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.length > 240) return `${value.slice(0, 240)}...[truncated]`;
    return value
      .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
      .replace(/\b(?:\+?91[\s\-]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]');
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Strips high-risk personal identifiers (phones, emails, Aadhaar-like 12-digit IDs,
 * PAN numbers, bearer tokens, API keys) before sending optional user prompts to Gemini.
 */
export function minimizeTextForAi(raw: string): { text: string; redactedCount: number } {
  let redactedCount = 0;
  const replaceCount = (input: string, re: RegExp, replacement: string): string =>
    input.replace(re, () => {
      redactedCount += 1;
      return replacement;
    });

  let text = raw;
  text = replaceCount(text, /AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]');
  text = replaceCount(text, /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[REDACTED_TOKEN]');
  text = replaceCount(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  text = replaceCount(text, /\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_ID]');
  text = replaceCount(text, /\b\d{4}[\s\-]?\d{4}[\s\-]?\d{4}\b/g, '[REDACTED_ID_NUM]');
  text = replaceCount(text, /(?:\+?91[\s\-]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]');
  return { text, redactedCount };
}

// ---- Verifiable CERT-In HTTPS Log-Sink Forwarder ----
export interface StructuredSecurityLog {
  tsUtc: string;
  tsIst: string;
  service: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  code: string;
  requestId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  meta?: unknown;
}

const MAX_SINK_BUFFER = 200;
const sinkBuffer: StructuredSecurityLog[] = [];
let sinkFlushInFlight = false;
const sinkStats = {
  sent: 0,
  failed: 0,
  dropped: 0,
  lastAttemptAt: null as string | null,
  lastDeliveryAt: null as string | null,
  lastHttpStatus: null as number | null,
  lastErrorCode: null as string | null,
};

function validateLogSinkUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrMetadataIp(parsed.hostname)) return false;
  return true;
}

export async function deliverLogBatchToSink(
  entries: StructuredSecurityLog[],
  opts?: {
    sinkUrl?: string;
    sinkToken?: string;
    allowTestLoopback?: boolean;
    timeoutMs?: number;
  }
): Promise<{ ok: boolean; status?: number; errorCode?: string }> {
  const sinkUrl = (opts?.sinkUrl ?? process.env.CERTIN_LOG_SINK_URL ?? '').trim();
  const sinkToken = (opts?.sinkToken ?? process.env.CERTIN_LOG_SINK_TOKEN ?? '').trim();

  if (!sinkUrl) {
    return { ok: false, errorCode: 'NOT_CONFIGURED' };
  }

  let urlValid = false;
  if (opts?.allowTestLoopback) {
    try {
      const parsed = new URL(sinkUrl);
      urlValid =
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    } catch {
      urlValid = false;
    }
  } else {
    urlValid = validateLogSinkUrl(sinkUrl);
  }

  if (!urlValid) {
    sinkStats.failed += entries.length;
    sinkStats.lastErrorCode = 'INVALID_OR_UNSAFE_SINK_URL';
    return { ok: false, errorCode: 'INVALID_OR_UNSAFE_SINK_URL' };
  }

  // Always enforce redaction immediately before egress
  const sanitizedEntries = entries.map((entry) => ({
    ...entry,
    meta: entry.meta ? redactSensitive(entry.meta) : undefined,
  }));

  const maxAttempts = opts?.allowTestLoopback ? 1 : 2;
  let lastStatus: number | undefined;
  let lastErrorCode = 'SINK_NETWORK_ERROR';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    sinkStats.lastAttemptAt = new Date().toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 5_000);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (sinkToken) {
        headers.Authorization = `Bearer ${sinkToken}`;
      }
      const res = await fetch(sinkUrl, {
        method: 'POST',
        headers,
        redirect: 'error',
        body: JSON.stringify({
          source: 'durusto-api',
          schemaVersion: '1.0',
          sentAtUtc: new Date().toISOString(),
          sentAtIst: toIstIso(),
          entries: sanitizedEntries,
        }),
        signal: controller.signal,
      });
      lastStatus = res.status;
      sinkStats.lastHttpStatus = res.status;
      if (res.ok) {
        sinkStats.sent += entries.length;
        sinkStats.lastDeliveryAt = new Date().toISOString();
        sinkStats.lastErrorCode = null;
        return { ok: true, status: res.status };
      }
      lastErrorCode = `HTTP_${res.status}`;
      // Do not retry client 4xx errors
      if (res.status < 500 && res.status !== 429) break;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastErrorCode = isAbort ? 'SINK_TIMEOUT' : 'SINK_NETWORK_ERROR';
    } finally {
      clearTimeout(timer);
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  sinkStats.failed += entries.length;
  sinkStats.lastErrorCode = lastErrorCode;
  // Non-recursive stderr alert (never enqueues back into sinkBuffer)
  console.error(
    JSON.stringify({
      tsUtc: new Date().toISOString(),
      tsIst: toIstIso(),
      service: 'durusto-api',
      level: 'ERROR',
      code: 'CERTIN_LOG_SINK_DELIVERY_FAILED',
      errorCode: lastErrorCode,
      failedBatchSize: entries.length,
    })
  );
  return { ok: false, status: lastStatus, errorCode: lastErrorCode };
}

function enqueueCertInLog(entry: StructuredSecurityLog): void {
  const sinkUrl = (process.env.CERTIN_LOG_SINK_URL || '').trim();
  if (!sinkUrl) return;
  if (sinkBuffer.length >= MAX_SINK_BUFFER) {
    sinkBuffer.shift();
    sinkStats.dropped += 1;
  }
  sinkBuffer.push(entry);
  if (!sinkFlushInFlight) {
    sinkFlushInFlight = true;
    setTimeout(() => {
      const batch = sinkBuffer.splice(0, 50);
      if (batch.length === 0) {
        sinkFlushInFlight = false;
        return;
      }
      deliverLogBatchToSink(batch)
        .catch(() => {
          // stats updated inside deliverLogBatchToSink
        })
        .finally(() => {
          sinkFlushInFlight = false;
        });
    }, 250).unref?.();
  }
}

export function getLogSinkStatus() {
  const rawUrl = (process.env.CERTIN_LOG_SINK_URL || '').trim();
  const configured = Boolean(rawUrl);
  const urlValid = configured ? validateLogSinkUrl(rawUrl) : false;

  let status:
    | 'NOT_CONFIGURED'
    | 'INVALID_URL'
    | 'CONFIGURED_NOT_LIVE_VERIFIED'
    | 'LAST_DELIVERY_OK'
    | 'LAST_DELIVERY_FAILED' = 'NOT_CONFIGURED';

  if (configured && !urlValid) {
    status = 'INVALID_URL';
  } else if (configured && sinkStats.lastDeliveryAt && !sinkStats.lastErrorCode) {
    status = 'LAST_DELIVERY_OK';
  } else if (configured && sinkStats.lastErrorCode) {
    status = 'LAST_DELIVERY_FAILED';
  } else if (configured) {
    status = 'CONFIGURED_NOT_LIVE_VERIFIED';
  }

  return {
    status,
    configured,
    urlValid,
    bearerTokenConfigured: Boolean((process.env.CERTIN_LOG_SINK_TOKEN || '').trim()),
    bufferedEntries: sinkBuffer.length,
    sentCount: sinkStats.sent,
    failedCount: sinkStats.failed,
    droppedCount: sinkStats.dropped,
    lastAttemptAt: sinkStats.lastAttemptAt,
    lastDeliveryAt: sinkStats.lastDeliveryAt,
    lastHttpStatus: sinkStats.lastHttpStatus,
    lastErrorCode: sinkStats.lastErrorCode,
    indian180DayRetentionVerified: false,
    renderStdoutWarning:
      'Render console/stdout logs do NOT satisfy CERT-In 180-day Indian-jurisdiction retention. Point CERTIN_LOG_SINK_URL to an India-region immutable HTTPS log archive.',
  };
}

// Bounded in-memory ring buffer of redacted non-PII runtime security & operational events.
// Lets the Admin Control Centre display real process-level events even on Starter Tier (no Firestore IAM).
// Note: Ephemeral per container process — does NOT replace CERT-In 180-day Indian log retention.
const MAX_RUNTIME_EVENTS = 250;
const runtimeEventBuffer: StructuredSecurityLog[] = [];
const runtimeStats = {
  startedAt: new Date().toISOString(),
  totalInfo: 0,
  totalWarn: 0,
  totalError: 0,
};

export function getRecentRuntimeEvents(opts?: {
  level?: 'INFO' | 'WARN' | 'ERROR';
  code?: string;
  search?: string;
  limit?: number;
}): StructuredSecurityLog[] {
  const limit = Math.max(1, Math.min(opts?.limit ?? 50, MAX_RUNTIME_EVENTS));
  const searchLower = (opts?.search || '').trim().toLowerCase();
  const codeFilter = (opts?.code || '').trim().toUpperCase();
  const out: StructuredSecurityLog[] = [];
  for (let i = runtimeEventBuffer.length - 1; i >= 0 && out.length < limit; i -= 1) {
    const entry = runtimeEventBuffer[i];
    if (opts?.level && entry.level !== opts.level) continue;
    if (codeFilter && !entry.code.toUpperCase().includes(codeFilter)) continue;
    if (searchLower) {
      const hay = `${entry.code} ${entry.path || ''} ${entry.requestId || ''} ${entry.method || ''}`.toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }
    out.push(entry);
  }
  return out;
}

export function getRuntimeEventSummary() {
  return {
    startedAt: runtimeStats.startedAt,
    bufferedEvents: runtimeEventBuffer.length,
    maxBufferSize: MAX_RUNTIME_EVENTS,
    totalInfo: runtimeStats.totalInfo,
    totalWarn: runtimeStats.totalWarn,
    totalError: runtimeStats.totalError,
    ephemeralNotice:
      'In-memory process buffer only; resets on container restart. Does not replace CERT-In 180-day retention.',
  };
}

export function logSecurityEvent(event: {
  level: 'INFO' | 'WARN' | 'ERROR';
  code: string;
  requestId?: string;
  path?: string;
  method?: string;
  statusCode?: number;
  meta?: Record<string, unknown>;
}): void {
  const now = new Date();
  const payload: StructuredSecurityLog = {
    tsUtc: now.toISOString(),
    tsIst: toIstIso(now),
    service: 'durusto-api',
    level: event.level,
    code: event.code,
    requestId: event.requestId,
    method: event.method,
    path: event.path,
    statusCode: event.statusCode,
    meta: event.meta ? redactSensitive(event.meta) : undefined,
  };
  if (runtimeEventBuffer.length >= MAX_RUNTIME_EVENTS) {
    runtimeEventBuffer.shift();
  }
  runtimeEventBuffer.push(payload);
  if (event.level === 'ERROR') runtimeStats.totalError += 1;
  else if (event.level === 'WARN') runtimeStats.totalWarn += 1;
  else runtimeStats.totalInfo += 1;

  const line = JSON.stringify(payload);
  if (event.level === 'ERROR') {
    console.error(line);
  } else if (event.level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
  enqueueCertInLog(payload);
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && REQUEST_ID_RE.test(incoming)
      ? incoming
      : crypto.randomUUID();
  (req as Request & { requestId?: string }).requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

export function additionalSecurityHeaders(isProd: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), magnetometer=(), gyroscope=()'
    );
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

/**
 * Blocks HTTP Parameter Pollution (duplicate query keys parsed as arrays) on API routes.
 */
export function hppGuard(req: Request, res: Response, next: NextFunction): void {
  for (const [key, val] of Object.entries(req.query)) {
    if (Array.isArray(val)) {
      logSecurityEvent({
        level: 'WARN',
        code: 'HPP_DUPLICATE_QUERY_REJECTED',
        requestId: (req as Request & { requestId?: string }).requestId,
        method: req.method,
        path: req.path,
        statusCode: 400,
        meta: { parameter: key },
      });
      res.status(400).json({ error: `Duplicate query parameter "${key}" is not allowed.` });
      return;
    }
  }
  next();
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasUnsafeKey(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKey(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) return true;
    if (hasUnsafeKey((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Blocks JSON prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function prototypePollutionGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object' && hasUnsafeKey(req.body)) {
    logSecurityEvent({
      level: 'WARN',
      code: 'PROTOTYPE_POLLUTION_BLOCKED',
      requestId: (req as Request & { requestId?: string }).requestId,
      method: req.method,
      path: req.path,
      statusCode: 400,
    });
    res.status(400).json({ code: 'UNSAFE_PAYLOAD_KEY', error: 'Request payload contains disallowed property names.' });
    return;
  }
  next();
}

export interface StartupValidationOptions {
  projectId?: string;
  databaseId?: string;
}

const WEAK_SECRET_RE = /^(changeme|secret|test|demo|example|placeholder|password|1234)/i;

function hasValidHttpsOrigin(rawValues: string[]): boolean {
  for (const raw of rawValues) {
    for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (part === '*') continue;
      try {
        const parsed = new URL(part);
        if (parsed.protocol === 'https:') return true;
      } catch {
        // ignore invalid placeholders like MY_APP_URL
      }
    }
  }
  return false;
}

/**
 * Logs honest startup readiness warnings in production without exposing secrets.
 * Always rejects demo OTP and App Check debug tokens in production.
 * Fails fast on missing critical configuration when `STRICT_PROD_STARTUP=true`.
 * Optional integrations (Redis, SMS, Cloudinary, Mappls, Gemini, CERT-In sink)
 * NEVER block startup unless explicitly required by a strict flag.
 */
export function validateStartupConfiguration(
  isProd: boolean,
  appCheckSiteKeyConfigured: boolean,
  opts: StartupValidationOptions = {}
): void {
  if (!isProd) return;
  const warnings: string[] = [];
  const errors: string[] = [];

  const requireRedis = process.env.REQUIRE_REDIS_RATE_LIMIT === 'true';
  const hasRedis = Boolean((process.env.REDIS_URL || '').trim());
  const appCheckEnforced = process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';
  const checkRevoked = process.env.FIREBASE_CHECK_REVOKED === 'true';
  const resolvedProjectId = (opts.projectId ?? process.env.FIREBASE_PROJECT_ID ?? '').trim();
  const resolvedDatabaseId = (opts.databaseId ?? process.env.FIRESTORE_DATABASE_ID ?? '').trim();

  if (process.env.ALLOW_DEMO_OTP === 'true' || (process.env.OTP_MODE || '').toLowerCase() === 'demo') {
    errors.push('DEMO_OTP_FORBIDDEN_IN_PRODUCTION: ALLOW_DEMO_OTP and OTP_MODE=demo are forbidden in production.');
    throw new Error('DEMO_OTP_FORBIDDEN_IN_PRODUCTION: ALLOW_DEMO_OTP and OTP_MODE=demo are forbidden in production.');
  }
  if ((process.env.FIREBASE_APP_CHECK_DEBUG_TOKEN || '').trim()) {
    throw new Error('APP_CHECK_DEBUG_TOKEN_FORBIDDEN_IN_PRODUCTION: Remove FIREBASE_APP_CHECK_DEBUG_TOKEN in production.');
  }
  if (!resolvedProjectId || resolvedProjectId === 'remixed-project-id') {
    const msg = 'FIREBASE_PROJECT_ID is missing or still a placeholder.';
    warnings.push(msg);
    errors.push(msg);
  }
  if (
    !resolvedDatabaseId ||
    resolvedDatabaseId === 'remixed-firestore-database-id' ||
    (resolvedDatabaseId === '(default)' && process.env.ALLOW_DEFAULT_FIRESTORE_DB !== 'true')
  ) {
    const msg = 'FIRESTORE_DATABASE_ID must point to the named production database (not empty or (default)).';
    warnings.push(msg);
    errors.push(msg);
  }

  const originSources = [
    process.env.APP_URL || '',
    process.env.RENDER_EXTERNAL_URL || '',
    process.env.CORS_ALLOWED_ORIGINS || '',
  ];
  if (!hasValidHttpsOrigin(originSources)) {
    const msg = 'No valid HTTPS origin configured in APP_URL, RENDER_EXTERNAL_URL, or CORS_ALLOWED_ORIGINS (browser API calls will fail CORS).';
    warnings.push(msg);
    errors.push(msg);
  }
  for (const entry of (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (entry === '*') {
      warnings.push('Wildcard "*" in CORS_ALLOWED_ORIGINS is ignored; specify exact https:// origins.');
    } else if (entry.startsWith('http://')) {
      warnings.push('Non-HTTPS origin in CORS_ALLOWED_ORIGINS should be upgraded to https:// in production.');
    }
  }

  if (requireRedis && !hasRedis) {
    errors.push('REQUIRE_REDIS_RATE_LIMIT=true but REDIS_URL is missing.');
  }
  if (appCheckEnforced && !appCheckSiteKeyConfigured) {
    errors.push('FIREBASE_APP_CHECK_ENFORCED=true but VITE_FIREBASE_APP_CHECK_SITE_KEY / recaptchaSiteKey is empty.');
  }
  const otpSecret = (process.env.OTP_HMAC_SECRET || '').trim();
  if (otpSecret.length < 16) {
    const msg = 'OTP_HMAC_SECRET missing or < 16 chars: in-app 6-digit Start/Completion code endpoints will fail closed with 503 VERIFICATION_SECRET_MISSING.';
    warnings.push(msg);
    errors.push(msg);
  } else if (WEAK_SECRET_RE.test(otpSecret)) {
    const msg = 'OTP_HMAC_SECRET uses a weak placeholder prefix; replace with a cryptographically random value.';
    warnings.push(msg);
    errors.push(msg);
  } else if (otpSecret.length < 32) {
    warnings.push('OTP_HMAC_SECRET is shorter than 32 chars; 32+ random bytes (64 hex chars) is recommended.');
  }

  if (!checkRevoked) {
    warnings.push('FIREBASE_CHECK_REVOKED=false: ID tokens are verified cryptographically without IAM revocation lookup.');
  }
  if (!appCheckEnforced) {
    warnings.push('FIREBASE_APP_CHECK_ENFORCED=false: App Check verification is not enforced yet (enable only after live reCAPTCHA v3 verification succeeds).');
  }
  if (!hasRedis) {
    warnings.push('REDIS_URL not set: running IN_MEMORY_SINGLE_INSTANCE rate limiting and process-local OTP cooldown/replay caches (do not scale horizontally without Redis).');
  }
  if (!(process.env.CERTIN_LOG_SINK_URL || '').trim()) {
    warnings.push('CERTIN_LOG_SINK_URL not set: Render stdout alone does NOT satisfy CERT-In 180-day Indian log retention.');
  }
  if (!(process.env.SMS_PROVIDER || '').trim() || !(process.env.SMS_API_KEY || '').trim()) {
    warnings.push('Optional legacy SMS provider credentials not configured: /api/otp/* returns 503 SMS_PROVIDER_NOT_CONFIGURED (in-app 6-digit Start/Completion codes do NOT depend on SMS).');
  }
  if (!(process.env.GRIEVANCE_OFFICER_EMAIL || '').trim()) {
    warnings.push('GRIEVANCE_OFFICER_EMAIL not configured.');
  }
  if (!(process.env.CERTIN_POC_EMAIL || '').trim()) {
    warnings.push('CERTIN_POC_EMAIL not configured.');
  }

  for (const msg of warnings) {
    console.warn(JSON.stringify({ tsUtc: new Date().toISOString(), tsIst: toIstIso(), service: 'durusto-api', level: 'WARN', code: 'STARTUP_CONFIG_WARNING', detail: msg }));
  }

  if (errors.length > 0 && process.env.STRICT_PROD_STARTUP === 'true') {
    for (const msg of errors) {
      console.error(JSON.stringify({ tsUtc: new Date().toISOString(), tsIst: toIstIso(), service: 'durusto-api', level: 'ERROR', code: 'STARTUP_CONFIG_FATAL', detail: msg }));
    }
    throw new Error(`Strict production startup validation failed: ${errors.join(' ')}`);
  }
}

export function sanitizeUploadFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'evidence';
  const cleaned = base.replace(/\.\.+/g, '').replace(/[^a-zA-Z0-9._\-]/g, '_').slice(0, 80);
  return cleaned || 'evidence';
}

function isPrivateOrMetadataIp(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (/^fc|^fd|^fe80/i.test(h)) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * SSRF allowlist guard for any server-side outbound HTTP fetch.
 */
export function isSafeExternalUrl(rawUrl: string, allowedHosts: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrMetadataIp(parsed.hostname)) return false;
  const host = parsed.hostname.toLowerCase();
  return allowedHosts.some((allowed) => {
    const a = allowed.toLowerCase();
    return host === a || host.endsWith(`.${a}`);
  });
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getServerSecurityPosture(deps: {
  isProd: boolean;
  geminiConfigured: boolean;
  cloudinaryConfigured: boolean;
  mapplsConfigured: boolean;
  mapplsAuthMode: string;
  authStatus: Record<string, unknown>;
  authorityStatus?: Record<string, unknown>;
  otpStatus?: Record<string, unknown>;
  rateLimitStatus: Record<string, unknown>;
  budgetGuardStatus?: Record<string, unknown>;
}) {
  const grievanceOfficerConfigured = Boolean(
    process.env.GRIEVANCE_OFFICER_NAME && process.env.GRIEVANCE_OFFICER_EMAIL
  );
  const certInPocConfigured = Boolean(process.env.CERTIN_POC_EMAIL);

  return {
    environment: deps.isProd ? 'production' : 'development',
    accessScope: 'ADMIN_ONLY',
    transportAndHeaders: {
      helmetEnabled: true,
      hstsEnabledInProd: deps.isProd,
      cspEnabledInProd: deps.isProd,
      explicitCorsAllowlist: true,
      hppGuardEnabled: true,
      preParseIpLimiterBeforeJson: true,
      requestCorrelationIds: true,
      structuredRedactedLogging: true,
      trustProxyHops: 1,
    },
    authenticationAndIntegrity: {
      firebaseClientAuth: 'GOOGLE_SIGN_IN_CLIENT_SDK',
      firestoreRulesDefaultDeny: true,
      aiConsentEnforcement: 'SERVER_AUTHORITATIVE_OPT_IN_FAIL_CLOSED',
      clientConsentHeaderIgnored: true,
      ...deps.authStatus,
      ...(deps.authorityStatus ? { authorityStore: deps.authorityStatus } : {}),
    },
    abuseProtection: {
      ...deps.rateLimitStatus,
      independentRouteLimiters: ['pre_ip', 'health', 'api', 'ai', 'media', 'otp', 'mappls', 'compliance', 'sec_admin'],
      ddosWaf: 'REQUIRES_EDGE_PLATFORM_CONFIGURATION',
    },
    ...(deps.budgetGuardStatus ? { zeroCostGuardrails: deps.budgetGuardStatus } : {}),
    integrations: {
      geminiConfigured: deps.geminiConfigured,
      cloudinaryMode: deps.cloudinaryConfigured ? 'SIGNATURE_DELIVERY_DELETE_WIRED_NOT_LIVE_VERIFIED' : 'UNCONFIGURED_LOCAL_DEV_PREVIEW_ONLY',
      cloudinaryPrivateDelivery: 'SIGNED_DOWNLOAD_URL_IMPLEMENTED',
      cloudinaryDeletionEndpoint: 'AUTHENTICATED_DESTROY_IMPLEMENTED',
      mapplsBackendConfigured: deps.mapplsConfigured,
      mapplsAuthMode: deps.mapplsAuthMode,
      otpDelivery: deps.otpStatus?.mode || 'DISABLED_NO_SMS_PROVIDER',
      inAppVerificationCodeSecretConfigured: (process.env.OTP_HMAC_SECRET || '').trim().length >= 16,
      ...(deps.otpStatus ? { otpDetails: deps.otpStatus } : {}),
      emailNotifications: 'NOT_IMPLEMENTED_MAILTO_ONLY',
    },
    indiaComplianceReadiness: {
      certInLogSink: getLogSinkStatus(),
      certInPocConfigured,
      grievanceOfficerConfigured,
      dataRetentionAutomation: 'MANUAL_DRY_RUN_ONLY',
      backupAndRestoreVerified: false,
      backupNote:
        'Scheduled Firestore export & tested restore drill are NOT live-verified. Keep backupAndRestoreVerified=false until a real restore succeeds with measured RPO/RTO.',
      legalReviewComplete: false,
      note: 'Admin-only engineering readiness indicators — NOT government certification or legal compliance sign-off.',
    },
  };
}
