import React, { useId, useMemo } from 'react';
import { Calendar, Clock, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  addDaysToDateString,
  checkSlotAgainstAvailability,
  DEFAULT_APP_TIMEZONE,
  getDefaultAppointmentDate,
  getLocalDateString,
  HOURLY_SLOTS,
  MAX_ADVANCE_DAYS,
  validateOneHourSlot,
} from '../lib/scheduling';
import type { ProviderAvailabilitySchedule, TimeSlotWindow } from '../types';

interface SlotPickerCardProps {
  title?: string;
  subtitle?: string;
  timezone?: string;
  selectedDate: string;
  selectedStartTime: string;
  note?: string;
  showNoteInput?: boolean;
  availabilitySchedule?: ProviderAvailabilitySchedule | null;
  availabilityStatus?: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  existingLocks?: Array<{ requestId: string; startUtc: string; endUtc: string; status: 'LOCKED' | 'RELEASED' }>;
  ignoreRequestId?: string;
  onChangeDate: (date: string) => void;
  onChangeStartTime: (startTime: string) => void;
  onChangeNote?: (note: string) => void;
  onSelectValidSlot?: (slot: TimeSlotWindow | null) => void;
  disabled?: boolean;
}

export const SlotPickerCard: React.FC<SlotPickerCardProps> = ({
  title = 'Preferred 1-hour appointment slot',
  subtitle = 'Select a date and 1-hour window (6:00 AM – 9:00 PM).',
  timezone = DEFAULT_APP_TIMEZONE,
  selectedDate,
  selectedStartTime,
  note = '',
  showNoteInput = false,
  availabilitySchedule,
  availabilityStatus = 'AVAILABLE',
  existingLocks = [],
  ignoreRequestId,
  onChangeDate,
  onChangeStartTime,
  onChangeNote,
  onSelectValidSlot,
  disabled = false,
}) => {
  const dateInputId = useId();
  const noteInputId = useId();
  const minDate = useMemo(() => getLocalDateString(new Date(), timezone), [timezone]);
  const maxDate = useMemo(() => addDaysToDateString(minDate, MAX_ADVANCE_DAYS), [minDate]);
  const activeDate = selectedDate || getDefaultAppointmentDate(new Date(), timezone);

  const slotStatuses = useMemo(() => {
    return HOURLY_SLOTS.map((slotDef) => {
      const check = validateOneHourSlot({
        date: activeDate,
        startTime: slotDef.startTime,
        endTime: slotDef.endTime,
        timezone,
      });
      if (!check.valid || !check.slot) {
        return {
          ...slotDef,
          selectable: false,
          reason: check.code === 'SLOT_IN_PAST' ? 'Past' : 'Unavailable',
          slot: null as TimeSlotWindow | null,
        };
      }
      if (availabilitySchedule) {
        const avail = checkSlotAgainstAvailability({
          slot: check.slot,
          schedule: availabilitySchedule,
          availabilityStatus,
          existingLocks,
          ignoreRequestId,
        });
        if (!avail.available) {
          return {
            ...slotDef,
            selectable: false,
            reason:
              avail.code === 'SLOT_CONFLICT'
                ? 'Booked'
                : avail.code === 'BLOCKED_DATE' || avail.code === 'BLOCKED_PERIOD'
                  ? 'Blocked'
                  : 'Off',
            slot: null as TimeSlotWindow | null,
          };
        }
      }
      return {
        ...slotDef,
        selectable: true,
        reason: '',
        slot: check.slot,
      };
    });
  }, [activeDate, timezone, availabilitySchedule, availabilityStatus, existingLocks, ignoreRequestId]);

  const activeSlotInfo = slotStatuses.find((s) => s.startTime === selectedStartTime);
  const isBlockedDay = Boolean(availabilitySchedule?.blockedDates.includes(activeDate));

  const handlePick = (slotDef: (typeof slotStatuses)[number]) => {
    if (disabled || !slotDef.selectable) return;
    onChangeStartTime(slotDef.startTime);
    onSelectValidSlot?.(slotDef.slot);
  };

  const handleDateChange = (nextDate: string) => {
    onChangeDate(nextDate);
    const matching = HOURLY_SLOTS.find((s) => s.startTime === selectedStartTime);
    if (matching) {
      const check = validateOneHourSlot({
        date: nextDate,
        startTime: matching.startTime,
        endTime: matching.endTime,
        timezone,
      });
      onSelectValidSlot?.(check.valid && check.slot ? check.slot : null);
    } else {
      onSelectValidSlot?.(null);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            {title}
          </h3>
          <p className="text-xs text-[var(--muted)] mt-0.5">{subtitle}</p>
        </div>
        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[var(--surface-subtle)] text-[var(--muted)] border border-[var(--line)]">
          {timezone}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={dateInputId} className="block text-[11px] font-medium text-[var(--muted)] mb-1">
            Appointment Date
          </label>
          <input
            id={dateInputId}
            type="date"
            value={activeDate}
            min={minDate}
            max={maxDate}
            disabled={disabled}
            onChange={(e) => handleDateChange(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--ink)] disabled:opacity-60"
          />
        </div>
        <div className="flex items-end">
          {activeSlotInfo?.selectable && activeSlotInfo.slot ? (
            <div className="w-full min-h-[40px] rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                {activeDate} · {activeSlotInfo.label}
              </span>
            </div>
          ) : (
            <div className="w-full min-h-[40px] rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isBlockedDay ? 'Provider blocked this date' : 'Choose an available 1-hour slot'}</span>
            </div>
          )}
        </div>
      </div>

      <div>
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted)] mb-1.5">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>1-hour slots (6:00 AM – 9:00 PM)</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5" role="group" aria-label="1-hour appointment slots">
          {slotStatuses.map((slotDef) => {
            const isSelected = selectedStartTime === slotDef.startTime && slotDef.selectable;
            return (
              <button
                key={slotDef.startTime}
                type="button"
                aria-pressed={isSelected}
                disabled={disabled || !slotDef.selectable}
                onClick={() => handlePick(slotDef)}
                className={`min-h-[40px] px-2 py-2 rounded-lg border text-left transition text-[11px] leading-tight cursor-pointer ${
                  isSelected
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)] font-semibold'
                    : slotDef.selectable
                      ? 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink)] hover:border-[var(--brand)]'
                      : 'border-[var(--line)] bg-[var(--surface-subtle)]/40 text-[var(--muted)] opacity-55 cursor-not-allowed'
                }`}
              >
                <div className="font-medium truncate">{slotDef.label}</div>
                {!slotDef.selectable && <div className="text-[10px] mt-0.5">{slotDef.reason}</div>}
              </button>
            );
          })}
        </div>
      </div>

      {showNoteInput && onChangeNote && (
        <div>
          <label htmlFor={noteInputId} className="block text-[11px] font-medium text-[var(--muted)] mb-1">
            Optional scheduling note
          </label>
          <input
            id={noteInputId}
            type="text"
            maxLength={300}
            disabled={disabled}
            value={note}
            onChange={(e) => onChangeNote(e.target.value)}
            placeholder="e.g., Gate entry easier between 10–11 AM"
            className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--ink)]"
          />
        </div>
      )}
    </div>
  );
};
