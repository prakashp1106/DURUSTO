import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { authorizedFetch } from '../../lib/apiClient';
import { getCategoryName } from '../../data/categories';
import { getStatusLabel } from '../../lib/bookingStateMachine';
import {
  AdminDataNotice,
  ConfirmReasonDialog,
  statusTextColor,
  type AdminRemoteState,
} from './AdminStateBanner';

export interface AdminCustomerItem {
  uid: string;
  displayName: string;
  maskedEmail: string;
  maskedMobile: string;
  locality: string;
  state: string;
  accountStatus: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED' | 'DEACTIVATED' | 'DELETED';
  emailVerified: boolean;
  termsAcceptedVersion?: string;
  bookingCount: number;
  complaintCount: number;
  internalNotes: Array<{ at: string; actorUid: string; note: string }>;
  createdAt: string;
}

export const AdminCustomersSection: React.FC = () => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [state, setState] = useState<AdminRemoteState>('LOADING');
  const [message, setMessage] = useState('');
  const [items, setItems] = useState<AdminCustomerItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [pendingAction, setPendingAction] = useState<{
    customer: AdminCustomerItem;
    action: 'RESTRICT' | 'SUSPEND' | 'RESTORE' | 'ADD_NOTE';
    label: string;
    danger?: boolean;
    idempotencyKey: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    setState('LOADING');
    setMessage('');
    try {
      const qs = new URLSearchParams({ status: statusFilter, search: search.trim(), pageSize: '50' });
      const res = await authorizedFetch(`/api/admin/customers?${qs.toString()}`, { cache: 'no-store' });
      const body = (await res.json()) as {
        ok?: boolean;
        dataState?: AdminRemoteState;
        message?: string;
        items?: AdminCustomerItem[];
        truncated?: boolean;
        pagination?: { total?: number };
      };
      if (res.status === 401 || res.status === 403) {
        setState('PERMISSION_DENIED');
        setMessage(body.message || '');
        return;
      }
      if (res.status === 503) {
        setState('DATABASE_UNAVAILABLE');
        setMessage(body.message || '');
        return;
      }
      if (!res.ok) {
        setState('ERROR');
        setMessage(body.message || '');
        return;
      }
      const rows = Array.isArray(body.items) ? body.items : [];
      setItems(rows);
      setTotalCount(body.pagination?.total ?? rows.length);
      setTruncated(Boolean(body.truncated));
      setState(rows.length === 0 ? 'EMPTY' : 'OK');
    } catch {
      setState('ERROR');
      setMessage('Network error loading customer directory.');
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirm = async (reason: string) => {
    if (!pendingAction) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await authorizedFetch(
        `/api/admin/customers/${encodeURIComponent(pendingAction.customer.uid)}/status`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': pendingAction.idempotencyKey,
          },
          body: JSON.stringify({
            action: pendingAction.action,
            reason,
            note: pendingAction.action === 'ADD_NOTE' ? reason : undefined,
            confirm: true,
          }),
        }
      );
      const body = (await res.json()) as { customer?: AdminCustomerItem; message?: string; error?: string };
      if (!res.ok) {
        setActionError(body.message || body.error || `Request failed (HTTP ${res.status}).`);
        return;
      }
      setFeedback(`${pendingAction.customer.displayName}: ${pendingAction.label} recorded.`);
      setPendingAction(null);
      await load();
    } catch {
      setActionError('Network error submitting customer action.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Customer management</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Emails and mobile numbers are masked; private street addresses and coordinates are never exposed in admin views.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, locality, or ID..."
            className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] pl-9 pr-3 text-sm"
          />
        </label>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by account status"
          className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium"
        >
          <option value="ALL">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="RESTRICTED">Restricted</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
        </select>
      </div>

      {feedback && (
        <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ink)]">
          {feedback}
        </p>
      )}

      {state !== 'OK' && <AdminDataNotice state={state} message={message} onRetry={() => void load()} />}

      {state === 'OK' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--line)] text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Contact (masked)</th>
                <th className="px-4 py-3">Region</th>
                <th className="px-4 py-3 text-right">Bookings</th>
                <th className="px-4 py-3 text-right">Complaints</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {items.map((c) => (
                <tr key={c.uid} className="hover:bg-[var(--surface-subtle)]/50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[var(--ink)]">{c.displayName}</p>
                    <p className="font-mono-data text-[11px] text-[var(--muted)]">{c.uid}</p>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted)]">
                    <p>{c.maskedEmail}</p>
                    <p className="font-mono-data text-[11px]">{c.maskedMobile}</p>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted)]">{c.locality} · {c.state}</td>
                  <td className="font-mono-data px-4 py-3 text-right text-[var(--ink)]">{c.bookingCount}</td>
                  <td className="font-mono-data px-4 py-3 text-right text-[var(--ink)]">{c.complaintCount}</td>
                  <td className={`px-4 py-3 font-semibold ${statusTextColor(c.accountStatus)}`}>{c.accountStatus}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          setPendingAction({ customer: c, action: 'ADD_NOTE', label: 'Add internal note', idempotencyKey: `cust_note_${c.uid}_${Date.now()}` });
                        }}
                        className="min-h-[30px] rounded-md border border-[var(--line)] px-2 text-[11px] font-medium cursor-pointer"
                      >
                        Note
                      </button>
                      {c.accountStatus === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setPendingAction({ customer: c, action: 'RESTRICT', label: 'Restrict account', danger: true, idempotencyKey: `cust_res_${c.uid}_${Date.now()}` });
                          }}
                          className="min-h-[30px] rounded-md border border-[var(--danger)]/50 px-2 text-[11px] font-medium text-[var(--danger-ink)] cursor-pointer"
                        >
                          Restrict
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setPendingAction({ customer: c, action: 'RESTORE', label: 'Restore account', idempotencyKey: `cust_rst_${c.uid}_${Date.now()}` });
                          }}
                          className="min-h-[30px] rounded-md border border-[var(--brand)] px-2 text-[11px] font-medium text-[var(--brand)] cursor-pointer"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-[var(--line)] px-4 py-2 text-[11px] text-[var(--muted)] font-mono-data">
            Showing {items.length} of {totalCount} customers{truncated ? ' (capped at latest 200 records)' : ''}
          </p>
        </div>
      )}

      <ConfirmReasonDialog
        open={Boolean(pendingAction)}
        title={pendingAction ? `${pendingAction.label} — ${pendingAction.customer.displayName}` : ''}
        description="Legally justified administrative action enforced via the server API and recorded in the append-only audit log."
        confirmLabel={pendingAction?.label || 'Confirm'}
        danger={pendingAction?.danger}
        busy={busy}
        error={actionError}
        onCancel={() => setPendingAction(null)}
        onConfirm={(reason) => void handleConfirm(reason)}
      />
    </section>
  );
};

