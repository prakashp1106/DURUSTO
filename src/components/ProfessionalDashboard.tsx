import React, { useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Inbox,
  LogOut,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName, SERVICE_CATEGORIES } from '../data/categories';
import type { ProfessionalVerificationStatus, VerificationDocumentRecord } from '../types';
import { SafeImage } from './SafeImage';
import { BookingWorkspace } from './BookingWorkspace';
import { RepairCardView } from './RepairCardView';
import { LocationPicker } from './LocationPicker';
import { PrivacyRightsPanel } from './PrivacyRightsPanel';
import { HelpSupportPanel } from './HelpSupportPanel';
import { AvailabilityManager } from './AvailabilityManager';
import { ErrorState } from './ui';
import { useRouteTab } from '../lib/routing';
import { formatSlotSummary } from '../lib/scheduling';

type ProTab = 'requests' | 'active' | 'alerts' | 'verification' | 'profile' | 'history' | 'privacy' | 'appeals';
const PRO_TABS: readonly ProTab[] = ['requests', 'active', 'alerts', 'verification', 'profile', 'history', 'privacy', 'appeals'];

const ALL_PRO_VERIFICATION_STATUSES: ProfessionalVerificationStatus[] = [
  'Registration Incomplete',
  'Documents Submitted',
  'Verification Pending',
  'Identity Verified',
  'Address Verified',
  'Professional Eligibility Checked',
  'Police Certificate Checked',
  'Fully Eligible',
  'Reverification Required',
  'Verification Rejected',
  'Temporarily Suspended',
  'Deactivated',
];

