/**
 * DURUSTO Phase 2 Milestone 1 — Shared Pure Scheduling & Time-Slot Domain Logic.
 *
 * Design rules:
 * - Default configured timezone: Asia/Kolkata (IST, UTC+05:30).
 * - All appointments are strictly 1-hour slots between 06:00 and 21:00 local time
 *   (start hours 6..20, ending 7..21).
 * - Storage always retains both UTC ISO timestamps (`startUtc`, `endUtc`) AND the
 *   intended local calendar representation (`date`, `startTime`, `endTime`, `timezone`).
 * - Overlap policy: half-open intervals [startUtc, endUtc) — back-to-back slots
 *   (e.g. 09:00-10:00 and 10:00-11:00) do NOT overlap; any positive intersection
 *   IS a conflict.
 * - Pure deterministic TypeScript shared across frontend, backend, and tests.
 */
import type {
  BlockedTimePeriod,
  BookingStatus,
  ProviderAvailabilitySchedule,
  SlotProposalRecord,
  TimeSlotWindow,
  WeekdayShort,
} from '../types';

/**
 * Explicit server & UI allowlist of booking statuses eligible for appointment slot negotiation.
 * Execution, post-execution, disputed, reopened, terminal, and unassigned statuses are excluded.
 */
export const SCHEDULING_ELIGIBLE_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'PROVISIONALLY_ACCEPTED',
  'SLOT_NEGOTIATION',
  'MUTUAL_SLOT_ACCEPTED',
  'AGREEMENT_CONFIRMATION',
  'CHAT_OPEN',
  'MUTUAL_AGREEMENT_PENDING',
  'CONFIRMED',
]);

/**
 * Statuses that may hold an active server-side providerSlotLocks document.
 * Matches `isConfirmedStatus()` in firestore.rules.
 */
export const LOCK_HOLDING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'CONFIRMED',
  'PROVIDER_ARRIVED',
  'START_OTP_VERIFIED',
  'BEFORE_EVIDENCE_PENDING',
  'INSPECTION',
  'ESTIMATE_PENDING',
  'ESTIMATE_APPROVED',
  'IN_PROGRESS',
  'AFTER_EVIDENCE_PENDING',
  'COMPLETION_PENDING',
  'COMPLETED_PROVIDER_REPORTED',
  'USER_CONFIRMED_RESOLVED',
  'PARTIALLY_RESOLVED',
  'DISPUTED',
  'REOPENED',
]);

export function isSchedulingEligibleStatus(status: BookingStatus): boolean {
  return SCHEDULING_ELIGIBLE_STATUSES.has(status);
}

export function isLockHoldingStatus(status: BookingStatus): boolean {
  return LOCK_HOLDING_STATUSES.has(status);
}

export const DEFAULT_APP_TIMEZONE = 'Asia/Kolkata';
export const SLOT_MIN_START_HOUR = 6; // 06:00
export const SLOT_MAX_END_HOUR = 21; // 21:00 (latest 1-hour slot is 20:00 - 21:00)
export const SLOT_MAX_START_HOUR = SLOT_MAX_END_HOUR - 1; // 20
export const SLOT_DURATION_MINUTES = 60;
export const MAX_BOOKING_HORIZON_DAYS = 90;
export const MAX_ADVANCE_DAYS = MAX_BOOKING_HORIZON_DAYS;
export const COMMON_TIMEZONES: readonly string[] = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
] as const;

