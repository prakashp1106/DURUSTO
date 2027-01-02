import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { authorizedFetch } from '../../lib/apiClient';
import { AdminDataNotice, statusTextColor, type AdminRemoteState } from './AdminStateBanner';

interface RuntimeEventItem {
  tsUtc: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  code: string;
  method?: string;
  path?: string;
  statusCode?: number;
  requestId?: string;
}

interface OverviewPayload {
  ok: boolean;
  dataState: AdminRemoteState;
  complaintsState?: AdminRemoteState;
  complaintsMessage?: string;
  complaintsTruncated?: boolean;
  range: string;
  message?: string;
  metrics: {
    totalCustomers: number;
    totalProfessionals: number;
    pendingVerification: number;
    verifiedProfessionals: number;
    rejectedProfessionals: number;
    suspendedProfessionals: number;
    activeBookings: number;
    completedBookings: number;
    cancelledBookings: number;
    openComplaints: number | null;
    disputesRequiringAttention: number | null;
    avgCompletionHours: number | null;
    providerAcceptanceRate: number | null;
    customerSatisfactionScore: number | null;
    customerSatisfactionNote: string;
  } | null;
  recentSecurityEvents: RuntimeEventItem[];
  runtimeSummary: {
    startedAt: string;
    bufferedEvents: number;
    totalInfo: number;
    totalWarn: number;
    totalError: number;
  };
}