export interface AdminBookingItem {
  id: string;
  repairId: string;
  userId: string;
  userName: string;
  assignedProId: string | null;
  assignedProName: string | null;
  categoryId: string;
  subcategory: string;
  coarseLocality: string;
  coarsePinPrefix: string;
  status: string;
  visitCharge: number;
  slotVersion: number;
  agreementVersion: number;
  userConfirmed: boolean;
  proConfirmed: boolean;
  hasActiveScheduleLock: boolean;
  proposalCount: number;
  disputeComplaintId: string | null;
  disputeStatus: string | null;
  adminHold: boolean;
  adminHoldReason?: string;
  createdAt: string;
}

export const AdminBookingsSection: React.FC<{
  lang: string;
  expandedBookingId: string | null;
  setExpandedBookingId: (id: string | null) => void;
}> = ({ lang, expandedBookingId, setExpandedBookingId }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [state, setState] = useState<AdminRemoteState>('LOADING');
  const [message, setMessage] = useState('');
  const [items, setItems] = useState<AdminBookingItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [pendingAction, setPendingAction] = useState<{
    booking: AdminBookingItem;
    action: 'FLAG_DISPUTE_HOLD' | 'CLEAR_DISPUTE_HOLD' | 'CANCEL_WITH_REASON';
    label: string;
    danger?: boolean;
    idempotencyKey: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    setState('LOADING');
    setMessage('');
    try {
      const qs = new URLSearchParams({ status: statusFilter, search: search.trim(), pageSize: '50' });
      const res = await authorizedFetch(`/api/admin/bookings?${qs.toString()}`, { cache: 'no-store' });
      const body = (await res.json()) as {
        dataState?: AdminRemoteState;
        message?: string;
        items?: AdminBookingItem[];
        truncated?: boolean;
        pagination?: { total?: number };
      };
      if (res.status === 401 || res.status === 403) {
        setState('PERMISSION_DENIED');
        setMessage(body.message || '');
        return;
      }
      if (res.status === 503) {
        setState('DATABASE_UNAVAILABLE');
        setMessage(body.message || '');
        return;
      }
      if (!res.ok) {
        setState('ERROR');
        setMessage(body.message || '');
        return;
      }
      const rows = Array.isArray(body.items) ? body.items : [];
      setItems(rows);
      setTotalCount(body.pagination?.total ?? rows.length);
      setTruncated(Boolean(body.truncated));
      setState(rows.length === 0 ? 'EMPTY' : 'OK');
    } catch {
      setState('ERROR');
      setMessage('Network error loading bookings.');
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirm = async (reason: string) => {
    if (!pendingAction) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await authorizedFetch(
        `/api/admin/bookings/${encodeURIComponent(pendingAction.booking.id)}/intervene`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': pendingAction.idempotencyKey,
          },
          body: JSON.stringify({
            action: pendingAction.action,
            reason,
            confirm: true,
          }),
        }
      );
      const body = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setActionError(body.message || body.error || `Request failed (HTTP ${res.status}).`);
        return;
      }
      setFeedback(`${pendingAction.booking.repairId}: ${pendingAction.label} applied.`);
      setPendingAction(null);
      await load();
    } catch {
      setActionError('Network error executing intervention.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Bookings oversight</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Scheduling invariants and mutual appointment agreements cannot be silently overridden. Only coarse locality / PIN-3 is displayed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search repair ID, customer, professional, or category..."
            className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] pl-9 pr-3 text-sm"
          />
        </label>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by booking status"
          className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium"
        >
          <option value="ALL">All statuses</option>
          <option value="SUBMITTED">Submitted</option>
          <option value="MATCHING">Matching</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="IN_PROGRESS">In Progress</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {feedback && (
        <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ink)]">
          {feedback}
        </p>
      )}

      {state !== 'OK' && <AdminDataNotice state={state} message={message} onRetry={() => void load()} />}

      {state === 'OK' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--line)] text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3">Repair ID</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Professional</th>
                <th className="px-4 py-3">Area</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3 text-right">Visit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {items.map((r) => {
                const isExpanded = expandedBookingId === r.id;
                return (
                  <React.Fragment key={r.id}>
                    <tr
                      onClick={() => setExpandedBookingId(isExpanded ? null : r.id)}
                      className="cursor-pointer hover:bg-[var(--surface-subtle)]/60"
                    >
                      <td className="font-mono-data px-4 py-3 font-medium text-[var(--brand)]">
                        {r.repairId}
                        {r.adminHold ? ' · Hold' : ''}
                      </td>
                      <td className="px-4 py-3 text-[var(--ink)]">{r.userName}</td>
                      <td className="px-4 py-3 text-[var(--muted)]">{r.assignedProName || 'Unassigned'}</td>
                      <td className="px-4 py-3 text-[var(--muted)]">{r.coarseLocality} · {r.coarsePinPrefix}</td>
                      <td className={`px-4 py-3 font-medium ${statusTextColor(r.status)}`}>{getStatusLabel(r.status as never)}</td>
                      <td className="font-mono-data px-4 py-3 text-right text-[var(--ink)]">₹{r.visitCharge}</td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-[var(--surface-subtle)]/50">
                        <td colSpan={6} className="px-4 py-4 space-y-3 text-xs">
                          <div className="grid gap-3 sm:grid-cols-3 text-[var(--muted)]">
                            <p><strong className="text-[var(--ink)]">Service:</strong> {getCategoryName(r.categoryId, lang)} · {r.subcategory || 'General'}</p>
                            <p><strong className="text-[var(--ink)]">Slot / Agreement:</strong> v{r.slotVersion} / v{r.agreementVersion} ({r.userConfirmed && r.proConfirmed ? 'Mutually confirmed' : 'Pending mutual confirmation'})</p>
                            <p><strong className="text-[var(--ink)]">Lock / Proposals:</strong> {r.hasActiveScheduleLock ? 'Active lock' : 'No lock'} · {r.proposalCount} proposals</p>
                            <p><strong className="text-[var(--ink)]">Dispute:</strong> {r.disputeComplaintId ? `${r.disputeComplaintId} (${r.disputeStatus})` : 'None'}</p>
                            <p><strong className="text-[var(--ink)]">Admin hold:</strong> {r.adminHold ? r.adminHoldReason || 'Active' : 'None'}</p>
                            <p><strong className="text-[var(--ink)]">Created:</strong> {r.createdAt ? new Date(r.createdAt).toLocaleString() : '—'}</p>
                          </div>
                          <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--line)]">
                            <button
                              type="button"
                              onClick={() => {
                                setActionError('');
                                setPendingAction({
                                  booking: r,
                                  action: r.adminHold ? 'CLEAR_DISPUTE_HOLD' : 'FLAG_DISPUTE_HOLD',
                                  label: r.adminHold ? 'Clear dispute hold' : 'Flag dispute hold',
                                  idempotencyKey: `bkg_hold_${r.id}_${Date.now()}`,
                                });
                              }}
                              className="min-h-[32px] rounded-md border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
                            >
                              {r.adminHold ? 'Clear Dispute Hold' : 'Flag Dispute Hold'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActionError('');
                                setPendingAction({
                                  booking: r,
                                  action: 'CANCEL_WITH_REASON',
                                  label: 'Cancel booking',
                                  danger: true,
                                  idempotencyKey: `bkg_cnl_${r.id}_${Date.now()}`,
                                });
                              }}
                              className="min-h-[32px] rounded-md border border-[var(--danger)]/50 px-3 text-xs font-medium text-[var(--danger-ink)] cursor-pointer"
                            >
                              Cancel (Pre-Execution Only)
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="border-t border-[var(--line)] px-4 py-2 text-[11px] text-[var(--muted)] font-mono-data">
            Showing {items.length} of {totalCount} bookings{truncated ? ' (capped at latest 250 records)' : ''}
          </p>
        </div>
      )}

      <ConfirmReasonDialog
        open={Boolean(pendingAction)}
        title={pendingAction ? `${pendingAction.label} — ${pendingAction.booking.repairId}` : ''}
        description="Server validates booking state-machine safety before applying any change. Active or completed jobs cannot be force-cancelled."
        confirmLabel={pendingAction?.label || 'Confirm'}
        danger={pendingAction?.danger}
        minReasonLength={8}
        busy={busy}
        error={actionError}
        onCancel={() => setPendingAction(null)}
        onConfirm={(reason) => void handleConfirm(reason)}
      />
    </section>
  );
};