export const WEEKDAYS_SHORT: readonly WeekdayShort[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_HOUR_REGEX = /^([01]\d|2[0-3]):00$/;

export const HOURLY_SLOTS: ReadonlyArray<{
  startHour: number;
  endHour: number;
  startTime: string;
  endTime: string;
  label: string;
}> = Array.from({ length: SLOT_MAX_END_HOUR - SLOT_MIN_START_HOUR }, (_, idx) => {
  const startHour = SLOT_MIN_START_HOUR + idx;
  const endHour = startHour + 1;
  const startTime = formatHourHH00(startHour);
  const endTime = formatHourHH00(endHour);
  return {
    startHour,
    endHour,
    startTime,
    endTime,
    label: `${formatHour12(startHour)} – ${formatHour12(endHour)}`,
  };
});

export function formatHourHH00(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function formatHour12(hour: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${period}`;
}

export function formatSlotLabel(startTime: string, endTime: string): string {
  const sh = parseHourFromTime(startTime);
  const eh = parseHourFromTime(endTime);
  if (sh === null || eh === null) return `${startTime} – ${endTime}`;
  return `${formatHour12(sh)} – ${formatHour12(eh)}`;
}

export function parseHourFromTime(time: string): number | null {
  if (typeof time !== 'string' || !TIME_HOUR_REGEX.test(time.trim())) return null;
  return Number(time.trim().slice(0, 2));
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Returns local date parts for a UTC instant in the given IANA timezone.
 */
function getZonedParts(epochMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(new Date(epochMs));
  const lookup = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour: lookup('hour') % 24,
    minute: lookup('minute'),
    second: lookup('second'),
  };
}

/**
 * Computes the timezone offset in milliseconds (local - UTC) at a given UTC instant.
 */
function getTimeZoneOffsetMs(epochMs: number, timeZone: string): number {
  const p = getZonedParts(epochMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncatedEpoch = Math.floor(epochMs / 1000) * 1000;
  return asUtc - truncatedEpoch;
}

export type LocalTimeResolution =
  | { ok: true; utcIso: string }
  | { ok: false; code: 'INVALID_DATE' | 'INVALID_TIMEZONE' | 'INVALID_TIME' | 'NONEXISTENT_LOCAL_TIME' | 'AMBIGUOUS_LOCAL_TIME'; message: string };

function partsMatchWallClock(
  p: { year: number; month: number; day: number; hour: number; minute: number },
  y: number,
  m: number,
  d: number,
  hour: number,
  minute: number
): boolean {
  return p.year === y && p.month === m && p.day === d && p.hour === hour && p.minute === minute;
}

/**
 * Strictly resolves a local wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) in `timeZone`
 * to an exact, unique UTC ISO string.
 * - Rejects nonexistent spring-forward times (DST gap) instead of silently shifting.
 * - Rejects ambiguous fall-back times (DST overlap) where the local time occurs twice.
 */
export function resolveLocalDateTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string
): LocalTimeResolution {
  if (!isValidCalendarDate(dateStr)) {
    return { ok: false, code: 'INVALID_DATE', message: `Invalid calendar date: ${dateStr}` };
  }
  if (!isValidTimeZone(timeZone)) {
    return { ok: false, code: 'INVALID_TIMEZONE', message: `Invalid IANA timezone: ${timeZone}` };
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!match) {
    return { ok: false, code: 'INVALID_TIME', message: `Invalid local time format: ${timeStr}` };
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const hour = Number(match[1]);
  const minute = Number(match[2]);

  const naiveUtcMs = Date.UTC(y, m - 1, d, hour, minute, 0, 0);
  // Sample offsets well before and after the wall-clock instant to bracket any DST transition
  // (including 30-minute transitions such as Australia/Lord_Howe and 1–2 hour transitions).
  const probeOffsets = new Set<number>([
    getTimeZoneOffsetMs(naiveUtcMs - 6 * 3_600_000, timeZone),
    getTimeZoneOffsetMs(naiveUtcMs, timeZone),
    getTimeZoneOffsetMs(naiveUtcMs + 6 * 3_600_000, timeZone),
  ]);

  const validCandidates = new Set<number>();
  for (const offset of probeOffsets) {
    const candidateMs = naiveUtcMs - offset;
    const zoned = getZonedParts(candidateMs, timeZone);
    if (partsMatchWallClock(zoned, y, m, d, hour, minute)) {
      validCandidates.add(candidateMs);
    }
  }

  if (validCandidates.size === 0) {
    return {
      ok: false,
      code: 'NONEXISTENT_LOCAL_TIME',
      message: `The local time ${dateStr} ${timeStr} does not exist in ${timeZone} due to a daylight-saving transition.`,
    };
  }
  if (validCandidates.size > 1) {
    return {
      ok: false,
      code: 'AMBIGUOUS_LOCAL_TIME',
      message: `The local time ${dateStr} ${timeStr} is ambiguous in ${timeZone} because it occurs twice during a daylight-saving transition.`,
    };
  }

  const [resolvedMs] = Array.from(validCandidates);
  return { ok: true, utcIso: new Date(resolvedMs).toISOString() };
}

/**
 * Converts a local wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) in `timeZone`
 * into an exact UTC ISO string. Throws if the local time is invalid, nonexistent, or ambiguous.
 */
export function localDateTimeToUtcIso(dateStr: string, timeStr: string, timeZone: string): string {
  const res = resolveLocalDateTimeToUtc(dateStr, timeStr, timeZone);
  if (!res.ok) {
    throw new Error(`${res.code}:${dateStr}T${timeStr}@${timeZone}`);
  }
  return res.utcIso;
}

/**
 * Formats an instant (`Date` or ISO string) as `YYYY-MM-DD` in the given timezone.
 */
export function getLocalDateString(instant: Date | string, timeZone = DEFAULT_APP_TIMEZONE): string {
  const ms = typeof instant === 'string' ? Date.parse(instant) : instant.getTime();
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_APP_TIMEZONE;
  const p = getZonedParts(ms, tz);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Returns the short weekday name (`Sun`..`Sat`) for a `YYYY-MM-DD` date in the given timezone.
 */
export function getLocalWeekdayShort(dateStr: string, timeZone = DEFAULT_APP_TIMEZONE): WeekdayShort {
  const utcIso = localDateTimeToUtcIso(dateStr, '12:00', isValidTimeZone(timeZone) ? timeZone : DEFAULT_APP_TIMEZONE);
  const dayName = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(new Date(utcIso));
  const match = WEEKDAYS_SHORT.find((w) => w.toLowerCase() === dayName.slice(0, 3).toLowerCase());
  return match || 'Mon';
}

/**
 * Adds `days` calendar days to a `YYYY-MM-DD` string safely in UTC calendar arithmetic.
 */
export function addDaysToDateString(dateStr: string, days: number): string {
  if (!isValidCalendarDate(dateStr)) throw new Error(`INVALID_DATE:${dateStr}`);
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function getDefaultAppointmentDate(now: Date = new Date(), timeZone = DEFAULT_APP_TIMEZONE): string {
  const today = getLocalDateString(now, timeZone);
  return addDaysToDateString(today, 1);
}

/**
 * Deterministic UTC-based lock key for exact 1-hour slot reservation documents.
 */
export function buildSlotLockKey(proId: string, startUtcIso: string): string {
  const safePro = proId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const compactUtc = startUtcIso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${safePro}_${compactUtc}`;
}

/**
 * Half-open interval overlap check: `[aStart, aEnd)` overlaps `[bStart, bEnd)` iff `aStart < bEnd && bStart < aEnd`.
 */
export function intervalsOverlap(aStartMs: number, aEndMs: number, bStartMs: number, bEndMs: number): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

export interface SlotValidationResult {
  valid: boolean;
  code?:
    | 'INVALID_DATE'
    | 'INVALID_TIMEZONE'
    | 'INVALID_TIME_FORMAT'
    | 'OUT_OF_HOURS'
    | 'INVALID_DURATION'
    | 'NONEXISTENT_LOCAL_TIME'
    | 'AMBIGUOUS_LOCAL_TIME'
    | 'INCONSISTENT_UTC'
    | 'SLOT_IN_PAST'
    | 'SLOT_TOO_FAR';
  message?: string;
  slot?: TimeSlotWindow;
}

/**
 * Validates that a requested slot is:
 * - a real calendar date in a valid IANA timezone
 * - strictly on the hour (`HH:00`) between `06:00` and `21:00` local time
 * - neither nonexistent nor ambiguous due to daylight-saving transitions
 * - strictly 60 real UTC minutes long (`endMs - startMs === 3_600_000`)
 * - consistent with optional caller-supplied `startUtc`/`endUtc`
 * - not in the past relative to `now` (and within `MAX_BOOKING_HORIZON_DAYS`)
 */
export function validateOneHourSlot(
  input: {
    date: string;
    startTime: string;
    endTime: string;
    timezone?: string;
    startUtc?: string;
    endUtc?: string;
  },
  opts: { now?: Date; allowPastForHistory?: boolean } = {}
): SlotValidationResult {
  const timezone = (input.timezone || DEFAULT_APP_TIMEZONE).trim();
  if (!isValidTimeZone(timezone)) {
    return { valid: false, code: 'INVALID_TIMEZONE', message: 'Invalid appointment timezone.' };
  }
  if (!isValidCalendarDate(input.date?.trim())) {
    return { valid: false, code: 'INVALID_DATE', message: 'Select a valid appointment date (YYYY-MM-DD).' };
  }

  const startHour = parseHourFromTime(input.startTime);
  const endHour = parseHourFromTime(input.endTime);
  if (startHour === null || endHour === null) {
    return {
      valid: false,
      code: 'INVALID_TIME_FORMAT',
      message: 'Appointment times must be on the hour in 24-hour HH:00 format.',
    };
  }
  if (startHour < SLOT_MIN_START_HOUR || startHour > SLOT_MAX_START_HOUR || endHour > SLOT_MAX_END_HOUR) {
    return {
      valid: false,
      code: 'OUT_OF_HOURS',
      message: 'Appointments must be scheduled between 6:00 AM and 9:00 PM local time.',
    };
  }
  if (endHour - startHour !== 1) {
    return {
      valid: false,
      code: 'INVALID_DURATION',
      message: 'Each appointment slot must be exactly one hour long.',
    };
  }

  const date = input.date.trim();
  const startTime = formatHourHH00(startHour);
  const endTime = formatHourHH00(endHour);
  const startRes = resolveLocalDateTimeToUtc(date, startTime, timezone);
  if (!startRes.ok) {
    return {
      valid: false,
      code: startRes.code === 'NONEXISTENT_LOCAL_TIME' || startRes.code === 'AMBIGUOUS_LOCAL_TIME' ? startRes.code : 'INVALID_DATE',
      message: startRes.message,
    };
  }
  const endRes = resolveLocalDateTimeToUtc(date, endTime, timezone);
  if (!endRes.ok) {
    return {
      valid: false,
      code: endRes.code === 'NONEXISTENT_LOCAL_TIME' || endRes.code === 'AMBIGUOUS_LOCAL_TIME' ? endRes.code : 'INVALID_DATE',
      message: endRes.message,
    };
  }

  const startUtc = startRes.utcIso;
  const endUtc = endRes.utcIso;
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  if (endMs - startMs !== SLOT_DURATION_MINUTES * 60_000) {
    return {
      valid: false,
      code: 'INVALID_DURATION',
      message: 'Selected appointment slot must span exactly 60 real minutes in UTC.',
    };
  }
  if (input.startUtc && input.startUtc !== startUtc) {
    return {
      valid: false,
      code: 'INCONSISTENT_UTC',
      message: 'Provided startUtc does not match the selected local date, time, and timezone.',
    };
  }
  if (input.endUtc && input.endUtc !== endUtc) {
    return {
      valid: false,
      code: 'INCONSISTENT_UTC',
      message: 'Provided endUtc does not match the selected local date, time, and timezone.',
    };
  }

  const now = opts.now ?? new Date();
  if (!opts.allowPastForHistory) {
    if (startMs <= now.getTime()) {
      return { valid: false, code: 'SLOT_IN_PAST', message: 'Selected appointment slot is already in the past.' };
    }
    const maxHorizonMs = now.getTime() + MAX_BOOKING_HORIZON_DAYS * 86_400_000;
    if (startMs > maxHorizonMs) {
      return {
        valid: false,
        code: 'SLOT_TOO_FAR',
        message: `Appointments can only be booked up to ${MAX_BOOKING_HORIZON_DAYS} days in advance.`,
      };
    }
  }

  return {
    valid: true,
    slot: { date, startTime, endTime, timezone, startUtc, endUtc },
  };
}

/**
 * Parses legacy human-readable `workingHours` strings like `"09:00 – 19:00"` or `"08:00-18:00"`
 * into bounded numeric start/end hours clamped to `[6, 21]`.
 */
export function parseWorkingHoursRange(workingHours?: string): { startHour: number; endHour: number } {
  if (!workingHours) return { startHour: 9, endHour: 19 };
  const m = /([01]?\d|2[0-3]):\d{2}\s*[–—-]\s*([01]?\d|2[0-3]):\d{2}/.exec(workingHours);
  if (!m) return { startHour: 9, endHour: 19 };
  const startHour = Math.max(SLOT_MIN_START_HOUR, Math.min(SLOT_MAX_START_HOUR, Number(m[1])));
  const endHour = Math.max(startHour + 1, Math.min(SLOT_MAX_END_HOUR, Number(m[2])));
  return { startHour, endHour };
}

export function buildDefaultAvailabilitySchedule(params: {
  proId: string;
  workingDays?: string[];
  workingHours?: string;
  timezone?: string;
  updatedAt?: string;
}): ProviderAvailabilitySchedule {
  const parsed = parseWorkingHoursRange(params.workingHours);
  const validDays = (params.workingDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']).filter((d): d is WeekdayShort =>
    WEEKDAYS_SHORT.includes(d as WeekdayShort)
  );
  return {
    proId: params.proId,
    timezone: params.timezone && isValidTimeZone(params.timezone) ? params.timezone : DEFAULT_APP_TIMEZONE,
    workingDays: validDays.length > 0 ? validDays : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    startHour: parsed.startHour,
    endHour: parsed.endHour,
    blockedDates: [],
    blockedPeriods: [],
    updatedAt: params.updatedAt || new Date().toISOString(),
  };
}

export interface AvailabilityCheckResult {
  available: boolean;
  code?:
    | 'PRO_OFFLINE'
    | 'OUTSIDE_WORKING_DAYS'
    | 'OUTSIDE_WORKING_HOURS'
    | 'BLOCKED_DATE'
    | 'BLOCKED_PERIOD'
    | 'SLOT_CONFLICT';
  message?: string;
}

export function checkSlotAgainstAvailability(params: {
  slot: TimeSlotWindow;
  schedule: ProviderAvailabilitySchedule;
  availabilityStatus?: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  existingLocks?: Array<{ startUtc: string; endUtc: string; requestId: string; status: string }>;
  ignoreRequestId?: string;
}): AvailabilityCheckResult {
  const { slot, schedule, availabilityStatus, existingLocks = [], ignoreRequestId } = params;

  if (availabilityStatus === 'OFFLINE') {
    return {
      available: false,
      code: 'PRO_OFFLINE',
      message: 'This professional is currently offline and not accepting scheduled appointments.',
    };
  }

  const slotStartMs = Date.parse(slot.startUtc);
  const slotEndMs = Date.parse(slot.endUtc);
  const proTz = isValidTimeZone(schedule.timezone) ? schedule.timezone : DEFAULT_APP_TIMEZONE;

  // Evaluate weekday and working hours strictly in the provider's configured timezone
  const localDateInProTz = getLocalDateString(slot.startUtc, proTz);
  const weekday = getLocalWeekdayShort(localDateInProTz, proTz);
  if (!schedule.workingDays.includes(weekday)) {
    return {
      available: false,
      code: 'OUTSIDE_WORKING_DAYS',
      message: `Professional does not work on ${weekday}.`,
    };
  }

  const startParts = getZonedParts(slotStartMs, proTz);
  const endParts = getZonedParts(slotEndMs - 1, proTz); // inclusive end minute check
  const localStartHour = startParts.hour + startParts.minute / 60;
  const localEndHour = endParts.hour + (endParts.minute + 1) / 60;
  const spansMidnight = getLocalDateString(new Date(slotEndMs - 1000), proTz) !== localDateInProTz;
  if (spansMidnight) {
    return {
      available: false,
      code: 'OUTSIDE_WORKING_HOURS',
      message: 'Slot crosses midnight in the professional timezone.',
    };
  }

  if (localStartHour < schedule.startHour || localEndHour > schedule.endHour) {
    return {
      available: false,
      code: 'OUTSIDE_WORKING_HOURS',
      message: `Slot falls outside the professional's working hours (${formatHour12(schedule.startHour)} – ${formatHour12(schedule.endHour)} ${proTz}).`,
    };
  }

  if (schedule.blockedDates.includes(localDateInProTz)) {
    return {
      available: false,
      code: 'BLOCKED_DATE',
      message: `Professional is unavailable on ${localDateInProTz}.`,
    };
  }

  for (const period of schedule.blockedPeriods) {
    if (!isValidCalendarDate(period.date)) continue;
    try {
      const bStart = Date.parse(localDateTimeToUtcIso(period.date, period.startTime, proTz));
      const bEnd = Date.parse(localDateTimeToUtcIso(period.date, period.endTime, proTz));
      if (bEnd > bStart && intervalsOverlap(slotStartMs, slotEndMs, bStart, bEnd)) {
        return {
          available: false,
          code: 'BLOCKED_PERIOD',
          message: period.reason
            ? `Professional is unavailable during this time (${period.reason}).`
            : 'Professional has marked this time period unavailable.',
        };
      }
    } catch {
      // ignore malformed stored period defensively
    }
  }

  for (const lock of existingLocks) {
    if (lock.status === 'RELEASED') continue;
    if (ignoreRequestId && lock.requestId === ignoreRequestId) continue;
    const lStart = Date.parse(lock.startUtc);
    const lEnd = Date.parse(lock.endUtc);
    if (Number.isFinite(lStart) && Number.isFinite(lEnd) && intervalsOverlap(slotStartMs, slotEndMs, lStart, lEnd)) {
      return {
        available: false,
        code: 'SLOT_CONFLICT',
        message: 'This time slot conflicts with an already confirmed appointment for this professional.',
      };
    }
  }

  return { available: true };
}

export function validateBlockedPeriod(
  period: BlockedTimePeriod,
  timezone?: string
): { valid: boolean; message?: string } {
  if (!isValidCalendarDate(period.date)) return { valid: false, message: 'Select a valid blocked date.' };
  const s = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(period.startTime);
  const e = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(period.endTime);
  if (!s || !e) return { valid: false, message: 'Blocked period times must use HH:MM format.' };
  const sm = Number(s[1]) * 60 + Number(s[2]);
  const em = Number(e[1]) * 60 + Number(e[2]);
  if (em <= sm) return { valid: false, message: 'Blocked period end time must be after start time.' };
  if (timezone && isValidTimeZone(timezone)) {
    const startRes = resolveLocalDateTimeToUtc(period.date, period.startTime, timezone);
    if (!startRes.ok) return { valid: false, message: startRes.message };
    const endRes = resolveLocalDateTimeToUtc(period.date, period.endTime, timezone);
    if (!endRes.ok) return { valid: false, message: endRes.message };
    if (Date.parse(endRes.utcIso) <= Date.parse(startRes.utcIso)) {
      return { valid: false, message: 'Blocked period end time must be after start time in UTC.' };
    }
  }
  return { valid: true };
}

export function formatSlotSummary(slot?: Pick<TimeSlotWindow, 'date' | 'startTime' | 'endTime' | 'timezone'> | null): string {
  if (!slot) return 'No slot selected yet';
  return `${slot.date} · ${formatSlotLabel(slot.startTime, slot.endTime)} (${slot.timezone})`;
}

export function canAcceptSlotProposal(params: {
  proposal: SlotProposalRecord;
  actorUid: string;
  actorRole: 'USER' | 'SERVICE_PROFESSIONAL';
  latestProposalVersion: number;
}): { ok: boolean; code?: string; message?: string } {
  const { proposal, actorUid, actorRole, latestProposalVersion } = params;
  if (proposal.version !== latestProposalVersion) {
    return {
      ok: false,
      code: 'STALE_SLOT_PROPOSAL',
      message: 'This slot proposal has been superseded by a newer version.',
    };
  }
  if (proposal.status !== 'PENDING') {
    return {
      ok: false,
      code: 'PROPOSAL_NOT_PENDING',
      message: `Proposal v${proposal.version} is already ${proposal.status.toLowerCase()}.`,
    };
  }
  if (proposal.proposedBy === actorUid || proposal.proposedByRole === actorRole) {
    return {
      ok: false,
      code: 'SELF_ACCEPTANCE_FORBIDDEN',
      message: 'Only the other party can accept or reject this slot proposal.',
    };
  }
  return { ok: true };
}

/**
 * Pure, zero-dependency client-side idempotency key manager for scheduling mutations.
 *
 * Ensures that:
 * - Concurrent duplicate calls (e.g., double-clicks) share the same `Idempotency-Key`.
 * - Retries after network errors, timeouts, 408, 429, or 5xx responses reuse the same key.
 * - Committed successes (`ok: true`) and terminal 4xx rejections clear the pending entry
 *   so subsequent deliberate user actions generate a fresh key.
 * - Stale responses from an earlier key never overwrite or clear a newer key for the same action.
 * - Keys are scoped to `actorUid + action + targetId + canonicalPayload` and cleared on sign-out.
 */
export const SCHEDULING_IDEMPOTENCY_CLIENT_TTL_MS = 23 * 60 * 60 * 1000;

export interface SchedulingIdempotencyLease {
  readonly cacheKey: string;
  readonly key: string;
  readonly reused: boolean;
}

export type SchedulingIdempotencySettlement = 'clear' | 'retain';

export function stableSerializeForIdempotency(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (t !== 'object') return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableSerializeForIdempotency(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const entries = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableSerializeForIdempotency(obj[k])}`);
  return `{${entries.join(',')}}`;
}

function generateClientSchedulingKey(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 16) || 'sch';
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/[^a-zA-Z0-9-]/g, '')
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${safePrefix}-${rand}`.slice(0, 64);
}

export function classifySchedulingResponseForIdempotency(
  status: number,
  ok: boolean,
  code?: string
): SchedulingIdempotencySettlement {
  if (ok) return 'clear';
  if (status === 408 || status === 429 || status >= 500) return 'retain';
  if (status === 409 && (code === 'IDEMPOTENCY_KEY_EXPIRED' || code === 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH')) {
    return 'clear';
  }
  return 'clear';
}

export class SchedulingIdempotencyKeyManager {
  private readonly pending = new Map<string, { key: string; actorUid: string; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private readonly keyGenFn: (prefix: string) => string;

  constructor(options?: { ttlMs?: number; nowFn?: () => number; keyGenFn?: (prefix: string) => string }) {
    this.ttlMs = options?.ttlMs ?? SCHEDULING_IDEMPOTENCY_CLIENT_TTL_MS;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.keyGenFn = options?.keyGenFn ?? generateClientSchedulingKey;
  }

  private pruneExpired(nowMs: number): void {
    for (const [cacheKey, entry] of this.pending.entries()) {
      if (nowMs >= entry.expiresAt) {
        this.pending.delete(cacheKey);
      }
    }
  }

  acquire(params: {
    actorUid: string;
    action: string;
    targetId: string;
    payload: unknown;
    prefix: string;
  }): SchedulingIdempotencyLease {
    const nowMs = this.nowFn();
    this.pruneExpired(nowMs);
    const actor = params.actorUid || '__anon__';
    const cacheKey = `${actor}|${params.action}|${params.targetId}|${stableSerializeForIdempotency(params.payload)}`;
    const existing = this.pending.get(cacheKey);
    if (existing && nowMs < existing.expiresAt) {
      return { cacheKey, key: existing.key, reused: true };
    }
    const key = this.keyGenFn(params.prefix);
    this.pending.set(cacheKey, {
      key,
      actorUid: actor,
      expiresAt: nowMs + this.ttlMs,
    });
    return { cacheKey, key, reused: false };
  }

  settle(lease: SchedulingIdempotencyLease, outcome: SchedulingIdempotencySettlement): void {
    const existing = this.pending.get(lease.cacheKey);
    if (!existing || existing.key !== lease.key) return;
    if (outcome === 'clear') {
      this.pending.delete(lease.cacheKey);
    } else if (this.nowFn() >= existing.expiresAt) {
      this.pending.delete(lease.cacheKey);
    }
  }

  clearForActor(actorUid: string): void {
    const actor = actorUid || '__anon__';
    for (const [cacheKey, entry] of this.pending.entries()) {
      if (entry.actorUid === actor) {
        this.pending.delete(cacheKey);
      }
    }
  }

  clearAll(): void {
    this.pending.clear();
  }

  size(): number {
    this.pruneExpired(this.nowFn());
    return this.pending.size;
  }
}

