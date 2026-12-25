import React, { useState } from 'react';
import { Calendar, Clock, Plus, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  buildDefaultAvailabilitySchedule,
  COMMON_TIMEZONES,
  formatHour12,
  formatHourHH00,
  getDefaultAppointmentDate,
  SLOT_MAX_END_HOUR,
  SLOT_MIN_START_HOUR,
  validateBlockedPeriod,
  WEEKDAYS_SHORT,
} from '../lib/scheduling';
import type { BlockedTimePeriod, ProfessionalProfile, ProviderAvailabilitySchedule, WeekdayShort } from '../types';

interface AvailabilityManagerProps {
  pro: ProfessionalProfile;
  schedule?: ProviderAvailabilitySchedule | null;
  onSave: (schedule: ProviderAvailabilitySchedule) => Promise<{ ok: boolean; message?: string }>;
}

const START_HOURS = Array.from({ length: SLOT_MAX_END_HOUR - SLOT_MIN_START_HOUR }, (_, i) => SLOT_MIN_START_HOUR + i);
const END_HOURS = Array.from({ length: SLOT_MAX_END_HOUR - SLOT_MIN_START_HOUR }, (_, i) => SLOT_MIN_START_HOUR + 1 + i);

export const AvailabilityManager: React.FC<AvailabilityManagerProps> = ({ pro, schedule, onSave }) => {
  const initial =
    schedule ||
    buildDefaultAvailabilitySchedule({
      proId: pro.uid,
      workingDays: pro.workingDays,
      workingHours: pro.workingHours,
    });

  const [timezone, setTimezone] = useState(initial.timezone);
  const [workingDays, setWorkingDays] = useState<WeekdayShort[]>(initial.workingDays);
  const [startHour, setStartHour] = useState<number>(initial.startHour);
  const [endHour, setEndHour] = useState<number>(initial.endHour);
  const [blockedDates, setBlockedDates] = useState<string[]>(initial.blockedDates);
  const [blockedPeriods, setBlockedPeriods] = useState<BlockedTimePeriod[]>(initial.blockedPeriods);

  const [newBlockedDate, setNewBlockedDate] = useState(getDefaultAppointmentDate(new Date(), initial.timezone));
  const [periodDate, setPeriodDate] = useState(getDefaultAppointmentDate(new Date(), initial.timezone));
  const [periodStart, setPeriodStart] = useState('13:00');
  const [periodEnd, setPeriodEnd] = useState('14:00');
  const [periodReason, setPeriodReason] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const toggleDay = (day: WeekdayShort) => {
    setWorkingDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const handleAddBlockedDate = () => {
    if (!newBlockedDate || blockedDates.includes(newBlockedDate)) return;
    setBlockedDates((prev) => [...prev, newBlockedDate].sort().slice(0, 90));
  };

  const handleAddBlockedPeriod = () => {
    const candidate: BlockedTimePeriod = {
      id: `blk_${Date.now().toString(36)}`,
      date: periodDate,
      startTime: periodStart,
      endTime: periodEnd,
      reason: periodReason.trim() || undefined,
    };
    const check = validateBlockedPeriod(candidate, timezone);
    if (!check.valid) {
      setFeedback({ ok: false, text: check.message || 'Invalid blocked period.' });
      return;
    }
    setBlockedPeriods((prev) => [...prev, candidate].slice(0, 60));
    setPeriodReason('');
    setFeedback(null);
  };

  const handleSave = async () => {
    if (endHour <= startHour) {
      setFeedback({ ok: false, text: 'End hour must be after start hour.' });
      return;
    }
    if (workingDays.length === 0) {
      setFeedback({ ok: false, text: 'Select at least one working day.' });
      return;
    }
    for (const period of blockedPeriods) {
      const check = validateBlockedPeriod(period, timezone);
      if (!check.valid) {
        setFeedback({ ok: false, text: check.message || `Invalid blocked period on ${period.date}.` });
        return;
      }
    }
    setSaving(true);
    setFeedback(null);
    const res = await onSave({
      proId: pro.uid,
      timezone,
      workingDays,
      startHour,
      endHour,
      blockedDates,
      blockedPeriods,
      updatedAt: new Date().toISOString(),
    });
    setSaving(false);
    setFeedback({
      ok: res.ok,
      text: res.message || (res.ok ? 'Availability schedule saved.' : 'Could not save availability.'),
    });
  };

  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-[var(--ink)] flex items-center gap-2">
            <Calendar className="w-5 h-5 text-teal-600 dark:text-teal-400" />
            Appointment Availability Schedule
          </h2>
          <p className="text-xs text-[var(--muted)] mt-0.5">
            Set working days, hours (6:00 AM – 9:00 PM), blocked dates, and unavailable time windows. Double-booking is blocked automatically.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--muted)] mb-1">Timezone</label>
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--ink)]"
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--muted)] mb-1">Start Hour</label>
          <select
            value={startHour}
            onChange={(e) => {
              const next = Number(e.target.value);
              setStartHour(next);
              if (endHour <= next) setEndHour(Math.min(SLOT_MAX_END_HOUR, next + 1));
            }}
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--ink)]"
          >
            {START_HOURS.map((h) => (
              <option key={h} value={h}>
                {formatHour12(h)} ({formatHourHH00(h)})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--muted)] mb-1">End Hour</label>
          <select
            value={endHour}
            onChange={(e) => setEndHour(Number(e.target.value))}
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--ink)]"
          >
            {END_HOURS.filter((h) => h > startHour).map((h) => (
              <option key={h} value={h}>
                {formatHour12(h)} ({formatHourHH00(h)})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[var(--muted)] mb-2">Working Days</label>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS_SHORT.map((day) => {
            const active = workingDays.includes(day);
            return (
              <button
                key={day}
                type="button"
                onClick={() => toggleDay(day)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
                  active
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:border-teal-500'
                }`}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[var(--line)]">
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-[var(--ink)]">Blocked Full Dates</h3>
          <div className="flex gap-2">
            <input
              type="date"
              value={newBlockedDate}
              onChange={(e) => setNewBlockedDate(e.target.value)}
              className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs text-[var(--ink)]"
            />
            <button
              type="button"
              onClick={handleAddBlockedDate}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] text-xs font-medium text-[var(--ink)] hover:border-teal-500"
            >
              <Plus className="w-3.5 h-3.5" /> Block Day
            </button>
          </div>
          {blockedDates.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No full days blocked.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {blockedDates.map((d) => (
                <span
                  key={d}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/25 text-xs text-rose-800 dark:text-rose-200"
                >
                  {d}
                  <button type="button" onClick={() => setBlockedDates((prev) => prev.filter((x) => x !== d))}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-teal-600" /> Blocked Time Periods
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <input
              type="date"
              value={periodDate}
              onChange={(e) => setPeriodDate(e.target.value)}
              className="col-span-2 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2 py-1.5 text-xs text-[var(--ink)]"
            />
            <select
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2 py-1.5 text-xs text-[var(--ink)]"
            >
              {START_HOURS.map((h) => (
                <option key={h} value={formatHourHH00(h)}>
                  {formatHourHH00(h)}
                </option>
              ))}
            </select>
            <select
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2 py-1.5 text-xs text-[var(--ink)]"
            >
              {END_HOURS.map((h) => (
                <option key={h} value={formatHourHH00(h)}>
                  {formatHourHH00(h)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={periodReason}
              onChange={(e) => setPeriodReason(e.target.value)}
              placeholder="Optional reason (e.g., Lunch / prior offline job)"
              maxLength={120}
              className="flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs text-[var(--ink)]"
            />
            <button
              type="button"
              onClick={handleAddBlockedPeriod}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)] text-xs font-medium text-[var(--ink)] hover:border-teal-500"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
          {blockedPeriods.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No partial time blocks configured.</p>
          ) : (
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {blockedPeriods.map((bp) => (
                <div
                  key={bp.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] text-xs"
                >
                  <span className="truncate text-[var(--ink)]">
                    <strong>{bp.date}</strong> · {bp.startTime}–{bp.endTime}
                    {bp.reason ? ` (${bp.reason})` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBlockedPeriods((prev) => prev.filter((x) => x.id !== bp.id))}
                    className="text-rose-600 hover:text-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs border ${
            feedback.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Availability Schedule'}
        </button>
      </div>
    </section>
  );
};
