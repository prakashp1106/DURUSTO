import React, { useEffect, useState } from 'react';
import { AlertTriangle, Database, Inbox, RefreshCw, ShieldAlert } from 'lucide-react';
import { Dialog } from '../ui';

export type AdminRemoteState = 'LOADING' | 'OK' | 'EMPTY' | 'DATABASE_UNAVAILABLE' | 'PERMISSION_DENIED' | 'ERROR';

export const AdminDataNotice: React.FC<{
  state: Exclude<AdminRemoteState, 'OK'>;
  title?: string;
  message?: string;
  onRetry?: () => void;
}> = ({ state, title, message, onRetry }) => {
  if (state === 'LOADING') {
    return (
      <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading records">
        {[1, 2, 3].map((row) => (
          <div key={row} className="h-14 animate-pulse rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]" />
        ))}
      </div>
    );
  }

  const meta =
    state === 'DATABASE_UNAVAILABLE'
      ? {
          icon: Database,
          heading: title || 'Server-side Firestore access unavailable',
          tone: 'text-[var(--amber-ink)]',
          surface: 'border-[var(--amber)]/40 bg-[var(--amber-soft)]',
          body:
            message ||
            'Your project is running in billing-free Starter Tier mode without server-side Firestore IAM (roles/datastore.user). Records are not fetched and zero values are not fabricated.',
        }
      : state === 'PERMISSION_DENIED'
        ? {
            icon: ShieldAlert,
            heading: title || 'Access restricted',
            tone: 'text-[var(--danger-ink)]',
            surface: 'border-[var(--danger)]/40 bg-[var(--danger-soft)]',
            body: message || 'This operation requires fresh verified developer administrator authorization.',
          }
        : state === 'EMPTY'
          ? {
              icon: Inbox,
              heading: title || 'No records found',
              tone: 'text-[var(--ink)]',
              surface: 'border-[var(--line)] bg-[var(--surface)]',
              body: message || 'Verified zero matching records exist in the database.',
            }
          : {
              icon: AlertTriangle,
              heading: title || 'Could not load data',
              tone: 'text-[var(--danger-ink)]',
              surface: 'border-[var(--danger)]/40 bg-[var(--danger-soft)]',
              body: message || 'An unexpected error occurred while contacting the server API.',
            };

  const Icon = meta.icon;

  return (
    <div role="status" className={`rounded-xl border p-5 ${meta.surface}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 max-w-2xl">
          <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${meta.tone}`} aria-hidden="true" />
          <div className="space-y-1">
            <p className={`text-sm font-semibold ${meta.tone}`}>{meta.heading}</p>
            <p className="text-xs leading-relaxed text-[var(--muted)]">{meta.body}</p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
};

export interface ConfirmReasonDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  minReasonLength?: number;
  busy?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

export const ConfirmReasonDialog: React.FC<ConfirmReasonDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  danger = false,
  minReasonLength = 5,
  busy = false,
  error = '',
  onCancel,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    setReason('');
    setAcknowledged(false);
  }, [open, title]);

  const handleClose = () => {
    setReason('');
    setAcknowledged(false);
    onCancel();
  };

  const canSubmit = reason.trim().length >= minReasonLength && acknowledged && !busy;

  return (
    <Dialog open={open} onClose={handleClose} title={title}>
      <div className="space-y-4 text-xs">
        <p className="leading-relaxed text-[var(--muted)]">{description}</p>
        <label className="block space-y-1.5">
          <span className="font-semibold text-[var(--ink)]">
            Documented reason (recorded in append-only audit trail)
          </span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder={`Enter a clear reason (minimum ${minReasonLength} characters)...`}
            className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2.5 text-sm text-[var(--ink)]"
          />
        </label>
        <label className="flex items-start gap-2 text-[var(--ink)] cursor-pointer">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
          />
          <span>I confirm this administrative action is authorized, justified, and will be audited.</span>
        </label>
        {error && (
          <p className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 font-medium text-[var(--danger-ink)]" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--line)]">
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[38px] rounded-lg border border-[var(--line)] px-4 text-xs font-medium text-[var(--ink)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              const trimmed = reason.trim();
              onConfirm(trimmed);
            }}
            className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              danger
                ? 'bg-[var(--danger)] text-white'
                : 'bg-[var(--brand)] text-[var(--brand-ink)]'
            }`}
          >
            {busy ? 'Applying...' : confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
};

export function statusTextColor(status: string): string {
  const s = status.toUpperCase();
  if (s.includes('ELIGIBLE') || s === 'ACTIVE' || s === 'RESOLVED' || s === 'COMPLETED' || s === 'UP' || s === 'OK' || s === 'SUCCESS') {
    return 'text-[var(--success-ink)]';
  }
  if (s.includes('SUSPEND') || s.includes('REJECT') || s.includes('CANCEL') || s === 'ERROR' || s === 'DENIED' || s === 'CRITICAL' || s === 'HIGH') {
    return 'text-[var(--danger-ink)]';
  }
  if (s.includes('PENDING') || s.includes('WAIT') || s.includes('REVERIF') || s.includes('RESTRICT') || s.includes('HOLD') || s.includes('WARN') || s.includes('UNAVAILABLE')) {
    return 'text-[var(--amber-ink)]';
  }
  return 'text-[var(--muted)]';
}
