import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardCheck,
  FileWarning,
  HelpCircle,
  History,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName } from '../data/categories';
import { getStatusLabel } from '../lib/bookingStateMachine';
import { authorizedFetch } from '../lib/apiClient';
import { loadProVerificationPrivateFs, type PrivateVerificationSummary } from '../lib/firestoreService';
import type { ComplaintRecord, ComplaintSeverity, ComplaintStatus } from '../types';
import { AdminCompliancePanel } from './AdminCompliancePanel';
import { COMPLAINT_CATEGORY_LIST, HelpSupportPanel } from './HelpSupportPanel';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { DurustoLogo } from './DurustoLogo';
import { ErrorState } from './ui';
import { useRouteTab } from '../lib/routing';

type AdminTab = 'verifications' | 'bookings' | 'complaints' | 'audit' | 'compliance' | 'support';
const ADMIN_TABS: readonly AdminTab[] = ['verifications', 'bookings', 'complaints', 'audit', 'compliance', 'support'];

const COMPLAINT_STATUS_OPTIONS: ComplaintStatus[] = [
  'SUBMITTED',
  'ACKNOWLEDGED',
  'UNDER_REVIEW',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_PROFESSIONAL',
  'ACTION_REQUIRED',
  'RESOLVED',
  'REJECTED',
  'APPEALED',
  'CLOSED',
  'OPEN',
  'PRO_RESPONDED',
];