export const AdminOverviewSection: React.FC<{
  onNavigate: (tab: 'professionals' | 'customers' | 'bookings' | 'complaints' | 'audit' | 'operations') => void;
}> = ({ onNavigate }) => {
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [state, setState] = useState<AdminRemoteState>('LOADING');
  const [payload, setPayload] = useState<OverviewPayload | null>(null);

  const load = useCallback(async () => {
    setState('LOADING');
    try {
      const res = await authorizedFetch(`/api/admin/overview?range=${range}`, { cache: 'no-store' });
      const data = (await res.json()) as OverviewPayload;
      setPayload(data);
      if (res.status === 401 || res.status === 403) setState('PERMISSION_DENIED');
      else if (res.status === 503) setState('DATABASE_UNAVAILABLE');
      else if (!res.ok) setState('ERROR');
      else setState(data.dataState === 'EMPTY' ? 'EMPTY' : 'OK');
    } catch {
      setState('ERROR');
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  const m = payload?.metrics;

  const kpiGroups = m
    ? [
        { label: 'Registered customers', value: m.totalCustomers, action: () => onNavigate('customers') },
        { label: 'Service professionals', value: m.totalProfessionals, action: () => onNavigate('professionals') },
        { label: 'Pending verification', value: m.pendingVerification, action: () => onNavigate('professionals') },
        { label: 'Verified professionals', value: m.verifiedProfessionals, action: () => onNavigate('professionals') },
        { label: 'Rejected / suspended pros', value: m.rejectedProfessionals + m.suspendedProfessionals, action: () => onNavigate('professionals') },
        { label: 'Active bookings', value: m.activeBookings, action: () => onNavigate('bookings') },
        { label: 'Completed bookings', value: m.completedBookings, action: () => onNavigate('bookings') },
        { label: 'Cancelled bookings', value: m.cancelledBookings, action: () => onNavigate('bookings') },
        { label: 'Open complaints', value: m.openComplaints !== null ? m.openComplaints : 'Unavailable', action: () => onNavigate('complaints') },
        { label: 'Priority disputes', value: m.disputesRequiringAttention !== null ? m.disputesRequiringAttention : 'Unavailable', action: () => onNavigate('complaints') },
        { label: 'Avg completion time', value: m.avgCompletionHours !== null ? `${m.avgCompletionHours}h` : 'Not enough data', action: () => onNavigate('bookings') },
        { label: 'Provider acceptance rate', value: m.providerAcceptanceRate !== null ? `${m.providerAcceptanceRate}%` : 'No bookings', action: () => onNavigate('bookings') },
      ]
    : [];

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Executive overview</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Live server-verified metrics and recent runtime security events. Missing IAM permissions are surfaced explicitly rather than shown as zero.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1" role="group" aria-label="Date range filter">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  range === r
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                {r === 'all' ? 'All time' : r.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="Refresh overview"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {state !== 'OK' && state !== 'EMPTY' && (
        <AdminDataNotice state={state} message={payload?.message} onRetry={() => void load()} />
      )}

      {state === 'EMPTY' && (
        <AdminDataNotice
          state="EMPTY"
          title="Database connected — zero persisted records"
          message="No customers, professionals, bookings, or complaints were returned for this period."
        />
      )}

      {m && (
        <>
          <div className="grid grid-cols-1 gap-x-6 gap-y-0 border-t border-[var(--line)] sm:grid-cols-2 lg:grid-cols-4">
            {kpiGroups.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="group flex flex-col items-start justify-between border-b border-[var(--line)] py-4 text-left transition-colors hover:bg-[var(--surface-subtle)]/60 px-2 cursor-pointer"
              >
                <span className="flex w-full items-center justify-between text-xs text-[var(--muted)]">
                  <span>{item.label}</span>
                  <ArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                </span>
                <span className="font-mono-data mt-1.5 text-xl font-bold text-[var(--ink)]">
                  {item.value}
                </span>
              </button>
            ))}
          </div>
          {payload?.complaintsState === 'DATABASE_UNAVAILABLE' && (
            <AdminDataNotice
              state="DATABASE_UNAVAILABLE"
              title="Complaint metrics unavailable"
              message={payload.complaintsMessage || 'Complaints store could not be queried; values are marked Unavailable instead of zero.'}
              onRetry={() => void load()}
            />
          )}
          {payload?.complaintsTruncated && (
            <p className="text-xs text-[var(--amber-ink)]">
              Complaint metrics reflect the latest 100 records fetched from the complaint store.
            </p>
          )}
          <p className="text-xs text-[var(--muted)]">
            Customer satisfaction score: <span className="font-medium text-[var(--ink)]">Not yet available</span> — {m.customerSatisfactionNote}
          </p>
        </>
      )}

      {/* Real runtime security & operational events (works even without Firestore IAM) */}
      <div className="space-y-3 border-t border-[var(--line)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Recent runtime security &amp; operational events</h2>
            <p className="text-xs text-[var(--muted)]">
              {payload?.runtimeSummary
                ? `In-memory buffer since ${new Date(payload.runtimeSummary.startedAt).toLocaleString()} · ${payload.runtimeSummary.bufferedEvents} buffered · ${payload.runtimeSummary.totalWarn} warnings · ${payload.runtimeSummary.totalError} errors`
                : 'Loaded from the running API process buffer.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer whitespace-nowrap"
          >
            Open Audit Centre
          </button>
        </div>

        {payload && payload.recentSecurityEvents.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5">Event</th>
                  <th className="px-4 py-2.5">Level</th>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-4 py-2.5">Request ID</th>
                  <th className="px-4 py-2.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {payload.recentSecurityEvents.map((ev, idx) => (
                  <tr key={`${ev.tsUtc}_${idx}`} className="hover:bg-[var(--surface-subtle)]/50">
                    <td className="font-mono-data px-4 py-2.5 font-medium text-[var(--ink)]">{ev.code}</td>
                    <td className={`px-4 py-2.5 font-semibold ${statusTextColor(ev.level)}`}>{ev.level}</td>
                    <td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">
                      {ev.method ? `${ev.method} ` : ''}{ev.path || 'runtime'}{ev.statusCode ? ` (${ev.statusCode})` : ''}
                    </td>
                    <td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{ev.requestId ? ev.requestId.slice(0, 12) : '—'}</td>
                    <td className="font-mono-data px-4 py-2.5 text-right text-[var(--muted)]">{new Date(ev.tsUtc).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-4 text-xs text-[var(--muted)]">
            No runtime security events have been recorded in this process yet.
          </p>
        )}
      </div>
    </section>
  );
};
