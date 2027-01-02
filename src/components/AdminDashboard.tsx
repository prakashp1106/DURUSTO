import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Briefcase,
  ClipboardCheck,
  FileWarning,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Users,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName } from '../data/categories';
import { authorizedFetch } from '../lib/apiClient';
import { loadProVerificationPrivateFs, type PrivateVerificationSummary } from '../lib/firestoreService';
import type { ComplaintRecord, ComplaintSeverity, ComplaintStatus } from '../types';
import { AdminCompliancePanel } from './AdminCompliancePanel';
import { COMPLAINT_CATEGORY_LIST } from './HelpSupportPanel';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { DurustoLogo } from './DurustoLogo';
import { ErrorState } from './ui';
import { useRouteTab } from '../lib/routing';
import {
  AdminDataNotice,
  ConfirmReasonDialog,
  statusTextColor,
  type AdminRemoteState,
} from './admin/AdminStateBanner';
import { AdminOverviewSection } from './admin/AdminOverviewSection';
import { AdminBookingsSection, AdminCustomersSection } from './admin/AdminDirectories';
import {
  AdminAnalyticsSection,
  AdminConfigSection,
  AdminOperationsSection,
  AdminTaxonomySection,
} from './admin/AdminOperationsPanels';

type AdminTab =
  | 'overview'
  | 'professionals'
  | 'customers'
  | 'bookings'
  | 'complaints'
  | 'audit'
  | 'compliance'
  | 'taxonomy'
  | 'operations'
  | 'analytics'
  | 'config';

const ADMIN_TABS: readonly AdminTab[] = [
  'overview',
  'professionals',
  'customers',
  'bookings',
  'complaints',
  'audit',
  'compliance',
  'taxonomy',
  'operations',
  'analytics',
  'config',
];

const NAV_GROUPS: Array<{
  heading: string;
  items: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    heading: 'Overview',
    items: [{ id: 'overview', label: 'Executive overview', icon: LayoutDashboard }],
  },
  {
    heading: 'Operations',
    items: [
      { id: 'professionals', label: 'Professionals', icon: ClipboardCheck },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'bookings', label: 'Bookings', icon: Briefcase },
      { id: 'complaints', label: 'Complaints', icon: FileWarning },
    ],
  },
  {
    heading: 'Governance',
    items: [
      { id: 'audit', label: 'Audit & security', icon: History },
      { id: 'compliance', label: 'Compliance', icon: ShieldCheck },
      { id: 'taxonomy', label: 'Service taxonomy', icon: Layers },
    ],
  },
  {
    heading: 'Platform',
    items: [
      { id: 'operations', label: 'Platform ops', icon: Activity },
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'config', label: 'Configuration', icon: Settings2 },
    ],
  },
];

const TAB_LABELS: Record<AdminTab, string> = {
  overview: 'Executive Overview',
  professionals: 'Professionals & Verification',
  customers: 'Customer Management',
  bookings: 'Booking Operations',
  complaints: 'Complaints & Disputes',
  audit: 'Audit & Security Centre',
  compliance: 'Compliance & Privacy',
  taxonomy: 'Service Taxonomy & Locales',
  operations: 'Platform Operations',
  analytics: 'Analytics & Reports',
  config: 'Configuration & Governance',
};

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

type ProVerificationAction = 'APPROVE' | 'REJECT' | 'REQUEST_INFO' | 'SUSPEND' | 'REACTIVATE' | 'REVERIFY';

interface AdminProRow {
  uid: string;
  displayName: string;
  primaryCategory: string;
  secondaryCategories: string[];
  locality: string;
  state: string;
  yearsExperience: number;
  verificationStatus: string;
  isEligible: boolean;
  suspended: boolean;
  deactivated: boolean;
  documents: Array<{
    id: string;
    label: string;
    type?: string;
    fileName?: string;
    status: string;
    referenceLast4?: string;
    reviewerNote?: string;
  }>;
  documentsCount: number;
  policeCheckStatus?: string;
  rating?: number;
  completedJobs?: number;
  reviewNotes?: string;
  createdAt?: string;
}

