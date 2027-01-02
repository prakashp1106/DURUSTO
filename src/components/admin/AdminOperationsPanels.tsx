import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { authorizedFetch } from '../../lib/apiClient';
import {
  AdminDataNotice,
  ConfirmReasonDialog,
  statusTextColor,
  type AdminRemoteState,
} from './AdminStateBanner';

/* ---- G. Service & Category Taxonomy ---- */
interface TaxonomyPayload {
  overrideState: AdminRemoteState;
  overrideNote: string;
  canEditOverrides: boolean;
  summary: { phases: number; categories: number; subcategories: number; pilotActiveCategories: number };
  localization: {
    totalRegisteredLocales: number;
    completeLocales: number;
    inProgressLocales: number;
    unavailableLocales: number;
    rtlLocales: number;
    englishAuthoritativeLegalDocs: boolean;
  };
  categories: Array<{
    id: string;
    phase: 1 | 2 | 3 | 4;
    nameEn: string;
    shortDesc: string;
    subcategoryCount: number;
    subcategories: string[];
    requiresLicense: boolean;
    requiresPoliceCheck: boolean;
    pilotActive: boolean;
    version: number;
  }>;
}

export const AdminTaxonomySection: React.FC = () => {
  const [data, setData] = useState<TaxonomyPayload | null>(null);
  const [state, setState] = useState<AdminRemoteState>('LOADING');
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | '1' | '2' | '3' | '4'>('ALL');
  const [editing, setEditing] = useState<{ id: string; nameEn: string; nextPilot: boolean; idempotencyKey: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setState('LOADING');
    try {
      const res = await authorizedFetch('/api/admin/taxonomy', { cache: 'no-store' });
      if (!res.ok) {
        setState(res.status === 401 || res.status === 403 ? 'PERMISSION_DENIED' : 'ERROR');
        return;
      }
      const body = (await res.json()) as TaxonomyPayload;
      setData(body);
      setState('OK');
    } catch {
      setState('ERROR');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTogglePilot = async (reason: string) => {
    if (!editing) return;
    setBusy(true);
    setErr('');
    try {
      const res = await authorizedFetch(`/api/admin/taxonomy/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': editing.idempotencyKey,
        },
        body: JSON.stringify({ pilotActive: editing.nextPilot, reason, confirm: true }),
      });
      const body = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setErr(body.message || body.error || `Failed (HTTP ${res.status})`);
        return;
      }
      setMsg(`${editing.nameEn} availability updated and versioned.`);
      setEditing(null);
      await load();
    } catch {
      setErr('Network error updating category.');
    } finally {
      setBusy(false);
    }
  };

  const rows = (data?.categories || []).filter((c) => phaseFilter === 'ALL' || String(c.phase) === phaseFilter);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Service taxonomy &amp; localization</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Categories cannot be deleted when referenced by existing bookings. Overrides are validated and versioned on the server.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1">
          {(['ALL', '1', '2', '3', '4'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPhaseFilter(p)}
              className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                phaseFilter === p ? 'bg-[var(--brand)] text-[var(--brand-ink)]' : 'text-[var(--muted)]'
              }`}
            >
              {p === 'ALL' ? 'All Phases' : `Phase ${p}`}
            </button>
          ))}
        </div>
      </div>

      {state !== 'OK' && <AdminDataNotice state={state} onRetry={() => void load()} />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 border-y border-[var(--line)] py-4 sm:grid-cols-4 text-xs">
            <div><p className="text-[var(--muted)]">Phases / Categories</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.phases} / {data.summary.categories}</p></div>
            <div><p className="text-[var(--muted)]">Subcategories</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.subcategories}</p></div>
            <div><p className="text-[var(--muted)]">Pilot active</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.pilotActiveCategories}</p></div>
            <div><p className="text-[var(--muted)]">Locales (Complete / RTL)</p><p className="font-mono-data mt-1 text-lg font-bold">{data.localization.totalRegisteredLocales} ({data.localization.completeLocales} / {data.localization.rtlLocales})</p></div>
          </div>

          {data.overrideState === 'DATABASE_UNAVAILABLE' && (
            <AdminDataNotice
              state="DATABASE_UNAVAILABLE"
              title="Taxonomy editing locked (read-only baseline)"
              message={data.overrideNote}
            />
          )}

          {msg && <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2 text-xs">{msg}</p>}

          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Phase</th>
                  <th className="px-4 py-3 text-right">Subtypes</th>
                  <th className="px-4 py-3">Checks</th>
                  <th className="px-4 py-3">Availability</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[var(--ink)]">{c.nameEn}</p>
                      <p className="text-[11px] text-[var(--muted)]">{c.shortDesc} · v{c.version}</p>
                    </td>
                    <td className="font-mono-data px-4 py-3 text-[var(--muted)]">P{c.phase}</td>
                    <td className="font-mono-data px-4 py-3 text-right">{c.subcategoryCount}</td>
                    <td className="px-4 py-3 text-[var(--muted)]">
                      {c.requiresLicense ? 'License' : 'Standard'} · {c.requiresPoliceCheck ? 'Police check' : 'No police check'}
                    </td>
                    <td className={`px-4 py-3 font-semibold ${c.pilotActive ? 'text-[var(--success-ink)]' : 'text-[var(--muted)]'}`}>
                      {c.pilotActive ? 'Pilot active' : 'Planned'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={!data.canEditOverrides}
                        title={!data.canEditOverrides ? 'Requires server Firestore IAM to persist overrides' : undefined}
                        onClick={() => {
                          setErr('');
                          setEditing({
                            id: c.id,
                            nameEn: c.nameEn,
                            nextPilot: !c.pilotActive,
                            idempotencyKey: `tax_${c.id}_${Date.now()}`,
                          });
                        }}
                        className="min-h-[30px] rounded-md border border-[var(--line)] px-2.5 text-[11px] font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {c.pilotActive ? 'Pause' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <ConfirmReasonDialog
        open={Boolean(editing)}
        title={editing ? `${editing.nextPilot ? 'Activate' : 'Pause'} ${editing.nameEn}` : ''}
        description="Creates a versioned override record without deleting or mutating historical bookings."
        confirmLabel="Save override"
        busy={busy}
        error={err}
        onCancel={() => setEditing(null)}
        onConfirm={(reason) => void handleTogglePilot(reason)}
      />
    </section>
  );
};

