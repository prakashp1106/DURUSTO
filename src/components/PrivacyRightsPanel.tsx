import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, History, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import {
  DATA_PURPOSE_REGISTRY,
  GRIEVANCE_DISCLOSURE,
  PLATFORM_AGE_POLICY,
  PRIVACY_NOTICE_VERSION,
} from '../data/complianceRegistry';
import { TERMS_VERSION } from '../data/policyContent';
import {
  buildProDataExportSummary,
  buildUserDataExportSummary,
  calculateGrievanceSlaDeadlines,
  evaluateConsentState,
  evaluateErasureEligibility,
  formatConsentPurposeLabel,
  formatIstTimestamp,
} from '../lib/privacyEngine';
import { createPrivacyRequestFs, subscribePrivacyRequests } from '../lib/firestoreService';
import type {
  ConsentPurposeId,
  PrivacyRequestRecord,
  PrivacyRequestType,
} from '../types';

interface NoticeApiPayload {
  noticeVersion: string;
  grievanceOfficer: {
    configured: boolean;
    name: string;
    email: string;
    acknowledgementSlaHours: number;
    resolutionSlaDays: number;
  };
}

const REQUEST_TYPE_LABELS: Record<PrivacyRequestType, string> = {
  ACCESS_SUMMARY: 'Access summary of my data',
  DATA_EXPORT: 'Downloadable copy of my data',
  CORRECTION: 'Correction / update request',
  ERASURE: 'Erasure / account deletion request',
  CONSENT_WITHDRAWAL: 'Consent withdrawal confirmation',
  NOMINATION: 'Nominate representative (DPDP s.14)',
  GRIEVANCE: 'Grievance / Privacy complaint',
};

const SOURCE_LABELS: Record<string, string> = {
  PRIVACY_CENTER: 'Privacy & Rights',
  SIGNUP_NOTICE: 'Registration / Terms Prompt',
  BOOKING_PROMPT: 'Discover AI Prompt',
};