interface AdminAuditRow {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  outcome: string;
  requestId?: string;
  createdAt: string;
  source: string;
}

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
    signOut,
  } = useDurusto();

  const [tab, setTab] = useRouteTab<AdminTab>('ADMIN', ADMIN_TABS, 'overview');
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [privateDocsByPro, setPrivateDocsByPro] = useState<Record<string, PrivateVerificationSummary | null>>({});
  const [loadingDocsFor, setLoadingDocsFor] = useState<Record<string, boolean>>({});
  const [docsErrorByPro, setDocsErrorByPro] = useState<Record<string, string>>({});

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

  // Fail closed: default to false until /api/admin/session confirms claim-verified direct Firestore access.
  const effectiveAdminMeta = liveAdminSession ?? adminSessionMeta;
  const directFirestoreEnabled = Boolean(effectiveAdminMeta?.directFirestoreAdminEnabled);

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

  /* ---- B. Professionals & Verification (server-authoritative) ---- */
  const [proSearch, setProSearch] = useState('');
  const [proStatusFilter, setProStatusFilter] = useState('ALL');
  const [proState, setProState] = useState<AdminRemoteState>('LOADING');
  const [proMessage, setProMessage] = useState('');
  const [proRows, setProRows] = useState<AdminProRow[]>([]);
  const [proTotal, setProTotal] = useState(0);
  const [proTruncated, setProTruncated] = useState(false);
  const [proFeedback, setProFeedback] = useState('');
  const [pendingProAction, setPendingProAction] = useState<{
    pro: AdminProRow;
    action: ProVerificationAction;
    label: string;
    danger?: boolean;
    idempotencyKey: string;
  } | null>(null);
  const [proBusy, setProBusy] = useState(false);
  const [proActionErr, setProActionErr] = useState('');

  const loadProfessionals = useCallback(async () => {
    setProState('LOADING');
    setProMessage('');
    try {
      const qs = new URLSearchParams({
        search: proSearch.trim(),
        status: proStatusFilter,
        pageSize: '50',
      });
      const res = await authorizedFetch(`/api/admin/professionals?${qs.toString()}`, { cache: 'no-store' });
      const body = (await res.json()) as {
        dataState?: AdminRemoteState;
        message?: string;
        items?: AdminProRow[];
        truncated?: boolean;
        pagination?: { total?: number };
      };
      if (res.status === 401 || res.status === 403) {
        setProState('PERMISSION_DENIED');
        setProMessage(body.message || '');
        return;
      }
      if (res.status === 503) {
        setProState('DATABASE_UNAVAILABLE');
        setProMessage(body.message || '');
        return;
      }
      if (!res.ok) {
        setProState('ERROR');
        setProMessage(body.message || '');
        return;
      }
      const items = Array.isArray(body.items) ? body.items : [];
      setProRows(items);
      setProTotal(body.pagination?.total ?? items.length);
      setProTruncated(Boolean(body.truncated));
      setProState(items.length === 0 ? 'EMPTY' : 'OK');
    } catch {
      setProState('ERROR');
      setProMessage('Network error loading professionals.');
    }
  }, [proSearch, proStatusFilter]);

  useEffect(() => {
    if (isSandboxMode || !isAuthorizedAdmin || tab !== 'professionals') return;
    void loadProfessionals();
  }, [isSandboxMode, isAuthorizedAdmin, tab, loadProfessionals]);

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

  const handleConfirmProAction = async (reason: string) => {
    if (!pendingProAction) return;
    setProBusy(true);
    setProActionErr('');
    try {
      const res = await authorizedFetch(
        `/api/admin/professionals/${encodeURIComponent(pendingProAction.pro.uid)}/verification`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': pendingProAction.idempotencyKey,
          },
          body: JSON.stringify({
            action: pendingProAction.action,
            reason,
            confirm: true,
          }),
        }
      );
      const body = (await res.json()) as { professional?: AdminProRow; message?: string; error?: string };
      if (!res.ok) {
        setProActionErr(body.message || body.error || `Request failed (HTTP ${res.status}).`);
        return;
      }
      setProFeedback(`${pendingProAction.pro.displayName}: ${pendingProAction.label} saved and audited.`);
      setPendingProAction(null);
      await loadProfessionals();
    } catch {
      setProActionErr('Network error updating professional verification status.');
    } finally {
      setProBusy(false);
    }
  };

  /* ---- E. Complaints & Disputes (server-authoritative, honest errors) ---- */
  const [cmpState, setCmpState] = useState<AdminRemoteState>('LOADING');
  const [cmpLoadMsg, setCmpLoadMsg] = useState('');
  const [serverComplaints, setServerComplaints] = useState<ComplaintRecord[]>([]);
  const [cmpTotal, setCmpTotal] = useState(0);
  const [cmpTruncated, setCmpTruncated] = useState(false);
  const [cmpStatusFilter, setCmpStatusFilter] = useState('ALL');
  const [cmpCategoryFilter, setCmpCategoryFilter] = useState('ALL');
  const [cmpSeverityFilter, setCmpSeverityFilter] = useState('ALL');
  const [cmpDateFrom, setCmpDateFrom] = useState('');
  const [cmpReasonDrafts, setCmpReasonDrafts] = useState<Record<string, string>>({});
  const [cmpInternalNotes, setCmpInternalNotes] = useState<Record<string, string>>({});
  const [cmpReviewerDrafts, setCmpReviewerDrafts] = useState<Record<string, string>>({});
  const cmpAssignKeysRef = useRef<Record<string, { label: string; key: string }>>({});
  const [cmpFeedback, setCmpFeedback] = useState('');
  const [cmpBusyId, setCmpBusyId] = useState<string | null>(null);

  const loadComplaints = useCallback(async () => {
    setCmpState('LOADING');
    setCmpLoadMsg('');
    try {
      const qs = new URLSearchParams({
        status: cmpStatusFilter,
        category: cmpCategoryFilter,
        severity: cmpSeverityFilter,
        pageSize: '50',
      });
      if (cmpDateFrom) qs.set('fromDate', cmpDateFrom);
      const res = await authorizedFetch(`/api/admin/complaints?${qs.toString()}`, { cache: 'no-store' });
      const body = (await res.json()) as {
        items?: ComplaintRecord[];
        message?: string;
        dataState?: AdminRemoteState;
        truncated?: boolean;
        pagination?: { total?: number };
      };
      if (res.status === 401 || res.status === 403) {
        setCmpState('PERMISSION_DENIED');
        setCmpLoadMsg(body.message || '');
        return;
      }
      if (res.status === 503) {
        setCmpState('DATABASE_UNAVAILABLE');
        setCmpLoadMsg(body.message || '');
        return;
      }
      if (!res.ok) {
        setCmpState('ERROR');
        setCmpLoadMsg(body.message || '');
        return;
      }
      const rows = Array.isArray(body.items) ? body.items : [];
      setServerComplaints(rows);
      setCmpTotal(body.pagination?.total ?? rows.length);
      setCmpTruncated(Boolean(body.truncated));
      setCmpState(rows.length === 0 ? 'EMPTY' : 'OK');
    } catch {
      setCmpState('ERROR');
      setCmpLoadMsg('Network error loading complaints queue.');
    }
  }, [cmpStatusFilter, cmpCategoryFilter, cmpSeverityFilter, cmpDateFrom]);

  useEffect(() => {
    if (isSandboxMode || !isAuthorizedAdmin || tab !== 'complaints') return;
    void loadComplaints();
  }, [isSandboxMode, isAuthorizedAdmin, tab, loadComplaints]);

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
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(complaint.id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nextStatus, reason: reasonText }),
      });
      const body = (await res.json()) as { complaint?: ComplaintRecord; error?: string; message?: string };
      if (!res.ok || !body.complaint) {
        setCmpFeedback(body.message || body.error || `Could not transition complaint status (HTTP ${res.status}).`);
        return;
      }
      setServerComplaints((prev) => prev.map((item) => (item.id === complaint.id ? body.complaint! : item)));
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
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(complaintId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: note, internalOnly: true }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setCmpFeedback(body.message || body.error || `Could not save internal admin note (HTTP ${res.status}).`);
        return;
      }
      setCmpInternalNotes((prev) => ({ ...prev, [complaintId]: '' }));
      setCmpFeedback(`Internal admin-only note saved on ${complaintId} (hidden from participants).`);
    } catch {
      setCmpFeedback('Network error saving internal note.');
    } finally {
      setCmpBusyId(null);
    }
  };

  const handleAssignReviewer = async (complaintId: string) => {
    const reviewerLabel = (cmpReviewerDrafts[complaintId] || '').trim();
    if (reviewerLabel.length < 2) {
      setCmpFeedback('Enter a reviewer name or team label (at least 2 characters).');
      return;
    }
    setCmpBusyId(complaintId);
    setCmpFeedback('');
    try {
      const prevKey = cmpAssignKeysRef.current[complaintId];
      const idempotencyKey =
        prevKey && prevKey.label === reviewerLabel
          ? prevKey.key
          : `cmp_asn_${complaintId.replace(/[^a-zA-Z0-9]/g, '').slice(-12)}_${Date.now()}`;
      cmpAssignKeysRef.current[complaintId] = { label: reviewerLabel, key: idempotencyKey };
      const res = await authorizedFetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}/assign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ reviewerLabel }),
      });
      const body = (await res.json()) as {
        message?: string;
        error?: string;
        assignedTo?: string;
        assignedReviewer?: string;
      };
      if (!res.ok) {
        setCmpFeedback(body.message || body.error || `Could not assign reviewer (HTTP ${res.status}).`);
        return;
      }
      const resolvedReviewer = (body.assignedReviewer || body.assignedTo || reviewerLabel).trim();
      delete cmpAssignKeysRef.current[complaintId];
      setServerComplaints((prev) =>
        prev.map((item) =>
          item.id === complaintId ? { ...item, assignedReviewer: resolvedReviewer } : item
        )
      );
      setCmpReviewerDrafts((prev) => ({ ...prev, [complaintId]: '' }));
      setCmpFeedback(`${complaintId} assigned to ${resolvedReviewer}.`);
      await loadComplaints();
    } catch {
      setCmpFeedback('Network error assigning reviewer.');
    } finally {
      setCmpBusyId(null);
    }
  };

  /* ---- F. Audit & Security Centre ---- */
  const [auditSearch, setAuditSearch] = useState('');
  const [auditLevel, setAuditLevel] = useState('ALL');
  const [auditState, setAuditState] = useState<AdminRemoteState>('LOADING');
  const [auditRows, setAuditRows] = useState<AdminAuditRow[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditFirestoreState, setAuditFirestoreState] = useState<string>('');
  const [auditFirestoreMessage, setAuditFirestoreMessage] = useState('');
  const [auditEphemeralNote, setAuditEphemeralNote] = useState('');
  const [auditRuntimeSummary, setAuditRuntimeSummary] = useState<{
    startedAt: string;
    bufferedEvents: number;
    totalWarn: number;
    totalError: number;
  } | null>(null);

  const loadAudit = useCallback(async () => {
    setAuditState('LOADING');
    try {
      const qs = new URLSearchParams({ search: auditSearch.trim(), pageSize: '80' });
      if (auditLevel !== 'ALL') qs.set('level', auditLevel);
      const res = await authorizedFetch(`/api/admin/audit?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        setAuditState(res.status === 401 || res.status === 403 ? 'PERMISSION_DENIED' : 'ERROR');
        return;
      }
      const body = (await res.json()) as {
        items?: AdminAuditRow[];
        firestoreState?: string;
        firestoreMessage?: string;
        ephemeralRuntimeBufferNote?: string;
        pagination?: { total?: number };
        runtimeSummary?: { startedAt: string; bufferedEvents: number; totalWarn: number; totalError: number };
      };
      const items = Array.isArray(body.items) ? body.items : [];
      setAuditRows(items);
      setAuditTotal(body.pagination?.total ?? items.length);
      setAuditFirestoreState(body.firestoreState || '');
      setAuditFirestoreMessage(body.firestoreMessage || '');
      setAuditEphemeralNote(body.ephemeralRuntimeBufferNote || '');
      setAuditRuntimeSummary(body.runtimeSummary || null);
      setAuditState(items.length === 0 ? 'EMPTY' : 'OK');
    } catch {
      setAuditState('ERROR');
    }
  }, [auditSearch, auditLevel]);

  useEffect(() => {
    if (isSandboxMode || !isAuthorizedAdmin || tab !== 'audit') return;
    void loadAudit();
  }, [isSandboxMode, isAuthorizedAdmin, tab, loadAudit]);

  if (isSandboxMode || !isAuthorizedAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">Admin access denied</h1>
          <p className="text-sm leading-relaxed text-[var(--muted)]">
            This portal is restricted to verified developer administrator accounts. Standard user sessions are denied by default.
          </p>
          <button
            type="button"
            onClick={signOut}
            className="min-h-[40px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-[240px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--surface)] sticky top-0 h-screen">
        <div className="flex h-14 items-center border-b border-[var(--line)] px-4">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className="flex min-w-0 items-center cursor-pointer"
            aria-label="Go to Executive overview"
          >
            <DurustoLogo variant="horizontal" size="sm" showSublabel="Admin" />
          </button>
        </div>

        <nav aria-label="Admin Control Centre navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                {group.heading}
              </p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setTab(item.id)}
                    className={`flex w-full min-h-[34px] items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--brand)]/10 text-[var(--brand)] font-semibold'
                        : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-[var(--line)] px-4 py-3 text-[11px] text-[var(--muted)] space-y-0.5">
          <p className="font-semibold text-[var(--ink)]">
            {effectiveAdminMeta?.authMode === 'UID_ALLOWLIST_ONLY' ? 'UID Allowlist Mode' : 'Claims + UID Mode'}
          </p>
          <p className="font-mono-data">
            {directFirestoreEnabled ? 'Firestore admin: active' : 'Starter Tier · read-limited'}
          </p>
        </div>
      </aside>

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface)] px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <DurustoLogo variant="horizontal" size="sm" showSublabel="Admin" />
            </div>
            <p className="hidden sm:block truncate text-xs text-[var(--muted)]">
              Admin Control Centre <span className="mx-1.5">/</span>{' '}
              <span className="font-semibold text-[var(--ink)]">{TAB_LABELS[tab]}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleDark}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] cursor-pointer"
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-xs font-medium whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out
            </button>
            <GlobalMenuTrigger />
          </div>
        </header>

        {/* Mobile navigation strip */}
        <div className="flex lg:hidden gap-1.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--surface)] px-4 py-2">
          {NAV_GROUPS.flatMap((g) => g.items).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
              className={`min-h-[34px] rounded-md border px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                tab === item.id
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--line)] bg-[var(--bg)] text-[var(--muted)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
          {dbError && <ErrorState compact message={dbError} onDismiss={clearDbError} />}

          {effectiveAdminMeta && (
            <div
              role="status"
              data-testid="admin-auth-mode-banner"
              className={`rounded-xl border px-4 py-3 text-xs space-y-1.5 ${
                effectiveAdminMeta.authMode === 'UID_ALLOWLIST_ONLY'
                  ? 'border-[var(--amber)]/40 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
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
                  Auth freshness: {effectiveAdminMeta.authFresh ? 'Fresh' : 'Re-auth required'} ({Math.round(effectiveAdminMeta.reauthMaxAgeSec / 60)}m window)
                </span>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px]">
                <span><strong>Claims:</strong> {effectiveAdminMeta.hasCustomClaim ? 'Active' : 'Not issued'}</span>
                <span>
                  <strong>MFA:</strong>{' '}
                  {effectiveAdminMeta.mfaVerified
                    ? 'Verified'
                    : effectiveAdminMeta.mfaStatus === 'UNAVAILABLE_STARTER_TIER'
                      ? 'Unavailable (Starter Tier)'
                      : 'Not verified'}
                </span>
                <span><strong>Revocation check:</strong> {effectiveAdminMeta.revocationCheckEnabled ? 'Enabled' : 'Disabled'}</span>
                <span><strong>Direct Firestore reads:</strong> {effectiveAdminMeta.directFirestoreAdminEnabled ? 'Enabled' : 'Locked by rules'}</span>
                <span><strong>Customer addresses:</strong> Never exposed</span>
                {codeReadiness && (
                  <span><strong>Start/completion code secret:</strong> {codeReadiness.inAppCodeSecretConfigured ? 'Configured' : 'Unconfigured'}</span>
                )}
              </div>
            </div>
          )}

          {/* A. Executive Overview */}
          {tab === 'overview' && <AdminOverviewSection onNavigate={(target) => setTab(target)} />}

          {/* B. Professionals & Verification */}
          {tab === 'professionals' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Professionals &amp; verification</h1>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Identity numbers (Aadhaar/PAN) and residential addresses are strictly redacted. Every status change requires a documented reason and confirmation.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadProfessionals()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
                </button>
              </div>

              <div className="flex flex-wrap gap-3">
                <label className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" aria-hidden="true" />
                  <input
                    value={proSearch}
                    onChange={(e) => setProSearch(e.target.value)}
                    placeholder="Search name, locality, category, or UID..."
                    className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] pl-9 pr-3 text-sm"
                  />
                </label>
                <select
                  value={proStatusFilter}
                  onChange={(e) => setProStatusFilter(e.target.value)}
                  aria-label="Filter professionals by status"
                  className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium"
                >
                  <option value="ALL">All statuses</option>
                  <option value="PENDING">Pending review</option>
                  <option value="ELIGIBLE">Eligible / Active</option>
                  <option value="REVERIFY">Reverification required</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="SUSPENDED">Suspended</option>
                </select>
              </div>

              {proFeedback && (
                <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ink)]">
                  {proFeedback}
                </p>
              )}

              {proState !== 'OK' && (
                <AdminDataNotice state={proState} message={proMessage} onRetry={() => void loadProfessionals()} />
              )}

              {proState === 'OK' && (
                <div className="space-y-3">
                  {proRows.map((pro) => (
                    <article key={pro.uid} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <h2 className="font-display text-base font-bold text-[var(--ink)]">{pro.displayName}</h2>
                          <p className="text-xs text-[var(--muted)]">
                            {getCategoryName(pro.primaryCategory, lang)} · {pro.locality}, {pro.state} · {pro.yearsExperience} yrs exp
                          </p>
                          <p className={`text-xs font-semibold ${statusTextColor(pro.verificationStatus)}`}>
                            {pro.verificationStatus} · {pro.isEligible ? 'Eligible for matching' : 'Blocked from receiving requests'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-data text-xs text-[var(--muted)]">
                            {(privateDocsByPro[pro.uid]?.documents ?? pro.documents)?.length || pro.documentsCount || 0} doc(s)
                          </span>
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
                        </div>
                      </div>

                      {privateDocsByPro[pro.uid] && (
                        <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-[11px] text-[var(--muted)]">
                          Police check: <strong className="text-[var(--ink)]">{privateDocsByPro[pro.uid]!.policeCheckStatus}</strong>
                          {privateDocsByPro[pro.uid]!.licenseRef ? ` · License ref: ${privateDocsByPro[pro.uid]!.licenseRef}` : ''}
                          {privateDocsByPro[pro.uid]!.reviewNotes ? ` · Prior note: ${privateDocsByPro[pro.uid]!.reviewNotes}` : ''}
                        </div>
                      )}

                      {(privateDocsByPro[pro.uid]?.documents ?? pro.documents ?? []).length > 0 && (
                        <div className="divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] px-3 text-xs">
                          {(privateDocsByPro[pro.uid]?.documents ?? pro.documents ?? []).map((d) => (
                            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                              <span>
                                {d.label} ({'fileName' in d && d.fileName ? d.fileName : 'type' in d && d.type ? d.type : 'Record'})
                                {d.referenceLast4 ? ` · ••••${d.referenceLast4}` : ''}
                              </span>
                              <span className="font-medium text-[var(--muted)]">{d.status}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {docsErrorByPro[pro.uid] && (
                        <p className="text-xs font-medium text-[var(--danger-ink)]" role="alert">
                          {docsErrorByPro[pro.uid]}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--line)]">
                        {([
                          { action: 'APPROVE', label: 'Approve', cls: 'bg-[var(--brand)] text-[var(--brand-ink)] border-transparent' },
                          { action: 'REQUEST_INFO', label: 'Request Info', cls: 'border-[var(--line)] text-[var(--ink)]' },
                          { action: 'REVERIFY', label: 'Reverify', cls: 'border-[var(--amber)] text-[var(--amber-ink)]' },
                          { action: 'REJECT', label: 'Reject', cls: 'border-[var(--danger)]/60 text-[var(--danger-ink)]', danger: true },
                          pro.suspended || pro.verificationStatus === 'Temporarily Suspended'
                            ? { action: 'REACTIVATE', label: 'Reactivate', cls: 'border-[var(--brand)] text-[var(--brand)]' }
                            : { action: 'SUSPEND', label: 'Suspend', cls: 'border-[var(--danger)]/60 text-[var(--danger-ink)]', danger: true },
                        ] as Array<{ action: ProVerificationAction; label: string; cls: string; danger?: boolean }>).map((btn) => (
                          <button
                            key={btn.action}
                            type="button"
                              onClick={() => {
                                setProActionErr('');
                                setPendingProAction({
                                  pro,
                                  action: btn.action,
                                  label: btn.label,
                                  danger: btn.danger,
                                  idempotencyKey: `pro_${btn.action}_${pro.uid}_${Date.now()}`,
                                });
                              }}
                              className={`min-h-[34px] rounded-lg border px-3 text-xs font-medium cursor-pointer ${btn.cls}`}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </article>
                    ))}
                  <p className="text-[11px] text-[var(--muted)] font-mono-data">
                    Showing {proRows.length} of {proTotal} professionals{proTruncated ? ' (capped at latest 200 records)' : ''}
                  </p>
                </div>
              )}

              <ConfirmReasonDialog
                open={Boolean(pendingProAction)}
                title={pendingProAction ? `${pendingProAction.label} — ${pendingProAction.pro.displayName}` : ''}
                description="Action executes through the authenticated server API, verifies recent sign-in, and appends an immutable audit log entry."
                confirmLabel={pendingProAction?.label || 'Confirm'}
                danger={pendingProAction?.danger}
                busy={proBusy}
                error={proActionErr}
                onCancel={() => setPendingProAction(null)}
                onConfirm={(reason) => void handleConfirmProAction(reason)}
              />
            </section>
          )}

          {/* C. Customers */}
          {tab === 'customers' && <AdminCustomersSection />}

          {/* D. Bookings */}
          {tab === 'bookings' && (
            <AdminBookingsSection
              lang={lang}
              expandedBookingId={expandedBookingId}
              setExpandedBookingId={setExpandedBookingId}
            />
          )}

          {/* E. Complaints & Disputes */}
          {tab === 'complaints' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Complaints &amp; fair dispute governance</h1>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Every complaint is reviewed neutrally with evidence from both parties. Active complaints keep a legal hold on related media erasure.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadComplaints()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
                </button>
              </div>

              <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:grid-cols-4 text-xs">
                <label className="space-y-1">
                  <span className="text-[var(--muted)]">Status</span>
                  <select value={cmpStatusFilter} onChange={(e) => setCmpStatusFilter(e.target.value)} className="min-h-[36px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5">
                    <option value="ALL">All statuses</option>
                    {COMPLAINT_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--muted)]">Category</span>
                  <select value={cmpCategoryFilter} onChange={(e) => setCmpCategoryFilter(e.target.value)} className="min-h-[36px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5">
                    <option value="ALL">All categories</option>
                    {COMPLAINT_CATEGORY_LIST.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--muted)]">Severity</span>
                  <select value={cmpSeverityFilter} onChange={(e) => setCmpSeverityFilter(e.target.value)} className="min-h-[36px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5">
                    <option value="ALL">All severities</option>
                    {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as ComplaintSeverity[]).map((sev) => (
                      <option key={sev} value={sev}>{sev}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[var(--muted)]">Created from</span>
                  <input type="date" value={cmpDateFrom} onChange={(e) => setCmpDateFrom(e.target.value)} className="min-h-[36px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5" />
                </label>
              </div>

              {cmpFeedback && (
                <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ink)]">
                  {cmpFeedback}
                </p>
              )}

              {cmpState !== 'OK' && (
                <AdminDataNotice state={cmpState} message={cmpLoadMsg} onRetry={() => void loadComplaints()} />
              )}

              {cmpState === 'OK' &&
                serverComplaints.map((c) => {
                  const isBusy = cmpBusyId === c.id;
                  const isPriority = c.priorityReview || c.severity === 'HIGH' || c.severity === 'CRITICAL';
                  return (
                    <article key={c.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="font-mono-data font-semibold text-[var(--ink)]">{c.id} · {c.repairId}</span>
                          <p className="mt-0.5 text-[var(--muted)]">
                            {c.category || 'General'} · Raised by {c.raisedByName} · Against {c.againstProName} · {new Date(c.createdAt).toLocaleString()}
                          </p>
                          <p className="mt-0.5 text-[var(--muted)]">
                            Assigned reviewer:{' '}
                            <span className={c.assignedReviewer ? 'font-medium text-[var(--ink)]' : 'italic'}>
                              {c.assignedReviewer || 'Unassigned'}
                            </span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          {isPriority && (
                            <span className="font-semibold text-[var(--danger-ink)]">Priority ({c.severity || 'HIGH'})</span>
                          )}
                          <span className={`font-semibold ${statusTextColor(c.status)}`}>{c.status.replace(/_/g, ' ')}</span>
                        </div>
                      </div>

                      <div>
                        <p className="text-sm font-medium text-[var(--ink)]">{c.subject || c.reason}</p>
                        <p className="mt-1 text-[var(--muted)]">{c.details}</p>
                      </div>

                      {c.proResponse && <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5"><strong>Professional response:</strong> {c.proResponse}</p>}
                      {c.resolutionNote && <p className="rounded-lg border border-[var(--success)]/30 bg-[var(--success)]/10 p-2.5 text-[var(--success-ink)]"><strong>Resolution:</strong> {c.resolutionNote}</p>}
                      {c.rejectionReason && <p className="rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-2.5 text-[var(--danger-ink)]"><strong>Rejection reason:</strong> {c.rejectionReason}</p>}
                      {c.adminNotes && <p className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2.5 text-[var(--muted)]"><strong>Internal admin notes:</strong> {c.adminNotes}</p>}

                      <div className="space-y-2 border-t border-[var(--line)] pt-3">
                        <input
                          value={cmpReasonDrafts[c.id] || ''}
                          onChange={(e) => setCmpReasonDrafts((p) => ({ ...p, [c.id]: e.target.value }))}
                          placeholder="Decision / status transition reason (required for Resolve or Reject)"
                          className="min-h-[36px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'ACKNOWLEDGED', 'Complaint acknowledged for triage')} className="min-h-[32px] rounded-lg border border-[var(--line)] px-3 cursor-pointer disabled:opacity-50">Acknowledge</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'UNDER_REVIEW', 'Opened for evidence-based review')} className="min-h-[32px] rounded-lg border border-[var(--line)] px-3 cursor-pointer disabled:opacity-50">Under Review</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'WAITING_FOR_CUSTOMER', 'Awaiting details from customer')} className="min-h-[32px] rounded-lg border border-[var(--line)] px-3 cursor-pointer disabled:opacity-50">Wait: Customer</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'WAITING_FOR_PROFESSIONAL', 'Awaiting response from professional')} className="min-h-[32px] rounded-lg border border-[var(--line)] px-3 cursor-pointer disabled:opacity-50">Wait: Pro</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'ACTION_REQUIRED', 'Corrective action required')} className="min-h-[32px] rounded-lg border border-[var(--amber)] px-3 text-[var(--amber-ink)] cursor-pointer disabled:opacity-50">Action Required</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'RESOLVED', '')} className="min-h-[32px] rounded-lg bg-[var(--brand)] px-3 font-semibold text-[var(--brand-ink)] cursor-pointer disabled:opacity-50">Resolve</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'REJECTED', '')} className="min-h-[32px] rounded-lg border border-[var(--danger)]/60 px-3 text-[var(--danger-ink)] cursor-pointer disabled:opacity-50">Reject</button>
                          <button type="button" disabled={isBusy} onClick={() => handleComplaintTransition(c, 'CLOSED', 'Case closed and legal hold released')} className="min-h-[32px] rounded-lg bg-[var(--ink)] px-3 font-semibold text-[var(--surface)] cursor-pointer disabled:opacity-50">Close</button>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2 pt-1">
                        <div className="flex gap-2">
                          <input
                            value={cmpInternalNotes[c.id] || ''}
                            onChange={(e) => setCmpInternalNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                            placeholder="Internal admin-only note..."
                            className="min-h-[34px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-xs"
                          />
                          <button type="button" disabled={isBusy} onClick={() => handleAddInternalNote(c.id)} className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap">
                            Save Note
                          </button>
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={cmpReviewerDrafts[c.id] || ''}
                            onChange={(e) => setCmpReviewerDrafts((p) => ({ ...p, [c.id]: e.target.value }))}
                            placeholder="Assign reviewer (e.g. Ops Lead)"
                            className="min-h-[34px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-xs"
                          />
                          <button type="button" disabled={isBusy} onClick={() => handleAssignReviewer(c.id)} className="min-h-[34px] rounded-lg border border-[var(--line)] px-3 font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap">
                            Assign
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              {cmpState === 'OK' && (
                <p className="text-[11px] text-[var(--muted)] font-mono-data">
                  Showing {serverComplaints.length} of {cmpTotal} complaints{cmpTruncated ? ' (capped at latest 100 records)' : ''}
                </p>
              )}
            </section>
          )}

          {/* F. Audit & Security Centre */}
          {tab === 'audit' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Audit &amp; security centre</h1>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Combines persistent Firestore audit records (when IAM is active) with the live redacted API process event buffer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAudit()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
                </button>
              </div>

              {auditFirestoreState === 'DATABASE_UNAVAILABLE' && (
                <AdminDataNotice
                  state="DATABASE_UNAVAILABLE"
                  title="Persistent Firestore audit trail unavailable"
                  message={auditFirestoreMessage || 'Showing live in-memory API process events only until server Firestore IAM is enabled.'}
                />
              )}

              <div className="flex flex-wrap gap-3">
                <label className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" aria-hidden="true" />
                  <input
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Filter by action, route, target, or request ID..."
                    className="min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] pl-9 pr-3 text-sm"
                  />
                </label>
                <select
                  value={auditLevel}
                  onChange={(e) => setAuditLevel(e.target.value)}
                  aria-label="Filter runtime level"
                  className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium"
                >
                  <option value="ALL">All levels</option>
                  <option value="INFO">INFO</option>
                  <option value="WARN">WARN</option>
                  <option value="ERROR">ERROR</option>
                </select>
              </div>

              {auditRuntimeSummary && (
                <p className="text-xs text-[var(--muted)] font-mono-data">
                  Ephemeral process buffer started {new Date(auditRuntimeSummary.startedAt).toLocaleString()} · {auditRuntimeSummary.bufferedEvents} buffered · {auditRuntimeSummary.totalWarn} warn · {auditRuntimeSummary.totalError} error
                  {auditEphemeralNote ? ` — ${auditEphemeralNote}` : ''}
                </p>
              )}

              {auditState !== 'OK' && <AdminDataNotice state={auditState} onRetry={() => void loadAudit()} />}

              {auditState === 'OK' && (
                <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[var(--line)] text-[var(--muted)]">
                      <tr>
                        <th className="px-4 py-2.5">Action</th>
                        <th className="px-4 py-2.5">Target / Summary</th>
                        <th className="px-4 py-2.5">Outcome</th>
                        <th className="px-4 py-2.5">Source</th>
                        <th className="px-4 py-2.5">Req ID</th>
                        <th className="px-4 py-2.5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--line)]">
                      {auditRows.map((log) => (
                        <tr key={log.id}>
                          <td className="font-mono-data px-4 py-2.5 font-medium text-[var(--ink)]">{log.action}</td>
                          <td className="px-4 py-2.5 text-[var(--muted)]">
                            <span className="font-mono-data text-[11px]">{log.targetId}</span> — {log.summary}
                          </td>
                          <td className={`px-4 py-2.5 font-semibold ${statusTextColor(log.outcome)}`}>{log.outcome}</td>
                          <td className="font-mono-data px-4 py-2.5 text-[11px] text-[var(--muted)]">
                            {log.source === 'RUNTIME_PROCESS_BUFFER' ? 'Runtime (ephemeral)' : 'Firestore (durable)'}
                          </td>
                          <td className="font-mono-data px-4 py-2.5 text-[11px] text-[var(--muted)]">{log.requestId ? log.requestId.slice(0, 10) : '—'}</td>
                          <td className="font-mono-data px-4 py-2.5 text-right text-[11px] text-[var(--muted)]">{new Date(log.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="border-t border-[var(--line)] px-4 py-2 text-[11px] text-[var(--muted)] font-mono-data">
                    Showing {auditRows.length} of {auditTotal} audit &amp; runtime entries
                  </p>
                </div>
              )}
            </section>
          )}

          {/* G–J + Compliance */}
          {tab === 'compliance' && <AdminCompliancePanel directFirestoreEnabled={directFirestoreEnabled} />}
          {tab === 'taxonomy' && <AdminTaxonomySection />}
          {tab === 'operations' && <AdminOperationsSection />}
          {tab === 'analytics' && <AdminAnalyticsSection />}
          {tab === 'config' && <AdminConfigSection />}
        </main>
      </div>
    </div>
  );
};