export const ProfessionalDashboard: React.FC = () => {
  const {
    lang,
    isDark,
    toggleDark,
    isSandboxMode,
    dbError,
    clearDbError,
    dbLoading,
    currentProProfile,
    requests,
    repairCards,
    complaints,
    notifications,
    signOut,
    updateProProfile,
    submitProVerificationDoc,
    acceptInvitation,
    rejectInvitation,
    markNotificationRead,
    providerAvailabilityMap,
    updateProviderAvailability,
  } = useDurusto();

  const [tab, setTab] = useRouteTab<ProTab>('SERVICE_PROFESSIONAL', PRO_TABS, 'requests');
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');

  // Verification doc submission form
  const [docType, setDocType] = useState<VerificationDocumentRecord['type']>('IDENTITY_COMPLIANT');
  const [docLabel, setDocLabel] = useState('Masked Identity Summary');
  const [docRefLast4, setDocRefLast4] = useState('');
  const [docFileName, setDocFileName] = useState('');

  // Complaint preset when jumping from an active job
  const [complaintPreset, setComplaintPreset] = useState<{ requestId: string; repairId: string } | null>(null);

  // Service area & skill chip inputs
  const [newServiceArea, setNewServiceArea] = useState('');
  const [newSkill, setNewSkill] = useState('');

  const incomingRequests = useMemo(() => {
    if (!currentProProfile) return [];
    return requests.filter(
      (r) =>
        r.status === 'SENT_TO_PROVIDERS' &&
        r.invitations.some((i) => i.proId === currentProProfile.uid && i.status === 'PENDING')
    );
  }, [requests, currentProProfile]);

  const myActiveBookings = useMemo(() => {
    if (!currentProProfile) return [];
    return requests.filter((r) => r.assignedProId === currentProProfile.uid);
  }, [requests, currentProProfile]);

  const myHistoryCards = useMemo(() => {
    if (!currentProProfile) return [];
    return repairCards.filter((c) => isSandboxMode ? (c.proId === currentProProfile.uid || c.isDemo) : c.proId === currentProProfile.uid);
  }, [repairCards, currentProProfile, isSandboxMode]);

  const myComplaints = complaints.filter((c) => !currentProProfile || c.againstProId === currentProProfile.uid);
  const myNotifications = notifications.filter((n) => n.recipientRole === 'SERVICE_PROFESSIONAL');
  const unreadCount = myNotifications.filter((n) => !n.read).length;
  const activeBooking = myActiveBookings.find((r) => r.id === activeRequestId) ?? myActiveBookings[0] ?? null;

  if (!currentProProfile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-sm text-[var(--muted)]">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-6 py-5 text-center space-y-3">
          <p>{dbLoading ? 'Loading your professional profile from Firestore...' : 'Professional profile is not hydrated yet.'}</p>
          {dbError && <p className="text-xs text-[var(--danger)]">{dbError}</p>}
          <button type="button" onClick={signOut} className="rounded-lg border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink)] cursor-pointer">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: ProTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'requests', label: `Incoming (${incomingRequests.length})`, icon: Inbox },
    { id: 'active', label: `Active Jobs (${myActiveBookings.length})`, icon: ClipboardList },
    { id: 'alerts', label: unreadCount ? `Alerts (${unreadCount})` : 'Alerts', icon: Bell },
    { id: 'verification', label: 'Verification Centre', icon: FileCheck2 },
    { id: 'profile', label: 'Skills & Areas', icon: UserIcon },
    { id: 'history', label: 'Repair Records', icon: Briefcase },
    { id: 'privacy', label: 'Privacy & Rights', icon: ShieldCheck },
    { id: 'appeals', label: 'Support & Appeals', icon: ShieldAlert },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] lg:flex">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--line)] bg-[var(--surface)] lg:flex">
        <div>
          <div className="border-b border-[var(--line)] px-5 py-4">
            <span className="font-display text-lg font-extrabold tracking-tight text-[var(--brand)]">DURUSTO</span>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Professional Portal{isSandboxMode ? ' · Sandbox' : ''}
            </p>
          </div>
          <nav aria-label="Professional portal navigation" className="space-y-1 p-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setTab(item.id)}
                  className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ink)] text-[var(--surface)]'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-[var(--line)] p-4 space-y-3">
          <div className="flex items-center gap-2.5">
            <SafeImage
              src={currentProProfile.photoUrl}
              alt={currentProProfile.displayName}
              className="h-9 w-9 rounded-full object-cover border border-[var(--line)]"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--ink)]">{currentProProfile.displayName}</p>
              <p className="truncate text-[11px] text-[var(--brand)]">{currentProProfile.verificationStatus}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={toggleDark} className="flex min-h-[38px] flex-1 items-center justify-center rounded-lg border border-[var(--line)] text-xs cursor-pointer">
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
            <button type="button" onClick={signOut} className="flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--line)] text-xs text-[var(--danger)] cursor-pointer">
              <LogOut className="h-3.5 w-3.5" /> Exit
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-8">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface)]/95 px-4 py-3 backdrop-blur-md lg:hidden">
          <span className="font-display text-base font-extrabold text-[var(--brand)]">DURUSTO Pro</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('alerts')}
              className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] cursor-pointer"
              aria-label="Open alerts"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--brand)] px-1 text-[10px] font-bold text-[var(--brand-ink)]">
                  {unreadCount}
                </span>
              )}
            </button>
            <button type="button" onClick={signOut} className="flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Exit
            </button>
          </div>
        </header>

        {/* Compact mobile quick-link bar for secondary tabs */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-[11px] font-medium lg:hidden">
          {([
            { id: 'profile' as ProTab, label: 'Skills & Areas' },
            { id: 'alerts' as ProTab, label: unreadCount ? `Alerts (${unreadCount})` : 'Alerts' },
            { id: 'privacy' as ProTab, label: 'Privacy' },
            { id: 'appeals' as ProTab, label: 'Support & Appeals' },
          ]).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
              className={`min-h-[36px] shrink-0 rounded-lg border px-2.5 py-1.5 cursor-pointer ${
                tab === t.id
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--line)] text-[var(--muted)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
          {dbError && (
            <ErrorState compact message={dbError} onDismiss={clearDbError} />
          )}
          {/* Operational KPI Strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--muted)]">Eligibility</p>
              <p className="mt-1 text-sm font-bold text-[var(--ink)]">{currentProProfile.isEligible ? 'Eligible' : 'Paused'}</p>
            </div>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--muted)]">Completed jobs</p>
              <p className="font-mono-data mt-1 text-xl font-bold text-[var(--ink)]">{currentProProfile.completedJobs}</p>
            </div>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--muted)]">Confirmed resolutions</p>
              <p className="font-mono-data mt-1 text-xl font-bold text-[var(--ink)]">{currentProProfile.confirmedResolutions}</p>
            </div>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[var(--muted)]">Availability</p>
              <select
                disabled={!currentProProfile.isEligible}
                value={currentProProfile.availability}
                onChange={(e) => updateProProfile({ availability: e.target.value as 'AVAILABLE' | 'BUSY' | 'OFFLINE' })}
                className="mt-1 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-xs font-semibold disabled:opacity-50"
              >
                <option value="AVAILABLE">Available</option>
                <option value="BUSY">Busy</option>
                <option value="OFFLINE">Offline</option>
              </select>
            </div>
          </div>

          {!currentProProfile.isEligible && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-4 text-xs text-[var(--amber-ink)]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Status: <strong>{currentProProfile.verificationStatus}</strong>. You will not receive new customer requests until an admin verifies your documents and sets your account to Eligible.
              </span>
            </div>
          )}

          {statusMsg && (
            <p className="flex items-center gap-2 text-xs font-medium text-[var(--success)]" role="status">
              <CheckCircle2 className="h-4 w-4" /> {statusMsg}
            </p>
          )}

          {/* INCOMING REQUESTS */}
          {tab === 'requests' && (
            <section className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Incoming eligible requests</h1>
              {incomingRequests.length === 0 ? (
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)]">
                  No open requests right now. Requests appear here only when your category eligibility and locality match.
                </div>
              ) : (
                incomingRequests.map((req) => (
                  <div key={req.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-mono-data text-xs text-[var(--muted)]">
                          {req.repairId} · {getCategoryName(req.categoryId, lang)} · {req.subcategory}
                        </p>
                        <p className="mt-1 text-sm font-medium text-[var(--ink)]">{req.problemText}</p>
                        {req.requestedSlot && (
                          <p className="mt-1.5 inline-flex items-center rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-800 dark:text-teal-200">
                            Requested slot: {formatSlotSummary(req.requestedSlot)}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-[var(--muted)]">Exact address hidden until both slot and agreement are confirmed.</p>
                      </div>
                      <span className="font-mono-data text-sm font-semibold text-[var(--ink)]">₹{currentProProfile.visitCharge} visit</span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await acceptInvitation(req.id, currentProProfile.uid);
                          if (res.ok) {
                            setActiveRequestId(req.id);
                            setTab('active');
                            setStatusMsg('Provisional reservation secured. Open mutual agreement terms with the customer.');
                          } else {
                            setStatusMsg(res.reason || 'Could not accept.');
                          }
                        }}
                        className="min-h-[40px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                      >
                        Accept (provisional)
                      </button>
                      <button
                        type="button"
                        onClick={() => rejectInvitation(req.id, currentProProfile.uid)}
                        className="min-h-[40px] rounded-xl border border-[var(--line)] px-4 text-xs font-medium text-[var(--muted)] cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          )}

          {/* ACTIVE JOBS */}
          {tab === 'active' && (
            <section className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Accepted &amp; active bookings</h1>
              {myActiveBookings.some((b) => b.scheduledSlot?.status === 'CONFIRMED') && (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                    Upcoming Confirmed Appointments
                  </h2>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {myActiveBookings
                      .filter((b) => b.scheduledSlot?.status === 'CONFIRMED')
                      .map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setActiveRequestId(b.id)}
                          className="text-left rounded-xl border border-emerald-500/25 bg-[var(--surface)] p-3 hover:border-emerald-500 cursor-pointer"
                        >
                          <p className="font-mono-data text-[11px] text-[var(--muted)]">{b.repairId} · {b.subcategory}</p>
                          <p className="mt-0.5 text-xs font-semibold text-[var(--ink)]">{formatSlotSummary(b.scheduledSlot)}</p>
                        </button>
                      ))}
                  </div>
                </div>
              )}
              {!activeBooking ? (
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--muted)]">
                  No assigned bookings yet. Accept an incoming request to open private slot &amp; agreement negotiation.
                </div>
              ) : (
                <>
                  {myActiveBookings.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {myActiveBookings.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setActiveRequestId(r.id)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-mono-data cursor-pointer ${
                            activeBooking.id === r.id
                              ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                              : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
                          }`}
                        >
                          {r.repairId}
                        </button>
                      ))}
                    </div>
                  )}
                  <BookingWorkspace
                    request={activeBooking}
                    viewerRole="SERVICE_PROFESSIONAL"
                    onRaiseComplaint={(requestId, repairId) => {
                      setComplaintPreset({ requestId, repairId });
                      setTab('appeals');
                    }}
                  />
                </>
              )}
            </section>
          )}

          {/* ALERTS / NOTIFICATIONS */}
          {tab === 'alerts' && (
            <section className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Notifications</h1>
              {myNotifications.length === 0 ? (
                <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">
                  No alerts yet. Invitations, agreement updates, and verification decisions appear here.
                </p>
              ) : (
                myNotifications.map((n) => (
                  <div key={n.id} className="flex items-start justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm">
                    <div>
                      <p className={`font-semibold ${n.read ? 'text-[var(--muted)]' : 'text-[var(--ink)]'}`}>{n.title}</p>
                      <p className="mt-1 text-xs text-[var(--muted)]">{n.body}</p>
                    </div>
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => markNotificationRead(n.id)}
                        className="shrink-0 text-xs font-semibold text-[var(--brand)] cursor-pointer"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                ))
              )}
            </section>
          )}

          {/* VERIFICATION CENTRE */}
          {tab === 'verification' && (
            <section className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Verification Centre</h1>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Uploading a document records your submission for review — it does NOT automatically verify authenticity. Raw Aadhaar or PAN numbers are not stored unnecessarily.
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                <p className="text-xs font-semibold text-[var(--ink)]">Current status: {currentProProfile.verificationStatus}</p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  {ALL_PRO_VERIFICATION_STATUSES.map((st) => {
                    const isCurrent = st === currentProProfile.verificationStatus;
                    return (
                      <div
                        key={st}
                        className={`rounded-lg border px-2.5 py-2 ${
                          isCurrent
                            ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)] font-semibold'
                            : 'border-[var(--line)] text-[var(--muted)]'
                        }`}
                      >
                        {st}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!docFileName.trim()) return;
                  submitProVerificationDoc({
                    type: docType,
                    label: docLabel,
                    fileName: docFileName.trim(),
                    referenceLast4: docRefLast4.slice(-4),
                  });
                  setDocFileName('');
                  setDocRefLast4('');
                  setStatusMsg('Document metadata queued for Admin verification review.');
                }}
                className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4"
              >
                <h2 className="font-display text-base font-bold text-[var(--ink)]">Submit verification document (metadata record)</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <select
                    value={docType}
                    onChange={(e) => {
                      const val = e.target.value as VerificationDocumentRecord['type'];
                      setDocType(val);
                      setDocLabel(val.replace(/_/g, ' '));
                    }}
                    className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  >
                    <option value="IDENTITY_COMPLIANT">Compliant Identity Proof (Masked)</option>
                    <option value="ADDRESS_PROOF">Address Proof</option>
                    <option value="TRADE_CERTIFICATE">Trade / Skill Certificate</option>
                    <option value="LICENSE">License / Wireman Permit</option>
                    <option value="TRAINING_EXPERIENCE">Training &amp; Experience Proof</option>
                    <option value="POLICE_CERTIFICATE">Police Verification Certificate</option>
                  </select>
                  <input
                    value={docRefLast4}
                    onChange={(e) => setDocRefLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Last 4 digits only (optional)"
                    className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--line)] px-4 text-xs font-medium text-[var(--ink)]">
                    <Upload className="h-4 w-4 text-[var(--brand)]" />
                    <span>{docFileName || 'Choose document file'}</span>
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setDocFileName(f.name);
                      }}
                    />
                  </label>
                  <button type="submit" className="min-h-[42px] rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer">
                    Submit for review
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {(currentProProfile.documents || []).map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm">
                    <div>
                      <p className="font-medium text-[var(--ink)]">{d.label} · {d.fileName}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {d.referenceLast4 ? `Ref ending ${d.referenceLast4} · ` : ''}
                        {new Date(d.uploadedAt).toLocaleDateString()}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[var(--brand)]">{d.status.replace(/_/g, ' ')}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* SKILLS & AREAS */}
          {tab === 'profile' && (
            <div className="space-y-6">
              <AvailabilityManager
                pro={currentProProfile}
                schedule={providerAvailabilityMap[currentProProfile.uid]}
                onSave={updateProviderAvailability}
              />
              <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[var(--brand)]" />
                  <h1 className="font-display text-xl font-bold text-[var(--ink)]">Professional profile &amp; service coverage</h1>
                </div>
                <span className="text-[11px] text-[var(--muted)]">Residential address stays strictly private</span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Display Name</span>
                  <input value={currentProProfile.displayName} onChange={(e) => updateProProfile({ displayName: e.target.value })} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm" />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Visit Charge (₹)</span>
                  <input type="number" min={0} value={currentProProfile.visitCharge} onChange={(e) => updateProProfile({ visitCharge: Number(e.target.value) })} className="font-mono-data mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm" />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Working Hours</span>
                  <input value={currentProProfile.workingHours} onChange={(e) => updateProProfile({ workingHours: e.target.value })} placeholder="e.g. 09:00 – 19:00" className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm" />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Service Radius: <strong className="font-mono-data">{currentProProfile.serviceRadiusKm ?? 10} km</strong></span>
                  <input
                    type="range"
                    min={1}
                    max={50}
                    value={currentProProfile.serviceRadiusKm ?? 10}
                    onChange={(e) => updateProProfile({ serviceRadiusKm: Number(e.target.value), locationUpdatedAt: new Date().toISOString() })}
                    className="mt-3 w-full accent-[var(--brand)]"
                  />
                </label>
                <label className="block text-sm sm:col-span-2">
                  <span className="font-medium text-[var(--ink)]">Description</span>
                  <textarea rows={3} value={currentProProfile.description} onChange={(e) => updateProProfile({ description: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm" />
                </label>
              </div>

              {/* Working Days */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--ink)]">Working days</p>
                <div className="flex flex-wrap gap-2">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => {
                    const active = currentProProfile.workingDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => {
                          const next = active
                            ? currentProProfile.workingDays.filter((d) => d !== day)
                            : [...currentProProfile.workingDays, day];
                          updateProProfile({ workingDays: next });
                        }}
                        className={`min-h-[34px] rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
                          active
                            ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                            : 'border-[var(--line)] text-[var(--muted)]'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multiple Service Areas */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--ink)]">Service areas ({currentProProfile.serviceAreas.length}/20)</p>
                <div className="flex flex-wrap gap-2">
                  {currentProProfile.serviceAreas.map((area) => (
                    <span key={area} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--ink)]">
                      {area}
                      <button
                        type="button"
                        onClick={() =>
                          updateProProfile({
                            serviceAreas: currentProProfile.serviceAreas.filter((a) => a !== area),
                          })
                        }
                        className="text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer"
                        aria-label={`Remove ${area}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newServiceArea}
                    onChange={(e) => setNewServiceArea(e.target.value)}
                    placeholder="Add locality (e.g. Koramangala, HSR Layout)"
                    className="min-h-[38px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newServiceArea.trim();
                      if (!trimmed || currentProProfile.serviceAreas.includes(trimmed) || currentProProfile.serviceAreas.length >= 20) return;
                      updateProProfile({ serviceAreas: [...currentProProfile.serviceAreas, trimmed] });
                      setNewServiceArea('');
                    }}
                    className="min-h-[38px] rounded-xl border border-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand)] cursor-pointer"
                  >
                    Add area
                  </button>
                </div>
              </div>

              {/* Mappls Operating Location & Service Coverage Map */}
              <LocationPicker
                title="Primary operating location & coverage preview"
                radiusKm={currentProProfile.serviceRadiusKm ?? 10}
                value={{
                  locality: currentProProfile.locality,
                  latitude: currentProProfile.lat,
                  longitude: currentProProfile.lng,
                  formattedAddress: currentProProfile.formattedAddress,
                  fullAddress: currentProProfile.formattedAddress,
                  city: currentProProfile.city,
                  state: currentProProfile.state,
                  postalCode: currentProProfile.postalCode,
                  eLoc: currentProProfile.eLoc,
                  placeId: currentProProfile.placeId,
                }}
                onChange={(next) =>
                  updateProProfile({
                    locality: next.locality || currentProProfile.locality,
                    lat: next.latitude ?? currentProProfile.lat,
                    lng: next.longitude ?? currentProProfile.lng,
                    formattedAddress: next.formattedAddress || next.fullAddress,
                    city: next.city,
                    state: next.state,
                    postalCode: next.postalCode,
                    eLoc: next.eLoc,
                    placeId: next.placeId,
                    locationUpdatedAt: new Date().toISOString(),
                  })
                }
                privacyNote="Set your public operating hub only — NEVER enter your private residential address here."
              />

              {/* Primary Category, Subcategories & Skills Editor */}
              <div className="space-y-4 border-t border-[var(--line)] pt-4">
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Primary Service Category</span>
                  <select
                    value={currentProProfile.primaryCategory}
                    onChange={(e) => {
                      const nextCatId = e.target.value;
                      updateProProfile({
                        primaryCategory: nextCatId,
                        subcategories: [],
                      });
                    }}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  >
                    {SERVICE_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        Phase {cat.phase}: {cat.nameEn}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[var(--ink)]">
                    Subcategories for {getCategoryName(currentProProfile.primaryCategory, lang)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(SERVICE_CATEGORIES.find((c) => c.id === currentProProfile.primaryCategory)?.subcategories || []).map((sub) => {
                      const selected = currentProProfile.subcategories.includes(sub);
                      return (
                        <button
                          key={sub}
                          type="button"
                          onClick={() => {
                            const next = selected
                              ? currentProProfile.subcategories.filter((s) => s !== sub)
                              : [...currentProProfile.subcategories, sub].slice(0, 15);
                            updateProProfile({ subcategories: next });
                          }}
                          className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                            selected
                              ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                              : 'border-[var(--line)] text-[var(--muted)] hover:border-[var(--brand)]'
                          }`}
                        >
                          {sub}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[var(--ink)]">Skills ({currentProProfile.skills.length}/20)</p>
                  <div className="flex flex-wrap gap-2">
                    {currentProProfile.skills.map((skill) => (
                      <span key={skill} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--ink)]">
                        {skill}
                        <button
                          type="button"
                          onClick={() =>
                            updateProProfile({
                              skills: currentProProfile.skills.filter((s) => s !== skill),
                            })
                          }
                          className="text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer"
                          aria-label={`Remove ${skill}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newSkill}
                      onChange={(e) => setNewSkill(e.target.value)}
                      placeholder="Add skill (e.g. Concealed pipe leak detection)"
                      className="min-h-[38px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = newSkill.trim();
                        if (!trimmed || currentProProfile.skills.includes(trimmed) || currentProProfile.skills.length >= 20) return;
                        updateProProfile({ skills: [...currentProProfile.skills, trimmed] });
                        setNewSkill('');
                      }}
                      className="min-h-[38px] rounded-xl border border-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand)] cursor-pointer"
                    >
                      Add skill
                    </button>
                  </div>
                </div>
              </div>
            </section>
            </div>
          )}

          {/* HISTORY */}
          {tab === 'history' && (
            <section className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Completed repair records</h1>
              {myHistoryCards.map((c) => (
                <RepairCardView key={c.id} card={c} />
              ))}
            </section>
          )}

          {/* APPEALS & COMPLAINTS */}
          {tab === 'privacy' && <PrivacyRightsPanel role="SERVICE_PROFESSIONAL" />}

          {tab === 'appeals' && (
            <HelpSupportPanel
              role="SERVICE_PROFESSIONAL"
              bookings={myActiveBookings}
              defaultBookingId={complaintPreset?.requestId || activeBooking?.id || ''}
              defaultRepairId={complaintPreset?.repairId || activeBooking?.repairId || ''}
            />
          )}
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav aria-label="Mobile professional navigation" className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md lg:hidden">
        {[
          { id: 'requests' as ProTab, label: 'Requests', icon: Inbox },
          { id: 'active' as ProTab, label: 'Active', icon: ClipboardList },
          { id: 'verification' as ProTab, label: 'Verify', icon: FileCheck2 },
          { id: 'history' as ProTab, label: 'Records', icon: Briefcase },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setTab(item.id)}
              className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-[var(--brand)]' : 'text-[var(--muted)]'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
