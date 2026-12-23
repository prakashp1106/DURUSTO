import React, { useState } from 'react';
import { ClipboardCheck, FileWarning, History, LogOut, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName } from '../data/categories';
import { getStatusLabel } from '../lib/bookingStateMachine';

type AdminTab = 'verifications' | 'bookings' | 'complaints' | 'audit';

export const AdminDashboard: React.FC = () => {
  const {
    lang,
    isDark,
    toggleDark,
    isSandboxMode,
    isAuthorizedAdmin,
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

  const [tab, setTab] = useState<AdminTab>('verifications');
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});

  if (!isSandboxMode && !isAuthorizedAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">Admin access denied</h1>
          <p className="text-sm text-[var(--muted)]">
            Live admin operations require a verified administrator account authorized in Firestore security rules.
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
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[var(--brand)]" aria-hidden="true" />
            <span className="font-display text-lg font-extrabold tracking-tight text-[var(--ink)]">DURUSTO Admin</span>
            {isSandboxMode && <span className="text-xs text-[var(--muted)]">· Sandbox</span>}
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {([
              { id: 'verifications', label: 'Verifications' },
              { id: 'bookings', label: 'Bookings' },
              { id: 'complaints', label: 'Complaints' },
              { id: 'audit', label: 'Audit Logs' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`whitespace-nowrap cursor-pointer ${
                  tab === item.id ? 'text-[var(--brand)] font-semibold' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleDark} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] cursor-pointer" aria-label="Toggle theme">
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button type="button" onClick={signOut} className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-xs font-medium cursor-pointer">
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
        {dbError && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]" role="alert">
            <span>{dbError}</span>
            <button type="button" onClick={clearDbError} className="font-semibold underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}
        <div className="flex gap-2 md:hidden overflow-x-auto pb-1">
          {([
            { id: 'verifications', label: 'Verifications', icon: ClipboardCheck },
            { id: 'bookings', label: 'Bookings', icon: ShieldCheck },
            { id: 'complaints', label: 'Complaints', icon: FileWarning },
            { id: 'audit', label: 'Audit', icon: History },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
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
              {complaints.filter((c) => c.status !== 'CLOSED' && c.status !== 'RESOLVED').length}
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
                    <span className="font-mono-data text-xs text-[var(--muted)]">
                      {pro.documents?.length || 0} doc(s)
                    </span>
                  </div>

                  {pro.documents && pro.documents.length > 0 && (
                    <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] px-3 text-xs">
                      {pro.documents.map((d) => (
                        <div key={d.id} className="flex justify-between py-2">
                          <span>{d.label} ({d.fileName})</span>
                          <span className="font-medium text-[var(--muted)]">{d.status}</span>
                        </div>
                      ))}
                    </div>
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
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <td className="font-mono-data px-4 py-3 font-medium">{r.repairId}</td>
                        <td className="px-4 py-3">{r.userName}</td>
                        <td className="px-4 py-3">{r.assignedProName || 'Unassigned'}</td>
                        <td className="px-4 py-3">{getStatusLabel(r.status)}</td>
                        <td className="font-mono-data px-4 py-3 text-right">₹{r.visitCharge}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* COMPLAINTS */}
        {tab === 'complaints' && (
          <section className="space-y-4">
            <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Complaints &amp; disputes</h1>
            {complaints.map((c) => (
              <div key={c.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="font-mono-data font-semibold">{c.id} · {c.repairId}</span>
                  <span className="text-xs font-medium text-[var(--brand)]">{c.status}</span>
                </div>
                <p className="font-medium">{c.reason} — against {c.againstProName}</p>
                <p className="text-xs text-[var(--muted)]">{c.details}</p>
                {c.proResponse && <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs">Pro response: {c.proResponse}</p>}
                <div className="flex flex-wrap gap-2 pt-2">
                  <button type="button" onClick={() => adminUpdateComplaint(c.id, 'UNDER_REVIEW', 'Opened for evidence review')} className="min-h-[36px] rounded-lg border border-[var(--line)] px-3 text-xs cursor-pointer">
                    Mark Under Review
                  </button>
                  <button type="button" onClick={() => adminUpdateComplaint(c.id, 'RESOLVED', 'Reviewed and resolved fairly')} className="min-h-[36px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer">
                    Resolve
                  </button>
                </div>
              </div>
            ))}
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
      </main>
    </div>
  );
};