export const PrivacyRightsPanel: React.FC<{ role: 'USER' | 'SERVICE_PROFESSIONAL' }> = ({ role }) => {
  const {
    isSandboxMode,
    firebaseUser,
    currentUserProfile,
    currentProProfile,
    requests,
    repairCards,
    complaints,
    consentRecords,
    consentLoading,
    consentError,
    retryConsentSync,
    termsStatus,
    grantOrWithdrawConsent,
    openPolicyViewer,
  } = useDurusto();

  const uid = isSandboxMode
    ? (role === 'USER' ? currentUserProfile?.uid : currentProProfile?.uid) || 'demo_user'
    : firebaseUser?.uid || '';

  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequestRecord[]>([]);
  const [noticeMeta, setNoticeMeta] = useState<NoticeApiPayload | null>(null);
  const [savingPurpose, setSavingPurpose] = useState<ConsentPurposeId | null>(null);
  const [feedback, setFeedback] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Form state
  const [reqType, setReqType] = useState<PrivacyRequestType>('ACCESS_SUMMARY');
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [nomineeName, setNomineeName] = useState('');
  const [nomineeContact, setNomineeContact] = useState('');

  useEffect(() => {
    fetch('/api/compliance/notice')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setNoticeMeta(data as NoticeApiPayload);
      })
      .catch(() => {
        // non-fatal
      });
  }, []);

  useEffect(() => {
    if (isSandboxMode || !uid) return;
    const unsubReqs = subscribePrivacyRequests(role, uid, setPrivacyRequests);
    return () => {
      unsubReqs();
    };
  }, [isSandboxMode, uid, role]);

  const consentState = useMemo(() => evaluateConsentState(consentRecords), [consentRecords]);

  const erasureCheck = useMemo(
    () =>
      evaluateErasureEligibility({
        userId: uid,
        requests,
        complaints,
        repairCards,
      }),
    [uid, requests, complaints, repairCards]
  );

  const requiredPurposes = DATA_PURPOSE_REGISTRY.filter((p) => p.isMandatoryForCoreService);
  const optionalPurposes = DATA_PURPOSE_REGISTRY.filter((p) => !p.isMandatoryForCoreService);

  const handleToggleConsent = async (purposeId: ConsentPurposeId, nextGranted: boolean) => {
    setErrMsg('');
    setFeedback('');
    setSavingPurpose(purposeId);
    try {
      const res = await grantOrWithdrawConsent(purposeId, nextGranted, 'PRIVACY_CENTER');
      if (!res.ok) {
        setErrMsg(res.error || 'Could not save your privacy preference right now.');
        return;
      }
      if (isSandboxMode) {
        setFeedback(
          `Demo preference updated (${nextGranted ? 'allowed' : 'withdrawn'}). Saved only in this browser — never sent to a live account.`
        );
      } else {
        setFeedback(
          `Saved "${formatConsentPurposeLabel(purposeId)}" as ${nextGranted ? 'Allowed' : 'Withdrawn'} in your append-only consent ledger.`
        );
      }
    } finally {
      setSavingPurpose(null);
    }
  };

  const handleDownloadExport = () => {
    let payload: Record<string, unknown> | null = null;
    if (role === 'USER' && currentUserProfile) {
      payload = buildUserDataExportSummary({
        profile: currentUserProfile,
        requests,
        repairCards,
        complaints,
        consents: consentRecords,
      });
    } else if (role === 'SERVICE_PROFESSIONAL' && currentProProfile) {
      payload = buildProDataExportSummary({
        profile: currentProProfile,
        requests,
        repairCards,
        complaints,
        consents: consentRecords,
      });
    }
    if (!payload) {
      setErrMsg('Account profile is not loaded yet for JSON export.');
      return;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `durusto-my-data-${role.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setFeedback(
      role === 'SERVICE_PROFESSIONAL'
        ? 'Downloaded browser JSON summary (excludes admin notes, customer exact addresses, and other professionals’ data).'
        : 'Downloaded browser JSON summary (excludes admin notes and other users’ data).'
    );
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    setFeedback('');
    if (subject.trim().length < 2) {
      setErrMsg('Enter a brief subject for your privacy or grievance request.');
      return;
    }
    const nowIso = new Date().toISOString();
    const slas = calculateGrievanceSlaDeadlines(nowIso);
    const id = `prv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const record: PrivacyRequestRecord = {
      id,
      userId: uid,
      userRole: role,
      requestType: reqType,
      status: 'RECEIVED',
      subject: subject.trim(),
      details: details.trim(),
      nomineeName: reqType === 'NOMINATION' && nomineeName.trim() ? nomineeName.trim() : undefined,
      nomineeContact: reqType === 'NOMINATION' && nomineeContact.trim() ? nomineeContact.trim() : undefined,
      acknowledgementDueAt: slas.acknowledgementDueAt,
      resolutionDueAt: slas.resolutionDueAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (isSandboxMode) {
      setPrivacyRequests((prev) => [record, ...prev]);
      setFeedback('Request recorded locally in demo mode (no cloud submission or email sent).');
    } else {
      try {
        await createPrivacyRequestFs(record);
        setFeedback(
          `Request ${id} logged for manual review. Acknowledgement target: 48 hrs · Resolution target: 30 days.`
        );
      } catch {
        setErrMsg('Could not submit request. Check your connection and email verification.');
        return;
      }
    }
    setSubject('');
    setDetails('');
    setNomineeName('');
    setNomineeContact('');
  };

  const renderPurposeRow = (def: (typeof DATA_PURPOSE_REGISTRY)[number]) => {
    const snap = consentState.find((s) => s.purposeId === def.id);
    const granted = Boolean(snap?.granted);
    const busy = savingPurpose === def.id;
    return (
      <div key={def.id} className="flex flex-wrap items-start justify-between gap-4 py-3.5 text-sm">
        <div className="max-w-2xl space-y-1">
          <p className="font-semibold text-[var(--ink)]">
            {formatConsentPurposeLabel(def.id)}{' '}
            <span className="text-xs font-normal text-[var(--muted)]">
              ({def.isMandatoryForCoreService ? 'Required for core service' : 'Optional'})
            </span>
          </p>
          <p className="text-xs leading-relaxed text-[var(--muted)]">{def.plainSummary}</p>
          <p className="text-[11px] text-[var(--muted)]">
            Retention: {def.retentionLabel} · External/cross-border processing:{' '}
            {def.crossBorderTransfer ? 'Yes (cloud/API processors)' : 'No / India-hosted'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {def.consentRequired ? (
            <>
              <button
                type="button"
                aria-pressed={granted}
                disabled={busy || consentLoading}
                onClick={() => void handleToggleConsent(def.id, true)}
                className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                  granted
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'border border-[var(--line)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
                }`}
              >
                Allow
              </button>
              <button
                type="button"
                aria-pressed={!granted}
                disabled={busy || consentLoading}
                onClick={() => void handleToggleConsent(def.id, false)}
                className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                  !granted
                    ? 'bg-[var(--ink)] text-[var(--surface)]'
                    : 'border border-[var(--line)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
                }`}
              >
                Withdraw
              </button>
            </>
          ) : (
            <span className="inline-flex min-h-[40px] items-center gap-1.5 text-xs text-[var(--muted)]">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Operational
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Privacy, consent &amp; data rights</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Privacy notice <span className="font-mono-data">{PRIVACY_NOTICE_VERSION}</span> · Terms version{' '}
            <span className="font-mono-data">{TERMS_VERSION}</span> · Separate, unbundled choices.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openPolicyViewer('privacy')}
            className="flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
            <span>Read draft policies</span>
          </button>
          {((role === 'USER' && currentUserProfile) || (role === 'SERVICE_PROFESSIONAL' && currentProProfile)) && (
            <button
              type="button"
              onClick={handleDownloadExport}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
              <span>Export JSON summary</span>
            </button>
          )}
        </div>
      </div>

      {isSandboxMode && (
        <p className="rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200" role="status">
          Demo mode: your privacy choices and history below are saved separately in your browser so you can test the full workflow without touching live cloud records.
        </p>
      )}

      {consentLoading && (
        <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-xs text-[var(--muted)]" role="status">
          Loading your recorded consent preferences...
        </p>
      )}

      {consentError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <span>Could not sync your cloud consent records: {consentError}</span>
          <button
            type="button"
            onClick={retryConsentSync}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-400 px-3 font-semibold cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {feedback && (
        <p className="rounded-xl bg-[var(--surface)] border border-[var(--line)] px-4 py-3 text-xs font-medium text-[var(--success)]" role="status">
          {feedback}
        </p>
      )}
      {errMsg && (
        <p className="rounded-xl bg-[var(--danger)]/10 border border-[var(--danger)]/30 px-4 py-3 text-xs font-medium text-[var(--danger)]" role="alert">
          {errMsg}
        </p>
      )}

      {/* Age Policy & Grievance Officer Disclosure */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-xs text-[var(--muted)]">
        <div className="flex items-center gap-2 text-[var(--ink)] font-semibold text-sm">
          <ShieldCheck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
          <span>Marketplace disclosure, age eligibility &amp; grievance contact</span>
        </div>
        <p>{PLATFORM_AGE_POLICY.statement} {PLATFORM_AGE_POLICY.childDataRule}</p>
        <div className="grid gap-3 border-t border-[var(--line)] pt-3 sm:grid-cols-2">
          <div>
            <p className="font-semibold text-[var(--ink)]">Grievance Officer (E-Commerce Rules)</p>
            <p>{noticeMeta?.grievanceOfficer.name || GRIEVANCE_DISCLOSURE.grievanceOfficerRole}</p>
            <p className="font-mono-data">{noticeMeta?.grievanceOfficer.email || 'Pending appointment before public launch'}</p>
          </div>
          <div>
            <p className="font-semibold text-[var(--ink)]">Target response windows</p>
            <p>Acknowledge within {GRIEVANCE_DISCLOSURE.acknowledgementSlaHours} hours · Resolve within {GRIEVANCE_DISCLOSURE.resolutionSlaDays} days</p>
            <p>{GRIEVANCE_DISCLOSURE.darkPatternsNote}</p>
          </div>
        </div>
      </section>

      {/* Optional Permissions */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-bold text-[var(--ink)]">Optional features (your choice)</h2>
          <p className="text-xs text-[var(--muted)]">
            Every optional permission is OFF by default and separate from accepting the Terms of Service. You can allow or withdraw anytime.
          </p>
        </div>
        <div className="divide-y divide-[var(--line)]">
          {optionalPurposes.map(renderPurposeRow)}
        </div>
      </section>

      {/* Required Core Processing & Terms */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Required for core service</h2>
            <p className="text-xs text-[var(--muted)]">
              Essential processing needed to run accounts, bookings, and safety records.
            </p>
          </div>
          <span className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)]">
            Terms {TERMS_VERSION}:{' '}
            {termsStatus === 'ACCEPTED'
              ? 'Accepted'
              : termsStatus === 'UPDATE_REQUIRED'
                ? 'Update pending'
                : termsStatus === 'LOADING'
                  ? 'Checking...'
                  : termsStatus === 'ERROR'
                    ? 'Unavailable'
                    : 'Not yet recorded'}
          </span>
        </div>
        <div className="divide-y divide-[var(--line)]">
          {requiredPurposes.map(renderPurposeRow)}
        </div>
      </section>

      {/* Consent & Acceptance History */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--ink)]">
            <History className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
            <span>Consent &amp; policy history ({consentRecords.length})</span>
          </h2>
        </div>
        {consentRecords.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            No consent or Terms records have been saved yet for this account. Optional AI assistance stays OFF until you enable it.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {consentRecords.slice(0, 20).map((rec) => {
              const active = rec.granted && !rec.withdrawnAt;
              return (
                <li key={rec.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-[var(--ink)]">
                      {formatConsentPurposeLabel(rec.purposeId)}
                    </p>
                    <p className="text-[var(--muted)]">
                      Version <span className="font-mono-data">{rec.noticeVersion}</span> ·{' '}
                      {SOURCE_LABELS[rec.source] || rec.source}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`font-semibold ${
                        active ? 'text-[var(--success)]' : 'text-[var(--muted)]'
                      }`}
                    >
                      {active ? 'Allowed / Accepted' : 'Withdrawn'}
                    </span>
                    <span className="font-mono-data text-[11px] text-[var(--muted)]">
                      {formatIstTimestamp(rec.recordedAt)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Erasure Eligibility Pre-Check */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[var(--ink)]">Account erasure &amp; retention check</h2>
          <button
            type="button"
            onClick={() => openPolicyViewer('data-rights')}
            className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
          >
            Read Data Rights draft
          </button>
        </div>
        <p className="text-[var(--muted)]">
          Current eligibility:{' '}
          <strong className="text-[var(--ink)]">{erasureCheck.recommendedAction.replace(/_/g, ' ')}</strong>
        </p>
        {erasureCheck.blockingReasons.length > 0 ? (
          <ul className="list-disc pl-5 space-y-1 text-[var(--muted)]">
            {erasureCheck.blockingReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : (
          <p className="text-[var(--success)]">
            No active bookings, open disputes, or historical Repair Cards currently block a verified erasure request.
          </p>
        )}
        <p className="text-[11px] text-[var(--muted)]">
          Current capability: JSON export downloads a summary directly in your browser, and erasure requests are queued for manual review rather than instant automated cloud deletion.
        </p>
      </section>

      {/* Submit Rights / Grievance Request */}
      <form onSubmit={handleSubmitRequest} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[var(--ink)]">Submit a privacy or grievance request</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <select
            value={reqType}
            onChange={(e) => setReqType(e.target.value as PrivacyRequestType)}
            aria-label="Request type"
            className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
          >
            {(Object.keys(REQUEST_TYPE_LABELS) as PrivacyRequestType[]).map((k) => (
              <option key={k} value={k}>
                {REQUEST_TYPE_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Brief subject (required)"
            maxLength={180}
            className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
          />
        </div>
        {reqType === 'NOMINATION' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={nomineeName}
              onChange={(e) => setNomineeName(e.target.value)}
              placeholder="Nominee full name"
              className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
            <input
              value={nomineeContact}
              onChange={(e) => setNomineeContact(e.target.value)}
              placeholder="Nominee email or phone"
              className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </div>
        )}
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="Describe your request clearly (do not paste Aadhaar, passwords, or payment numbers)..."
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm"
        />
        <button
          type="submit"
          className="min-h-[42px] rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
        >
          Submit request
        </button>
      </form>

      {/* Recorded Copy of User's Own Requests */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-[var(--ink)]">My recorded requests ({privacyRequests.length})</h2>
        {privacyRequests.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">No privacy or grievance requests recorded yet.</p>
        ) : (
          privacyRequests.map((item) => (
            <article key={item.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-mono-data font-semibold text-[var(--ink)]">
                  {item.id} · {REQUEST_TYPE_LABELS[item.requestType]}
                </span>
                <span className="font-semibold text-[var(--brand)]">{item.status.replace(/_/g, ' ')}</span>
              </div>
              <p className="text-sm font-medium text-[var(--ink)]">{item.subject}</p>
              {item.details && <p className="text-[var(--muted)]">{item.details}</p>}
              <p className="font-mono-data text-[11px] text-[var(--muted)]">
                Ack due: {formatIstTimestamp(item.acknowledgementDueAt)} · Resolution due: {formatIstTimestamp(item.resolutionDueAt)}
              </p>
              {item.responseNote && (
                <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-[var(--ink)]">
                  Response: {item.responseNote}
                </p>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
};
