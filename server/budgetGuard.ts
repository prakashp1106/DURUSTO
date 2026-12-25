/**
 * Zero-Cost Budget Guardrails & Bounded Daily Quota Enforcement (In-Memory).
 *
 * Design invariants:
 * - Zero external paid dependencies and zero Firestore read/write amplification.
 * - Counters reset automatically at UTC midnight (`YYYY-MM-DD`).
 * - Per-user tracking maps are strictly bounded (`MAX_TRACKED_USERS_PER_SCOPE = 5_000`)
 *   with oldest-key eviction to prevent memory exhaustion.
 * - Fail-closed when a daily cap is reached (`allowed: false` + `retryAfterSec`).
 * - On single-instance Render Free (`plan: free`, 1 instance), in-memory daily caps
 *   are authoritative across requests for the lifetime of the container. Process
 *   restarts (e.g. free-tier sleep/wake) reset in-memory counters, so upstream
 *   provider dashboards (Gemini / Mappls / Cloudinary) remain the hard ceiling.
 */

export type QuotaScope = 'ai_classify' | 'mappls_outbound' | 'cloudinary_upload_sig';

interface ScopeState {
  dayKey: string;
  globalCount: number;
  userCounts: Map<string, number>;
  blockedCount: number;
}

const MAX_TRACKED_USERS_PER_SCOPE = 5_000;
const scopeStates = new Map<QuotaScope, ScopeState>();

export function isZeroCostMode(): boolean {
  return (process.env.ZERO_COST_MODE || 'true').trim().toLowerCase() !== 'false';
}

export function readNonNegativeIntEnv(name: string, fallback: number, max = 100_000): number {
  const raw = (process.env[name] || '').trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return Math.min(max, parsed);
}

export interface BudgetGuardConfig {
  zeroCostMode: boolean;
  aiDailyUserLimit: number;
  aiDailyGlobalLimit: number;
  mapplsDailyGlobalLimit: number;
  cloudinaryDailyGlobalLimit: number;
  cloudinaryMaxImageBytes: number;
  cloudinaryMaxVideoBytes: number;
}

export function getBudgetGuardConfig(): BudgetGuardConfig {
  const zeroCostMode = isZeroCostMode();
  return {
    zeroCostMode,
    aiDailyUserLimit: readNonNegativeIntEnv('AI_DAILY_USER_LIMIT', zeroCostMode ? 5 : 25, 1_000),
    aiDailyGlobalLimit: readNonNegativeIntEnv('AI_DAILY_GLOBAL_LIMIT', zeroCostMode ? 50 : 500, 10_000),
    mapplsDailyGlobalLimit: readNonNegativeIntEnv('MAPPLS_DAILY_GLOBAL_LIMIT', zeroCostMode ? 500 : 2_000, 50_000),
    cloudinaryDailyGlobalLimit: readNonNegativeIntEnv('CLOUDINARY_DAILY_GLOBAL_LIMIT', zeroCostMode ? 30 : 200, 5_000),
    cloudinaryMaxImageBytes: zeroCostMode ? 5_000_000 : 10_000_000,
    cloudinaryMaxVideoBytes: zeroCostMode ? 25_000_000 : 100_000_000,
  };
}

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function getSecondsUntilNextUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMidnight - nowMs) / 1000));
}

function getOrResetScopeState(scope: QuotaScope, nowMs: number): ScopeState {
  const dayKey = getUtcDayKey(nowMs);
  const existing = scopeStates.get(scope);
  if (existing && existing.dayKey === dayKey) {
    return existing;
  }
  const fresh: ScopeState = {
    dayKey,
    globalCount: 0,
    userCounts: new Map<string, number>(),
    blockedCount: 0,
  };
  scopeStates.set(scope, fresh);
  return fresh;
}

export interface DailyQuotaCheckResult {
  allowed: boolean;
  reason?: 'SCOPE_DISABLED' | 'GLOBAL_DAILY_LIMIT' | 'USER_DAILY_LIMIT';
  retryAfterSec: number;
  globalUsed: number;
  globalLimit: number;
  userUsed?: number;
  userLimit?: number;
  dayKey: string;
}

/**
 * Checks and atomically consumes 1 unit of daily UTC quota if within caps.
 * Never consumes quota when blocked. Limit of `0` disables the scope fail-closed.
 */