export const AdminDashboard: React.FC = () => {
  const {
    lang,
    isDark,
    toggleDark,
    isSandboxMode,
    isAuthorizedAdmin,
    adminSessionMeta,
    dbError,
    clearDbError,
    professionals,
    requests,
    complaints,
    auditLogs,
    signOut,
    adminUpdateProVerification,
    adminUpdateComplaint,
  } = useDurusto();

  const [tab, setTab] = useRouteTab<AdminTab>('ADMIN', ADMIN_TABS, 'verifications');
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [privateDocsByPro, setPrivateDocsByPro] = useState<Record<string, PrivateVerificationSummary | null>>({});
  const [loadingDocsFor, setLoadingDocsFor] = useState<Record<string, boolean>>({});
  const [docsErrorByPro, setDocsErrorByPro] = useState<Record<string, string>>({});
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [liveAdminSession, setLiveAdminSession] = useState<{
    authMode: 'CLAIMS_AND_UID' | 'UID_ALLOWLIST_ONLY';
    hasCustomClaim: boolean;
    mfaVerified: boolean;
    mfaStatus: string;
    revocationCheckEnabled: boolean;
    directFirestoreAdminEnabled: boolean;
    privateCustomerAddressesExposed: boolean;
    authFresh: boolean;
    reauthMaxAgeSec: number;
  } | null>(null);
  const [codeReadiness, setCodeReadiness] = useState<{
    inAppCodeSecretConfigured: boolean;
    mode: string;
  } | null>(null);

  const effectiveAdminMeta = liveAdminSession ?? adminSessionMeta;
  const directFirestoreEnabled = effectiveAdminMeta ? effectiveAdminMeta.directFirestoreAdminEnabled : true;

  useEffect(() => {
    if (isSandboxMode || !isAuthorizedAdmin) return;
    let cancelled = false;
    authorizedFetch('/api/admin/session', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as NonNullable<typeof liveAdminSession>;
        if (!cancelled) setLiveAdminSession(body);
      })
      .catch(() => {});
    authorizedFetch('/api/verification-codes/status', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { inAppCodeSecretConfigured: boolean; mode: string };
        if (!cancelled) setCodeReadiness(body);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isSandboxMode, isAuthorizedAdmin]);

  const handleLoadPrivateDocs = async (proId: string) => {
    if (isSandboxMode || !directFirestoreEnabled) {
      setDocsErrorByPro((p) => ({
        ...p,
        [proId]: 'Direct Firestore private document reads require Firebase Auth custom claims (locked in billing-free UID-allowlist mode).',
      }));
      return;
    }
    setLoadingDocsFor((p) => ({ ...p, [proId]: true }));
    setDocsErrorByPro((p) => {
      const next = { ...p };
      delete next[proId];
      return next;
    });
    try {
      const summary = await loadProVerificationPrivateFs(proId);
      setPrivateDocsByPro((p) => ({ ...p, [proId]: summary }));
    } catch {
      setDocsErrorByPro((p) => ({
        ...p,
        [proId]: 'Could not load private verification documents. Confirm verified admin access and retry.',
      }));
    } finally {
      setLoadingDocsFor((p) => ({ ...p, [proId]: false }));
    }
  };

  // Complaint governance state
  const [serverComplaints, setServerComplaints] = useState<ComplaintRecord[] | null>(null);
  const [cmpStatusFilter, setCmpStatusFilter] = useState<string>('ALL');
  const [cmpCategoryFilter, setCmpCategoryFilter] = useState<string>('ALL');
  const [cmpSeverityFilter, setCmpSeverityFilter] = useState<string>('ALL');
  const [cmpDateFrom, setCmpDateFrom] = useState<string>('');
  const [cmpReasonDrafts, setCmpReasonDrafts] = useState<Record<string, string>>({});
  const [cmpInternalNotes, setCmpInternalNotes] = useState<Record<string, string>>({});
  const [cmpFeedback, setCmpFeedback] = useState<string>('');
  const [cmpBusyId, setCmpBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (isSandboxMode || !isAuthorizedAdmin || tab !== 'complaints') return;
    let cancelled = false;
    authorizedFetch('/api/complaints')
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { complaints?: ComplaintRecord[] };
        if (!cancelled && Array.isArray(body.complaints)) {
          setServerComplaints(body.complaints);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isSandboxMode, isAuthorizedAdmin, tab]);

  const effectiveComplaints = serverComplaints ?? complaints;

  const filteredComplaints = useMemo(() => {
    return effectiveComplaints.filter((c) => {
      if (cmpStatusFilter !== 'ALL' && c.status !== cmpStatusFilter) return false;
      if (cmpCategoryFilter !== 'ALL' && (c.category || 'Other') !== cmpCategoryFilter) return false;
      if (cmpSeverityFilter !== 'ALL' && (c.severity || 'MEDIUM') !== cmpSeverityFilter) return false;
      if (cmpDateFrom) {
        const created = new Date(c.createdAt).getTime();
        const minTime = new Date(`${cmpDateFrom}T00:00:00.000Z`).getTime();
        if (Number.isFinite(minTime) && created < minTime) return false;
      }
      return true;
    });
  }, [effectiveComplaints, cmpStatusFilter, cmpCategoryFilter, cmpSeverityFilter, cmpDateFrom]);

  const handleComplaintTransition = async (
    complaint: ComplaintRecord,
    nextStatus: ComplaintStatus,
    defaultReason: string
  ) => {
    const reasonText = (cmpReasonDrafts[complaint.id] || '').trim() || defaultReason;
    if ((nextStatus === 'RESOLVED' || nextStatus === 'REJECTED') && reasonText.length < 5) {
      setCmpFeedback('Please enter a clear resolution or rejection reason (at least 5 characters).');
      return;
    }
    setCmpBusyId(complaint.id);
    setCmpFeedback('');
    try {
      if (isSandboxMode) {
        adminUpdateComplaint(complaint.id, nextStatus, reasonText);
        setCmpFeedback(`${complaint.id} updated to ${nextStatus.replace(/_/g, ' ')} (Sandbox).`);
        return;
      }
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(complaint.id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nextStatus,
          reason: reasonText,
        }),
      });
      const body = (await res.json()) as { complaint?: ComplaintRecord; error?: string; message?: string };
      if (!res.ok || !body.complaint) {
        setCmpFeedback(body.message || body.error || 'Could not transition complaint status.');
        return;
      }
      setServerComplaints((prev) =>
        prev ? prev.map((item) => (item.id === complaint.id ? body.complaint! : item)) : [body.complaint!]
      );
      setCmpReasonDrafts((prev) => ({ ...prev, [complaint.id]: '' }));
      setCmpFeedback(`${complaint.id} transitioned to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch {
      setCmpFeedback('Network error updating complaint status.');
    } finally {
      setCmpBusyId(null);
    }
  };

  const handleAddInternalNote = async (complaintId: string) => {
    const note = (cmpInternalNotes[complaintId] || '').trim();
    if (!note) return;
    setCmpBusyId(complaintId);
    setCmpFeedback('');
    try {
      if (isSandboxMode) {
        adminUpdateComplaint(complaintId, effectiveComplaints.find((c) => c.id === complaintId)?.status || 'UNDER_REVIEW', `[Internal] ${note}`);
        setCmpInternalNotes((prev) => ({ ...prev, [complaintId]: '' }));
        setCmpFeedback(`Internal admin note recorded for ${complaintId} (Demo).`);
        return;
      }
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(complaintId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: note, internalOnly: true }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setCmpFeedback(body.error || 'Could not save internal admin note.');
        return;
      }
      setCmpInternalNotes((prev) => ({ ...prev, [complaintId]: '' }));
      setCmpFeedback(`Internal admin-only note saved on ${complaintId} (hidden from customers & professionals).`);
    } catch {
      setCmpFeedback('Network error saving internal note.');
    } finally {
      setCmpBusyId(null);
    }
  };

  if (isSandboxMode || !isAuthorizedAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">Admin access denied</h1>
          <p className="text-sm leading-relaxed text-[var(--muted)]">
            This portal is restricted to verified developer administrator accounts. Demo and standard user sessions are denied by default.
          </p>
          <button type="button" onClick={signOut} className="min-h-[40px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-6 sm:px-6 sm:py-3.5">
          <button
            type="button"
            onClick={() => setTab('verifications')}
            className="flex min-w-0 items-center gap-2 rounded-lg cursor-pointer"
            aria-label="Go to Admin verifications"
          >
            <DurustoLogo variant="horizontal" size="sm" showSublabel={`Admin${isSandboxMode ? ' · Demo' : ''}`} />
          </button>

          <nav aria-label="Admin portal navigation" className="hidden md:flex items-center gap-5 text-sm font-medium">
            {([
              { id: 'verifications', label: 'Verifications' },
              { id: 'bookings', label: 'Bookings' },
              { id: 'complaints', label: 'Complaints' },
              { id: 'audit', label: 'Audit Logs' },
              { id: 'compliance', label: 'Compliance' },
              { id: 'support', label: 'Help & Support' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={tab === item.id ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`whitespace-nowrap cursor-pointer ${
                  tab === item.id ? 'text-[var(--brand)] font-semibold' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={toggleDark} className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] cursor-pointer" aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>
            <button type="button" onClick={signOut} className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-xs font-medium whitespace-nowrap cursor-pointer">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out
            </button>
            <GlobalMenuTrigger />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        {dbError && (
          <ErrorState compact message={dbError} onDismiss={clearDbError} />
        )}

        {effectiveAdminMeta && (
          <div
            role="status"
            data-testid="admin-auth-mode-banner"
            className={`rounded-2xl border p-4 text-xs space-y-2 ${
              effectiveAdminMeta.authMode === 'UID_ALLOWLIST_ONLY'
                ? 'border-[var(--amber)]/50 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold flex items-center gap-1.5">
                {effectiveAdminMeta.authMode === 'UID_ALLOWLIST_ONLY' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                )}
                <span>
                  {effectiveAdminMeta.authMode === 'UID_ALLOWLIST_ONLY'
                    ? 'Billing-Free UID Allowlist Mode (Starter Tier — Limited Privileges)'
                    : 'Full Developer Admin Mode (UID Allowlist + Custom Claims)'}
                </span>
              </p>
              <span className="font-mono-data text-[11px] opacity-85">
                Auth freshness: {effectiveAdminMeta.authFresh ? 'Fresh' : 'Re-auth required for sensitive actions'} ({Math.round(effectiveAdminMeta.reauthMaxAgeSec / 60)}m window)
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 text-[11px] leading-relaxed">
              <p>
                <strong>Custom claims:</strong> {effectiveAdminMeta.hasCustomClaim ? 'Active' : 'Not issued (Starter Tier)'}
              </p>
              <p>
                <strong>MFA:</strong>{' '}
                {effectiveAdminMeta.mfaVerified
                  ? 'Verified on token'
                  : effectiveAdminMeta.mfaStatus === 'UNAVAILABLE_STARTER_TIER'
                    ? 'Unavailable / not active on Starter Tier'
                    : 'Not verified on this sign-in'}
              </p>
              <p>
                <strong>Revocation lookup:</strong>{' '}
                {effectiveAdminMeta.revocationCheckEnabled ? 'Enabled' : 'Disabled (1h token expiry + re-auth)'}
              </p>
              <p>
                <strong>Direct Firestore admin reads:</strong>{' '}
                {effectiveAdminMeta.directFirestoreAdminEnabled ? 'Enabled (claim-verified)' : 'Locked by firestore.rules'}
              </p>
              <p>
                <strong>Customer private addresses:</strong> Never exposed
              </p>
              {codeReadiness && (
                <p>
                  <strong>Verification codes:</strong>{' '}
                  {codeReadiness.inAppCodeSecretConfigured ? 'Secret configured' : 'Ephemeral/unconfigured'}
                </p>
              )}
            </div>
          </div>
        )}
        <div className="flex gap-2 md:hidden overflow-x-auto pb-1">
          {([
            { id: 'verifications', label: 'Verifications', icon: ClipboardCheck },
            { id: 'bookings', label: 'Bookings', icon: ShieldCheck },
            { id: 'complaints', label: 'Complaints', icon: FileWarning },
            { id: 'audit', label: 'Audit', icon: History },
            { id: 'compliance', label: 'Compliance', icon: ShieldCheck },
            { id: 'support', label: 'Support', icon: HelpCircle },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                tab === t.id ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]' : 'border-[var(--line)] bg-[var(--surface)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <p className="text-xs text-[var(--muted)]">Pending reviews</p>
            <p className="font-mono-data mt-1 text-2xl font-bold text-[var(--ink)]">
              {professionals.filter((p) => !p.isEligible).length}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <p className="text-xs text-[var(--muted)]">Eligible pros</p>
            <p className="font-mono-data mt-1 text-2xl font-bold text-[var(--ink)]">
              {professionals.filter((p) => p.isEligible).length}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <p className="text-xs text-[var(--muted)]">Open complaints</p>
            <p className="font-mono-data mt-1 text-2xl font-bold text-[var(--ink)]">
              {effectiveComplaints.filter((c) => c.status !== 'CLOSED' && c.status !== 'RESOLVED' && c.status !== 'REJECTED').length}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <p className="text-xs text-[var(--muted)]">Audit events</p>
            <p className="font-mono-data mt-1 text-2xl font-bold text-[var(--ink)]">{auditLogs.length}</p>
          </div>
        </div>

        {/* VERIFICATIONS QUEUE */}
        {tab === 'verifications' && (
          <section className="space-y-4">
            <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Professional verification &amp; eligibility</h1>
            <div className="space-y-3">
              {professionals.map((pro) => (
                <article key={pro.uid} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-bold text-[var(--ink)]">
                        {pro.displayName} {pro.isDemo ? '(Sample)' : ''}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        {getCategoryName(pro.primaryCategory, lang)} · {pro.locality} · {pro.yearsExperience} yrs exp
                      </p>
                      <p className="mt-1 text-xs font-medium text-[var(--brand)]">
                        {pro.verificationStatus} · {pro.isEligible ? 'Eligible for matching' : 'Blocked from receiving requests'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-data text-xs text-[var(--muted)]">
                        {(privateDocsByPro[pro.uid]?.documents ?? pro.documents)?.length || 0} doc(s)
                      </span>
                      {!isSandboxMode && (
                        <button
                          type="button"
                          disabled={Boolean(loadingDocsFor[pro.uid]) || !directFirestoreEnabled}
                          title={!directFirestoreEnabled ? 'Requires Firebase Auth custom claims (locked in Starter Tier mode)' : undefined}
                          onClick={() => handleLoadPrivateDocs(pro.uid)}
                          className="min-h-[30px] rounded-lg border border-[var(--line)] px-2.5 text-[11px] font-medium text-[var(--ink)] hover:border-[var(--brand)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {!directFirestoreEnabled
                            ? 'Locked (claims required)'
                            : loadingDocsFor[pro.uid]
                              ? 'Loading...'
                              : pro.uid in privateDocsByPro
                                ? 'Refresh docs'
                                : 'Inspect private docs'}
                        </button>
                      )}
                    </div>
                  </div>

                  {privateDocsByPro[pro.uid] && (
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-[11px] text-[var(--muted)]">
                      Police check: <strong className="text-[var(--ink)]">{privateDocsByPro[pro.uid]!.policeCheckStatus}</strong>
                      {privateDocsByPro[pro.uid]!.licenseRef ? ` · License ref: ${privateDocsByPro[pro.uid]!.licenseRef}` : ''}
                      {privateDocsByPro[pro.uid]!.reviewNotes ? ` · Prior note: ${privateDocsByPro[pro.uid]!.reviewNotes}` : ''}
                    </div>
                  )}

                  {(privateDocsByPro[pro.uid]?.documents ?? pro.documents ?? []).length > 0 && (
                    <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] px-3 text-xs">
                      {(privateDocsByPro[pro.uid]?.documents ?? pro.documents ?? []).map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <span>
                            {d.label} ({d.fileName})
                            {d.referenceLast4 ? ` · ••••${d.referenceLast4}` : ''}
                          </span>
                          <span className="font-medium text-[var(--muted)]">{d.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {docsErrorByPro[pro.uid] && (
                    <p className="text-xs font-medium text-[var(--danger)]" role="alert">
                      {docsErrorByPro[pro.uid]}
                    </p>
                  )}
                  {!isSandboxMode && pro.uid in privateDocsByPro && privateDocsByPro[pro.uid] === null && !docsErrorByPro[pro.uid] && (
                    <p className="text-xs text-[var(--muted)]">No private verification dossier found yet for this professional.</p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <input
                      value={adminNotes[pro.uid] || ''}
                      onChange={(e) => setAdminNotes((p) => ({ ...p, [pro.uid]: e.target.value }))}
                      placeholder="Review note (recorded in audit trail)"
                      className="min-h-[38px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => adminUpdateProVerification(pro.uid, 'Fully Eligible', true, adminNotes[pro.uid])}
                      className="min-h-[38px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                    >
                      Approve Eligible
                    </button>
                    <button
                      type="button"
                      onClick={() => adminUpdateProVerification(pro.uid, 'Reverification Required', false, adminNotes[pro.uid])}
                      className="min-h-[38px] rounded-lg border border-[var(--amber)] px-3 text-xs font-medium text-[var(--amber-ink)] cursor-pointer"
                    >
                      Reverify
                    </button>
                    <button
                      type="button"
                      onClick={() => adminUpdateProVerification(pro.uid, 'Temporarily Suspended', false, adminNotes[pro.uid])}
                      className="min-h-[38px] rounded-lg border border-[var(--danger)] px-3 text-xs font-medium text-[var(--danger)] cursor-pointer"
                    >
                      Suspend
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* BOOKINGS */}
        {tab === 'bookings' && (
          <section className="space-y-3">
            <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Bookings oversight</h1>
            {requests.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No active bookings in this session yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                    <tr>
                      <th className="px-4 py-3">Repair ID</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Professional</th>
                      <th className="px-4 py-3">State</th>
                      <th className="px-4 py-3 text-right">Visit ₹</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {requests.map((r) => {
                      const isExpanded = expandedBookingId === r.id;
                      const linkedCmp = effectiveComplaints.find((c) => c.requestId === r.id);
                      return (
                        <React.Fragment key={r.id}>
                          <tr
                            onClick={() => setExpandedBookingId(isExpanded ? null : r.id)}
                            className="cursor-pointer hover:bg-[var(--surface-subtle)]"
                          >
                            <td className="font-mono-data px-4 py-3 font-medium text-[var(--brand)] underline-offset-2 hover:underline">
                              {r.repairId}
                            </td>
                            <td className="px-4 py-3">{r.userName}</td>
                            <td className="px-4 py-3">{r.assignedProName || 'Unassigned'}</td>
                            <td className="px-4 py-3">{getStatusLabel(r.status)}</td>
                            <td className="font-mono-data px-4 py-3 text-right">₹{r.visitCharge}</td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-[var(--surface-subtle)]">
                              <td colSpan={5} className="px-4 py-3 text-xs text-[var(--muted)]">
                                <div className="grid gap-2 sm:grid-cols-3">
                                  <p>
                                    <strong className="text-[var(--ink)]">Service:</strong>{' '}
                                    {getCategoryName(r.categoryId, lang)} · {r.subcategory}
                                  </p>
                                  <p>
                                    <strong className="text-[var(--ink)]">Agreement:</strong>{' '}
                                    {r.agreements[0]
                                      ? `v${r.agreements[0].version} (${r.agreements[0].userConfirmed && r.agreements[0].proConfirmed ? 'Confirmed' : 'Pending mutual confirmation'})`
                                      : 'None yet'}
                                  </p>
                                  <p>
                                    <strong className="text-[var(--ink)]">Evidence:</strong>{' '}
                                    {r.evidence.length} item(s) · Start code: {r.startCodeVerifiedAt ? 'Verified' : 'Pending'}
                                  </p>
                                  <p className="sm:col-span-2">
                                    <strong className="text-[var(--ink)]">Issue:</strong> {r.problemText}
                                  </p>
                                  <p>
                                    <strong className="text-[var(--ink)]">Dispute:</strong>{' '}
                                    {linkedCmp ? `${linkedCmp.id} (${linkedCmp.status})` : 'None'}
                                  </p>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* COMPLAINTS */}
        {tab === 'complaints' && (
          <section className="space-y-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Complaints &amp; fair dispute governance</h1>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Every complaint is reviewed neutrally with evidence from both parties. Active complaints automatically place a legal hold blocking customer media erasure.
              </p>
            </div>

            {/* Filters */}
            <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:grid-cols-4 text-xs">
              <label className="space-y-1">
                <span className="text-[var(--muted)]">Status</span>
                <select
                  value={cmpStatusFilter}
                  onChange={(e) => setCmpStatusFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5"
                >
                  <option value="ALL">All statuses</option>
                  {COMPLAINT_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--muted)]">Category</span>
                <select
                  value={cmpCategoryFilter}
                  onChange={(e) => setCmpCategoryFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5"
                >
                  <option value="ALL">All categories</option>
                  {COMPLAINT_CATEGORY_LIST.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--muted)]">Severity</span>
                <select
                  value={cmpSeverityFilter}
                  onChange={(e) => setCmpSeverityFilter(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5"
                >
                  <option value="ALL">All severities</option>
                  {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as ComplaintSeverity[]).map((sev) => (
                    <option key={sev} value={sev}>{sev}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--muted)]">Created from</span>
                <input
                  type="date"
                  value={cmpDateFrom}
                  onChange={(e) => setCmpDateFrom(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5"
                />
              </label>
            </div>

            {cmpFeedback && (
              <p className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ink)]" role="status">
                {cmpFeedback}
              </p>
            )}

            {filteredComplaints.length === 0 ? (
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)]">
                No complaints match the current filters.
              </div>
            ) : (
              filteredComplaints.map((c) => {
                const isBusy = cmpBusyId === c.id;
                const isPriority = c.priorityReview || c.severity === 'HIGH' || c.severity === 'CRITICAL';
                return (
                  <article key={c.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="font-mono-data font-semibold text-[var(--ink)]">{c.id} · {c.repairId}</span>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          {c.category || 'General'} · Raised by {c.raisedByName} · Against {c.againstProName} · {new Date(c.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {isPriority && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-2 py-0.5 font-semibold text-[var(--danger)]">
                            <AlertTriangle className="h-3 w-3" /> Priority Review ({c.severity || 'HIGH'})
                          </span>
                        )}
                        <span className="font-medium text-[var(--brand)]">{c.status.replace(/_/g, ' ')}</span>
                        {typeof c.evidenceCount === 'number' && (
                          <span className="font-mono-data text-[var(--muted)]">{c.evidenceCount} evidence</span>
                        )}
                      </div>
                    </div>

                    <div>
                      <p className="font-medium text-[var(--ink)]">{c.subject || c.reason}</p>
                      <p className="mt-1 text-xs text-[var(--muted)]">{c.details}</p>
                    </div>

                    {c.proResponse && (
                      <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
                        <strong>Professional response:</strong> {c.proResponse}
                      </p>
                    )}
                    {c.appealReason && (
                      <p className="rounded-lg border border-[var(--amber)]/40 bg-[var(--amber-soft)] p-2.5 text-xs text-[var(--amber-ink)]">
                        <strong>Appeal submitted:</strong> {c.appealReason}
                      </p>
                    )}
                    {c.resolutionNote && (
                      <p className="rounded-lg border border-[var(--success)]/30 bg-[var(--success)]/10 p-2.5 text-xs text-[var(--success)]">
                        <strong>Resolution:</strong> {c.resolutionNote}
                      </p>
                    )}
                    {c.rejectionReason && (
                      <p className="rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/10 p-2.5 text-xs text-[var(--danger)]">
                        <strong>Rejection reason:</strong> {c.rejectionReason}
                      </p>
                    )}
                    {c.adminNotes && (
                      <p className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2.5 text-xs text-[var(--muted)]">
                        <strong>Internal admin notes:</strong> {c.adminNotes}
                      </p>
                    )}

                    {/* Transition reason + action buttons */}
                    <div className="space-y-2 border-t border-[var(--line)] pt-3">
                      <input
                        value={cmpReasonDrafts[c.id] || ''}
                        onChange={(e) => setCmpReasonDrafts((p) => ({ ...p, [c.id]: e.target.value }))}
                        placeholder="Decision / status transition reason (required for Resolve or Reject)"
                        className="min-h-[38px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'ACKNOWLEDGED', 'Complaint acknowledged for queue triage')}
                          className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Acknowledge
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'UNDER_REVIEW', 'Opened for evidence-based review')}
                          className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Under Review
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'WAITING_FOR_CUSTOMER', 'Awaiting additional details from customer')}
                          className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Wait: Customer
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'WAITING_FOR_PROFESSIONAL', 'Awaiting factual response from professional')}
                          className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Wait: Professional
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'ACTION_REQUIRED', 'Follow-up corrective action required')}
                          className="min-h-[34px] rounded-lg border border-[var(--amber)] px-3 text-xs text-[var(--amber-ink)] cursor-pointer disabled:opacity-50"
                        >
                          Action Required
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'RESOLVED', '')}
                          className="min-h-[34px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer disabled:opacity-50"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'REJECTED', '')}
                          className="min-h-[34px] rounded-lg border border-[var(--danger)] px-3 text-xs text-[var(--danger)] cursor-pointer disabled:opacity-50"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleComplaintTransition(c, 'CLOSED', 'Case closed and legal hold released')}
                          className="min-h-[34px] rounded-lg bg-[var(--ink)] px-3 text-xs font-semibold text-[var(--surface)] cursor-pointer disabled:opacity-50"
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    {/* Internal admin note */}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <input
                        value={cmpInternalNotes[c.id] || ''}
                        onChange={(e) => setCmpInternalNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                        placeholder="Add internal admin-only note (never visible to participants)..."
                        className="min-h-[36px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAddInternalNote(c.id)}
                        className="min-h-[36px] rounded-lg border border-[var(--line)] px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        Save Internal Note
                      </button>
                    </div>

                    {/* Audit history timeline */}
                    {c.auditHistory && c.auditHistory.length > 0 && (
                      <details className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs">
                        <summary className="cursor-pointer font-semibold text-[var(--ink)]">
                          Case audit history ({c.auditHistory.length})
                        </summary>
                        <ul className="mt-2 space-y-1.5 text-[var(--muted)]">
                          {c.auditHistory.map((entry, idx) => (
                            <li key={`${c.id}_tl_${idx}`} className="flex flex-wrap justify-between gap-2">
                              <span>
                                <strong className="text-[var(--ink)]">{entry.action}</strong> — {entry.note} ({entry.actorRole})
                              </span>
                              <span className="font-mono-data text-[11px]">{new Date(entry.at).toLocaleString()}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </article>
                );
              })
            )}
          </section>
        )}

        {/* AUDIT LOGS */}
        {tab === 'audit' && (
          <section className="space-y-3">
            <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Append-only audit trail</h1>
            <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              {auditLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-xs">
                  <div>
                    <span className="font-mono-data font-semibold text-[var(--ink)]">{log.action}</span>
                    <span className="mx-2 text-[var(--muted)]">·</span>
                    <span className="text-[var(--muted)]">{log.summary}</span>
                  </div>
                  <span className="font-mono-data text-[11px] text-[var(--muted)]">{new Date(log.createdAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* COMPLIANCE & INDIA REGULATORY GOVERNANCE */}
        {tab === 'compliance' && <AdminCompliancePanel />}

        {/* HELP & SUPPORT */}
        {tab === 'support' && <HelpSupportPanel role="ADMIN" />}
      </main>
    </div>
  );
};