/* ---- H. Platform Operations ---- */
interface OperationsPayload {
  timestamp: string;
  apiHealth: { status: string; nodeVersion: string; uptimeSeconds: number; environment: string; memoryRssMb: number; memoryHeapUsedMb: number };
  deployment: { platform: string; serviceName: string; gitCommit: string; region: string };
  firebase: { projectId: string; adminSdkInitialized: boolean; idTokenVerification: string; databaseId: string; serverFirestoreAccess: string };
  rateLimiting: { rateLimitingMode: string; redisConfigured: boolean; redisStatus: string };
  integrations: { geminiAi: string; cloudinaryMedia: string; mapplsGeolocation: string; verificationCodeSecret: string };
  backgroundJobs: { retentionScheduler: string; scheduledBackupDrill: string };
  runtimeEvents: { startedAt: string; bufferedEvents: number; totalInfo: number; totalWarn: number; totalError: number };
  recentErrorsAndWarnings: Array<{ tsUtc: string; level: string; code: string; path?: string; statusCode?: number; requestId?: string }>;
}

export const AdminOperationsSection: React.FC = () => {
  const [data, setData] = useState<OperationsPayload | null>(null);
  const [state, setState] = useState<AdminRemoteState>('LOADING');

  const load = useCallback(async () => {
    setState('LOADING');
    try {
      const res = await authorizedFetch('/api/admin/operations', { cache: 'no-store' });
      if (!res.ok) {
        setState(res.status === 401 || res.status === 403 ? 'PERMISSION_DENIED' : 'ERROR');
        return;
      }
      setData((await res.json()) as OperationsPayload);
      setState('OK');
    } catch {
      setState('ERROR');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Platform operations</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Live Node.js runtime diagnostics, deployment metadata, integration status, and warning/error buffer.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
        </button>
      </div>

      {state !== 'OK' && <AdminDataNotice state={state} onRetry={() => void load()} />}

      {data && (
        <div className="space-y-6">
          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-3">Component</th>
                  <th className="px-4 py-3">Observed status</th>
                  <th className="px-4 py-3">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                <tr><td className="px-4 py-2.5 font-medium">API runtime</td><td className={`px-4 py-2.5 font-mono-data font-semibold ${statusTextColor(data.apiHealth.status)}`}>{data.apiHealth.status}</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{data.apiHealth.nodeVersion} · {data.apiHealth.environment} · uptime {data.apiHealth.uptimeSeconds}s · RSS {data.apiHealth.memoryRssMb} MB / Heap {data.apiHealth.memoryHeapUsedMb} MB</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Deployment</td><td className="px-4 py-2.5 text-[var(--ink)]">{data.deployment.platform}</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{data.deployment.serviceName} · commit {data.deployment.gitCommit} · region {data.deployment.region}</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Firebase Auth ID tokens</td><td className="font-mono-data px-4 py-2.5 text-[var(--ink)]">{data.firebase.idTokenVerification}</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">Project: {data.firebase.projectId}</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Server Firestore access</td><td className={`font-mono-data px-4 py-2.5 font-semibold ${statusTextColor(data.firebase.serverFirestoreAccess)}`}>{data.firebase.serverFirestoreAccess}</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">DB: {data.firebase.databaseId}</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Rate limiter</td><td className="font-mono-data px-4 py-2.5 text-[var(--ink)]">{data.rateLimiting.rateLimitingMode}</td><td className="px-4 py-2.5 text-[var(--muted)]">Redis: {data.rateLimiting.redisStatus}</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Gemini AI</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{data.integrations.geminiAi}</td><td className="px-4 py-2.5 text-[var(--muted)]">Optional problem classifier</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Cloudinary media</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{data.integrations.cloudinaryMedia}</td><td className="px-4 py-2.5 text-[var(--muted)]">Private evidence signed delivery</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Mappls geolocation</td><td className="font-mono-data px-4 py-2.5 text-[var(--muted)]">{data.integrations.mapplsGeolocation}</td><td className="px-4 py-2.5 text-[var(--muted)]">Optional Indian map provider</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Verification code secret</td><td className="font-mono-data px-4 py-2.5 text-[var(--ink)]">{data.integrations.verificationCodeSecret}</td><td className="px-4 py-2.5 text-[var(--muted)]">In-app 6-digit Start/Completion codes</td></tr>
                <tr><td className="px-4 py-2.5 font-medium">Background jobs / backup</td><td className="font-mono-data px-4 py-2.5 text-[var(--amber-ink)]">{data.backgroundJobs.retentionScheduler}</td><td className="px-4 py-2.5 text-[var(--muted)]">Restore drill: {data.backgroundJobs.scheduledBackupDrill}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Recent warnings &amp; errors ({data.recentErrorsAndWarnings.length})</h2>
            {data.recentErrorsAndWarnings.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">Zero warnings or errors captured in the current process buffer.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                    <tr><th className="px-4 py-2.5">Level</th><th className="px-4 py-2.5">Code</th><th className="px-4 py-2.5">Route</th><th className="px-4 py-2.5 text-right">Time</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {data.recentErrorsAndWarnings.map((ev, i) => (
                      <tr key={`${ev.tsUtc}_${i}`}>
                        <td className={`px-4 py-2 font-semibold ${statusTextColor(ev.level)}`}>{ev.level}</td>
                        <td className="font-mono-data px-4 py-2">{ev.code}</td>
                        <td className="font-mono-data px-4 py-2 text-[var(--muted)]">{ev.path || 'runtime'} {ev.statusCode ? `(${ev.statusCode})` : ''}</td>
                        <td className="font-mono-data px-4 py-2 text-right text-[var(--muted)]">{new Date(ev.tsUtc).toLocaleTimeString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

/* ---- I. Analytics & Reports ---- */
interface AnalyticsPayload {
  ok: boolean;
  dataState: AdminRemoteState;
  complaintsState?: AdminRemoteState;
  complaintsMessage?: string;
  complaintsTruncated?: boolean;
  range: string;
  privacyNotice?: string;
  message?: string;
  summary?: {
    totalBookings: number;
    cancellationRatePct: number | null;
    avgVerificationTurnaroundHours: number | null;
    avgComplaintResolutionHours: number | null;
    totalComplaints: number | null;
  };
  bookingTrends?: Array<{ date: string; total: number; completed: number; cancelled: number }>;
  categoryDemand?: Array<{ categoryId: string; label: string; count: number }>;
  coarseGeographicDemand?: Array<{ region: string; bookings: number }>;
}

export const AdminAnalyticsSection: React.FC = () => {
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [state, setState] = useState<AdminRemoteState>('LOADING');
  const [exportMsg, setExportMsg] = useState('');

  const load = useCallback(async () => {
    setState('LOADING');
    try {
      const res = await authorizedFetch(`/api/admin/analytics?range=${range}`, { cache: 'no-store' });
      const body = (await res.json()) as AnalyticsPayload;
      setData(body);
      if (res.status === 401 || res.status === 403) setState('PERMISSION_DENIED');
      else if (res.status === 503) setState('DATABASE_UNAVAILABLE');
      else if (!res.ok) setState('ERROR');
      else setState(body.dataState === 'EMPTY' ? 'EMPTY' : 'OK');
    } catch {
      setState('ERROR');
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExportCsv = async () => {
    setExportMsg('');
    try {
      const res = await authorizedFetch(`/api/admin/analytics/export?range=${range}`, { cache: 'no-store' });
      if (!res.ok) {
        setExportMsg(`Export unavailable (HTTP ${res.status}).`);
        return;
      }
      const csv = await res.text();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `durusto-analytics-${range}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg('Privacy-safe CSV exported.');
    } catch {
      setExportMsg('Network error exporting CSV.');
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Analytics &amp; reports</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Aggregated trends and coarse geographic demand (PIN-3 prefix only). Exports neutralize CSV formulas and omit all street addresses.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-1">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                  range === r ? 'bg-[var(--brand)] text-[var(--brand-ink)]' : 'text-[var(--muted)]'
                }`}
              >
                {r === 'all' ? 'All' : r.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={state !== 'OK'}
            onClick={() => void handleExportCsv()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export CSV
          </button>
        </div>
      </div>

      {exportMsg && <p role="status" className="text-xs text-[var(--muted)]">{exportMsg}</p>}
      {state !== 'OK' && <AdminDataNotice state={state} message={data?.message} onRetry={() => void load()} />}

      {state === 'OK' && data?.summary && (
        <div className="space-y-6">
          {data.complaintsState === 'DATABASE_UNAVAILABLE' && (
            <AdminDataNotice
              state="DATABASE_UNAVAILABLE"
              title="Complaint analytics unavailable"
              message={data.complaintsMessage || 'Complaint metrics could not be loaded and are not reported as zero.'}
              onRetry={() => void load()}
            />
          )}
          <div className="grid grid-cols-2 gap-4 border-y border-[var(--line)] py-4 sm:grid-cols-4 text-xs">
            <div><p className="text-[var(--muted)]">Bookings in range</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.totalBookings}</p></div>
            <div><p className="text-[var(--muted)]">Cancellation rate</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.cancellationRatePct !== null ? `${data.summary.cancellationRatePct}%` : '—'}</p></div>
            <div><p className="text-[var(--muted)]">Avg pro verification</p><p className="font-mono-data mt-1 text-lg font-bold">{data.summary.avgVerificationTurnaroundHours !== null ? `${data.summary.avgVerificationTurnaroundHours}h` : '—'}</p></div>
            <div>
              <p className="text-[var(--muted)]">Avg complaint resolution</p>
              <p className="font-mono-data mt-1 text-lg font-bold">
                {data.summary.totalComplaints === null
                  ? 'Unavailable'
                  : data.summary.avgComplaintResolutionHours !== null
                    ? `${data.summary.avgComplaintResolutionHours}h`
                    : '—'}
              </p>
            </div>
          </div>
          {data.complaintsTruncated && (
            <p className="text-xs text-[var(--amber-ink)]">
              Complaint resolution stats are computed from the latest 100 complaints returned by the server.
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-2">
              <h2 className="font-display text-sm font-bold text-[var(--ink)]">Service category demand</h2>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 space-y-2.5 text-xs">
                {(data.categoryDemand || []).length === 0 ? (
                  <p className="text-[var(--muted)]">No category demand data in range.</p>
                ) : (
                  (data.categoryDemand || []).map((c) => {
                    const max = Math.max(1, ...(data.categoryDemand || []).map((x) => x.count));
                    return (
                      <div key={c.categoryId} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="font-medium text-[var(--ink)]">{c.label}</span>
                          <span className="font-mono-data text-[var(--muted)]">{c.count}</span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                          <div className="h-full bg-[var(--brand)]" style={{ width: `${Math.round((c.count / max) * 100)}%` }} />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-sm font-bold text-[var(--ink)]">Coarse geographic demand (PIN-3)</h2>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                    <tr><th className="px-4 py-2.5">Region</th><th className="px-4 py-2.5 text-right">Bookings</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {(data.coarseGeographicDemand || []).map((g) => (
                      <tr key={g.region}><td className="px-4 py-2 font-medium">{g.region}</td><td className="font-mono-data px-4 py-2 text-right">{g.bookings}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

/* ---- J. Configuration & Governance ---- */
interface ConfigPayload {
  environment: string;
  secretValuesExposed: boolean;
  editableSettings: Array<{ key: string; label: string; status: string; location: string }>;
  readOnlyEnvConfig: Array<{ key: string; value: string; description: string }>;
  externalDashboardConfig: Array<{ target: string; items: string }>;
  unavailableStarterTierFeatures: Array<{ feature: string; reason: string }>;
}

export const AdminConfigSection: React.FC = () => {
  const [data, setData] = useState<ConfigPayload | null>(null);
  const [state, setState] = useState<AdminRemoteState>('LOADING');

  useEffect(() => {
    let active = true;
    authorizedFetch('/api/admin/config', { cache: 'no-store' })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setState(res.status === 401 || res.status === 403 ? 'PERMISSION_DENIED' : 'ERROR');
          return;
        }
        setData((await res.json()) as ConfigPayload);
        setState('OK');
      })
      .catch(() => {
        if (active) setState('ERROR');
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Configuration &amp; governance</h1>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Environment variables are strictly read-only here and managed exclusively in Render. Secret values are never transmitted or rendered.
        </p>
      </div>

      {state !== 'OK' && <AdminDataNotice state={state} />}

      {data && (
        <div className="space-y-6 text-xs">
          <div className="space-y-2">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Read-only environment configuration</h2>
            <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                  <tr><th className="px-4 py-2.5">Key</th><th className="px-4 py-2.5">Status / value</th><th className="px-4 py-2.5">Purpose</th></tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {data.readOnlyEnvConfig.map((item) => (
                    <tr key={item.key}>
                      <td className="font-mono-data px-4 py-2.5 font-medium text-[var(--ink)]">{item.key}</td>
                      <td className="font-mono-data px-4 py-2.5 text-[var(--brand)]">{item.value}</td>
                      <td className="px-4 py-2.5 text-[var(--muted)]">{item.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-2">
              <h2 className="font-display text-base font-bold text-[var(--ink)]">External dashboard controls</h2>
              <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                {data.externalDashboardConfig.map((ext) => (
                  <div key={ext.target} className="px-4 py-3">
                    <p className="font-semibold text-[var(--ink)]">{ext.target}</p>
                    <p className="mt-0.5 text-[var(--muted)]">{ext.items}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-base font-bold text-[var(--ink)]">Unavailable on Starter Tier</h2>
              <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--amber)]/40 bg-[var(--amber-soft)]">
                {data.unavailableStarterTierFeatures.map((u) => (
                  <div key={u.feature} className="px-4 py-3">
                    <p className="font-semibold text-[var(--amber-ink)]">{u.feature}</p>
                    <p className="mt-0.5 text-[var(--muted)]">{u.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