export function checkAndConsumeDailyQuota(input: {
  scope: QuotaScope;
  globalLimit: number;
  userLimit?: number;
  uid?: string;
  nowMs?: number;
}): DailyQuotaCheckResult {
  const nowMs = typeof input.nowMs === 'number' ? input.nowMs : Date.now();
  const state = getOrResetScopeState(input.scope, nowMs);
  const retryAfterSec = getSecondsUntilNextUtcMidnight(nowMs);
  const globalLimit = Math.max(0, Math.floor(input.globalLimit));
  const userLimit =
    typeof input.userLimit === 'number' ? Math.max(0, Math.floor(input.userLimit)) : undefined;

  if (globalLimit === 0 || userLimit === 0) {
    state.blockedCount += 1;
    return {
      allowed: false,
      reason: 'SCOPE_DISABLED',
      retryAfterSec,
      globalUsed: state.globalCount,
      globalLimit,
      userLimit,
      dayKey: state.dayKey,
    };
  }

  if (state.globalCount >= globalLimit) {
    state.blockedCount += 1;
    return {
      allowed: false,
      reason: 'GLOBAL_DAILY_LIMIT',
      retryAfterSec,
      globalUsed: state.globalCount,
      globalLimit,
      userLimit,
      dayKey: state.dayKey,
    };
  }

  const uidKey = input.uid ? input.uid.slice(0, 128) : undefined;
  let currentUserUsed = 0;
  if (uidKey && userLimit !== undefined) {
    currentUserUsed = state.userCounts.get(uidKey) || 0;
    if (currentUserUsed >= userLimit) {
      state.blockedCount += 1;
      return {
        allowed: false,
        reason: 'USER_DAILY_LIMIT',
        retryAfterSec,
        globalUsed: state.globalCount,
        globalLimit,
        userUsed: currentUserUsed,
        userLimit,
        dayKey: state.dayKey,
      };
    }
  }

  // Within limits: consume quota atomically
  state.globalCount += 1;
  if (uidKey && userLimit !== undefined) {
    if (!state.userCounts.has(uidKey) && state.userCounts.size >= MAX_TRACKED_USERS_PER_SCOPE) {
      const oldestKey = state.userCounts.keys().next().value;
      if (oldestKey !== undefined) state.userCounts.delete(oldestKey);
    }
    state.userCounts.set(uidKey, currentUserUsed + 1);
    currentUserUsed += 1;
  }

  return {
    allowed: true,
    retryAfterSec,
    globalUsed: state.globalCount,
    globalLimit,
    userUsed: uidKey && userLimit !== undefined ? currentUserUsed : undefined,
    userLimit,
    dayKey: state.dayKey,
  };
}

/**
 * Aggregate-only status for admin `/api/security/status` posture (no PII or UIDs).
 */
export function getBudgetGuardStatus(nowMs = Date.now()) {
  const cfg = getBudgetGuardConfig();
  const summarize = (scope: QuotaScope, globalLimit: number) => {
    const s = getOrResetScopeState(scope, nowMs);
    return {
      dayKey: s.dayKey,
      globalUsed: s.globalCount,
      globalLimit,
      trackedUsers: s.userCounts.size,
      blockedToday: s.blockedCount,
    };
  };
  return {
    zeroCostMode: cfg.zeroCostMode,
    enforcementStore: 'IN_MEMORY_UTC_DAILY_BOUNDED',
    restartCaveat:
      'In-memory daily counters reset on process restart or free-tier sleep/wake; keep provider console hard limits configured.',
    caps: {
      aiDailyUserLimit: cfg.aiDailyUserLimit,
      aiDailyGlobalLimit: cfg.aiDailyGlobalLimit,
      mapplsDailyGlobalLimit: cfg.mapplsDailyGlobalLimit,
      cloudinaryDailyGlobalLimit: cfg.cloudinaryDailyGlobalLimit,
      cloudinaryMaxImageBytes: cfg.cloudinaryMaxImageBytes,
      cloudinaryMaxVideoBytes: cfg.cloudinaryMaxVideoBytes,
    },
    usage: {
      aiClassify: summarize('ai_classify', cfg.aiDailyGlobalLimit),
      mapplsOutbound: summarize('mappls_outbound', cfg.mapplsDailyGlobalLimit),
      cloudinaryUploadSig: summarize('cloudinary_upload_sig', cfg.cloudinaryDailyGlobalLimit),
    },
  };
}

/**
 * Strictly for automated unit tests — refuses execution in production.
 */
export function resetDailyQuotasForTests(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('TEST_QUOTA_RESET_FORBIDDEN_IN_PRODUCTION');
  }
  scopeStates.clear();
}
