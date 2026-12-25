import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageSquare,
  Paperclip,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { authorizedFetch } from '../lib/apiClient';
import {
  buildSupportMailto,
  SUPPORT_DISCLAIMERS,
  SUPPORT_EMAIL,
  SUPPORT_LINKEDIN_URL,
} from '../data/supportContacts';
import type {
  ComplaintCategory,
  ComplaintRecord,
  ComplaintSeverity,
  ServiceRequestRecord,
} from '../types';

export const COMPLAINT_CATEGORY_LIST: ComplaintCategory[] = [
  'Service Not Completed',
  'Poor or Unsatisfactory Work',
  'Unexpected Charges',
  'Professional Did Not Arrive',
  'Customer Unavailable / Dispute',
  'Misconduct or Inappropriate Behaviour',
  'Damage to Property',
  'Payment Dispute',
  'Safety Concern',
  'Verification or Identity Concern',
  'Platform Technical Issue',
  'Other',
];

const SEVERITY_LIST: ComplaintSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

interface HelpSupportPanelProps {
  role: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  bookings?: ServiceRequestRecord[];
  defaultBookingId?: string;
  defaultRepairId?: string;
}

export const HelpSupportPanel: React.FC<HelpSupportPanelProps> = ({
  role,
  bookings = [],
  defaultBookingId = '',
  defaultRepairId = '',
}) => {
  const {
    complaints: contextComplaints,
    raiseComplaint,
    respondToComplaint,
    isSandboxMode,
    currentUserProfile,
    currentProProfile,
  } = useDurusto();

  const [selectedBookingId, setSelectedBookingId] = useState(defaultBookingId);
  const [category, setCategory] = useState<ComplaintCategory>('Service Not Completed');
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [severity, setSeverity] = useState<ComplaintSeverity>('MEDIUM');
  const [preferredContactMethod, setPreferredContactMethod] = useState<'IN_APP' | 'EMAIL' | 'PHONE'>('IN_APP');
  const [consentGiven, setConsentGiven] = useState(false);
  const [evidenceFileName, setEvidenceFileName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedConfirmation, setSubmittedConfirmation] = useState<ComplaintRecord | null>(null);

  const [serverComplaints, setServerComplaints] = useState<ComplaintRecord[] | null>(null);
  const [serverNotice, setServerNotice] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const [actionFeedback, setActionFeedback] = useState<Record<string, string>>({});

  useEffect(() => {
    if (defaultBookingId) setSelectedBookingId(defaultBookingId);
  }, [defaultBookingId]);

  const selectedBooking = bookings.find((b) => b.id === selectedBookingId);
  const resolvedRepairId = selectedBooking?.repairId || defaultRepairId || 'GENERAL';

  const loadServerComplaints = async () => {
    if (isSandboxMode) return;
    try {
      const res = await authorizedFetch('/api/complaints');
      if (!res.ok) {
        if (res.status === 503) {
          setServerNotice('Live server complaint API is currently awaiting Firestore Admin IAM; displaying account-scoped records.');
        }
        return;
      }
      const data = (await res.json()) as { complaints?: ComplaintRecord[] };
      if (Array.isArray(data.complaints)) {
        setServerComplaints(data.complaints);
        setServerNotice('');
      }
    } catch {
      // Keep context complaints visible if offline
    }
  };

  useEffect(() => {
    loadServerComplaints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSandboxMode]);

  const displayedComplaints: ComplaintRecord[] = (() => {
    if (!isSandboxMode && serverComplaints !== null) return serverComplaints;
    if (role === 'SERVICE_PROFESSIONAL' && currentProProfile) {
      return contextComplaints.filter(
        (c) => c.againstProId === currentProProfile.uid || c.raisedBy === currentProProfile.uid
      );
    }
    if (role === 'USER' && currentUserProfile) {
      return contextComplaints.filter((c) => c.raisedBy === currentUserProfile.uid);
    }
    return contextComplaints;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    if (!consentGiven) {
      setSubmitError('Please confirm the consent checkbox before submitting your complaint.');
      return;
    }
    if (subject.trim().length < 4) {
      setSubmitError('Please enter a short subject (at least 4 characters).');
      return;
    }
    if (details.trim().length < 10) {
      setSubmitError('Please describe the issue clearly (at least 10 characters).');
      return;
    }

    setSubmitting(true);
    try {
      if (!isSandboxMode) {
        const res = await authorizedFetch('/api/complaints', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId: selectedBooking?.id || 'general',
            repairId: resolvedRepairId,
            category,
            subject: subject.trim(),
            details: details.trim(),
            severity,
            preferredContactMethod,
            consentGiven: true,
            evidence: evidenceFileName
              ? [
                  {
                    fileName: evidenceFileName,
                    mediaType: /\.(mp4|mov|webm)$/i.test(evidenceFileName)
                      ? 'video'
                      : /\.(pdf|txt|doc|docx)$/i.test(evidenceFileName)
                        ? 'document'
                        : 'image',
                    note: 'Metadata reference attached during complaint submission',
                  },
                ]
              : undefined,
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          message?: string;
          error?: string;
          complaint?: ComplaintRecord;
        };
        if (res.ok && payload.complaint) {
          setSubmittedConfirmation(payload.complaint);
          setSubject('');
          setDetails('');
          setEvidenceFileName('');
          setConsentGiven(false);
          loadServerComplaints();
          return;
        }
        setSubmitError(payload.message || payload.error || 'Could not submit complaint right now.');
        return;
      }

      // Sandbox Demo Mode (clearly labeled)
      const cmp = raiseComplaint({
        requestId: selectedBooking?.id || 'general',
        repairId: resolvedRepairId,
        againstProId: selectedBooking?.assignedProId || 'demo_pro_ramesh',
        againstProName: selectedBooking?.assignedProName || 'Service Professional',
        reason: `${category}: ${subject.trim()}`,
        details: details.trim(),
      });
      setSubmittedConfirmation({
        ...cmp,
        category,
        subject: subject.trim(),
        severity,
        preferredContactMethod,
        consentGiven: true,
        priorityReview: severity === 'HIGH' || severity === 'CRITICAL' || category === 'Safety Concern',
        nextExpectedAction:
          severity === 'HIGH' || severity === 'CRITICAL' || category === 'Safety Concern'
            ? 'Flagged for priority review (Sandbox Demo). No automated account penalty applied.'
            : 'Recorded in Sandbox Demo mode for evidence-based review.',
      });
      setSubject('');
      setDetails('');
      setEvidenceFileName('');
      setConsentGiven(false);
    } catch {
      setSubmitError('Network error while submitting complaint. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (cmp: ComplaintRecord) => {
    const text = (replyDrafts[cmp.id] || '').trim();
    if (!text) return;
    if (!isSandboxMode) {
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(cmp.id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text }),
      });
      if (res.ok) {
        setReplyDrafts((prev) => ({ ...prev, [cmp.id]: '' }));
        setActionFeedback((prev) => ({ ...prev, [cmp.id]: 'Response recorded in complaint timeline.' }));
        loadServerComplaints();
      } else if (res.status === 503) {
        setActionFeedback((prev) => ({
          ...prev,
          [cmp.id]: 'Complaint service is temporarily unavailable while server Admin IAM is unconfigured.',
        }));
      } else {
        setActionFeedback((prev) => ({
          ...prev,
          [cmp.id]: `Could not submit response right now (HTTP ${res.status}).`,
        }));
      }
      return;
    }
    respondToComplaint(cmp.id, text);
    setReplyDrafts((prev) => ({ ...prev, [cmp.id]: '' }));
    setActionFeedback((prev) => ({ ...prev, [cmp.id]: 'Response recorded (Sandbox Demo).' }));
  };

  const handleAppeal = async (cmp: ComplaintRecord) => {
    const reason = (appealDrafts[cmp.id] || '').trim();
    if (reason.length < 5) {
      setActionFeedback((prev) => ({ ...prev, [cmp.id]: 'Enter at least 5 characters explaining your appeal.' }));
      return;
    }
    if (!isSandboxMode) {
      const res = await authorizedFetch(`/api/complaints/${encodeURIComponent(cmp.id)}/appeal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) {
        setAppealDrafts((prev) => ({ ...prev, [cmp.id]: '' }));
        setActionFeedback((prev) => ({ ...prev, [cmp.id]: 'Appeal submitted for secondary review.' }));
        loadServerComplaints();
      } else {
        const d = (await res.json().catch(() => ({}))) as { message?: string };
        setActionFeedback((prev) => ({ ...prev, [cmp.id]: d.message || 'Appeal could not be submitted.' }));
      }
      return;
    }
    setActionFeedback((prev) => ({ ...prev, [cmp.id]: 'Appeal recorded locally (Sandbox Demo).' }));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Help &amp; Support</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Raise a complaint, track fair evidence-based dispute reviews, or reach official DURUSTO support channels.
        </p>
      </div>

      {/* Official Support Contacts Card */}
      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[var(--ink)]">Official support channels</h2>
          <span className="text-xs font-medium text-[var(--brand)]">In-app record is authoritative</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <a
            href={buildSupportMailto({ bookingId: resolvedRepairId !== 'GENERAL' ? resolvedRepairId : undefined, complaintId: submittedConfirmation?.id })}
            className="flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5 hover:border-[var(--brand)]"
          >
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-[var(--ink)]">Support Email</p>
              <p className="font-mono-data break-all text-[var(--brand)]">{SUPPORT_EMAIL}</p>
              <p className="mt-1 text-[var(--muted)]">Opens email draft with safe non-PII subject only.</p>
            </div>
          </a>
          <a
            href={SUPPORT_LINKEDIN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3.5 hover:border-[var(--brand)]"
          >
            <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-[var(--ink)]">Official LinkedIn</p>
              <p className="text-[var(--brand)]">DURUSTO Leadership Profile</p>
              <p className="mt-1 text-[var(--muted)]">General inquiries only — not for emergencies.</p>
            </div>
          </a>
        </div>
        <ul className="space-y-1 border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
          <li>• {SUPPORT_DISCLAIMERS.additionalChannelOnly}</li>
          <li>• {SUPPORT_DISCLAIMERS.emailBoundary}</li>
          <li>• {SUPPORT_DISCLAIMERS.linkedinBoundary}</li>
          <li>• {SUPPORT_DISCLAIMERS.noSlaGuarantee}</li>
        </ul>
      </section>

      {/* Submission Confirmation Card */}
      {submittedConfirmation && (
        <section className="rounded-2xl border border-[var(--success)]/40 bg-[var(--surface)] p-5 space-y-2 text-sm">
          <div className="flex items-center gap-2 text-[var(--success)] font-semibold">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            <span>Complaint submitted — Official Reference Created</span>
          </div>
          <p className="font-mono-data text-base font-bold text-[var(--ink)]">
            Complaint ID: {submittedConfirmation.id}
          </p>
          <p className="text-xs text-[var(--muted)]">
            Booking Ref: <span className="font-mono-data text-[var(--ink)]">{submittedConfirmation.repairId}</span>
            {submittedConfirmation.category ? ` · Category: ${submittedConfirmation.category}` : ''}
            {submittedConfirmation.severity ? ` · Severity: ${submittedConfirmation.severity}` : ''}
          </p>
          {submittedConfirmation.nextExpectedAction && (
            <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
              {submittedConfirmation.nextExpectedAction}
            </p>
          )}
          <div className="flex flex-wrap gap-3 pt-1 text-xs">
            <a
              href={buildSupportMailto({
                bookingId: submittedConfirmation.repairId,
                complaintId: submittedConfirmation.id,
              })}
              className="inline-flex items-center gap-1.5 font-semibold text-[var(--brand)] underline"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Email support with this ID
            </a>
            <a
              href={SUPPORT_LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[var(--muted)] underline"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              LinkedIn contact
            </a>
          </div>
        </section>
      )}

      {/* Raise a Complaint Form */}
      {role !== 'ADMIN' && (
        <form onSubmit={handleSubmit} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-[var(--ink)]">Raise a Complaint</h2>
            <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)]">
              <Scale className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
              Fair review — never auto-bans professionals
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="font-medium text-[var(--ink)]">Booking Reference</span>
              <select
                value={selectedBookingId}
                onChange={(e) => setSelectedBookingId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              >
                <option value="">
                  {defaultRepairId ? `Booking ${defaultRepairId}` : 'General / Platform Issue'}
                </option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.repairId} — {b.subcategory || b.categoryId} ({b.status.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="font-medium text-[var(--ink)]">Complaint Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ComplaintCategory)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              >
                {COMPLAINT_CATEGORY_LIST.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="font-medium text-[var(--ink)]">Severity</span>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as ComplaintSeverity)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              >
                {SEVERITY_LIST.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}{sev === 'CRITICAL' || sev === 'HIGH' ? ' (Prioritized for review)' : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="font-medium text-[var(--ink)]">Preferred Contact Method</span>
              <select
                value={preferredContactMethod}
                onChange={(e) => setPreferredContactMethod(e.target.value as 'IN_APP' | 'EMAIL' | 'PHONE')}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              >
                <option value="IN_APP">In-App Tracking (Recommended)</option>
                <option value="EMAIL">Registered Email</option>
                <option value="PHONE">Phone Follow-up</option>
              </select>
            </label>
          </div>

          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">Subject</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Short summary of the concern"
              className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">Detailed Description</span>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={4}
              placeholder="Explain what happened, dates/times, agreed amounts, and any safety concern clearly..."
              className="mt-1 w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--line)] px-3.5 font-medium text-[var(--ink)] hover:border-[var(--brand)]">
              <Paperclip className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
              <span>
                {evidenceFileName
                  ? `Reference selected: ${evidenceFileName}`
                  : 'Attach evidence filename reference (not uploaded)'}
              </span>
              <input
                type="file"
                accept="image/*,video/*,.pdf"
                className="sr-only"
                onChange={(e) => setEvidenceFileName(e.target.files?.[0]?.name || '')}
              />
            </label>
            <span className="text-[var(--muted)]">
              Records filename metadata only—file bytes are not uploaded to cloud storage. Never attach identity documents or verification codes.
            </span>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-[var(--ink)]">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I confirm this report is factual and consent to DURUSTO sharing relevant non-private booking details with the assigned participant for fair dispute resolution.
            </span>
          </label>

          {submitError && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--danger)]">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {submitError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] rounded-xl bg-[var(--brand)] px-6 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Submitting complaint...' : 'Submit official complaint'}
          </button>
        </form>
      )}

      {serverNotice && (
        <p className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">
          {serverNotice}
        </p>
      )}

      {/* Participant Complaint Tracker */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-[var(--ink)]">
          {role === 'ADMIN' ? 'All Complaints Snapshot' : 'Your Tracked Complaints'} ({displayedComplaints.length})
        </h2>
        {displayedComplaints.length === 0 ? (
          <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">
            No complaints recorded for this account yet.
          </p>
        ) : (
          displayedComplaints.map((c) => (
            <article key={c.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="font-mono-data font-bold text-[var(--ink)]">{c.id}</span>
                  <span className="mx-2 text-[var(--muted)]">·</span>
                  <span className="font-mono-data text-xs text-[var(--muted)]">{c.repairId}</span>
                  {c.priorityReview && (
                    <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--danger)]">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Priority Review
                    </span>
                  )}
                </div>
                <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--brand)]">
                  {c.status.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="space-y-1">
                <p className="font-semibold text-[var(--ink)]">{c.subject || c.reason}</p>
                {c.category && (
                  <p className="text-xs text-[var(--muted)]">
                    Category: {c.category} {c.severity ? `· Severity: ${c.severity}` : ''}
                  </p>
                )}
                <p className="text-xs text-[var(--muted)]">{c.details}</p>
              </div>

              {c.nextExpectedAction && (
                <div className="flex items-start gap-2 rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <span>{c.nextExpectedAction}</span>
                </div>
              )}

              {c.proResponse && (
                <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
                  <strong>Professional response:</strong> {c.proResponse}
                </p>
              )}

              {c.resolutionNote && (
                <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
                  <strong>Resolution decision:</strong> {c.resolutionNote}
                </p>
              )}

              {c.rejectionReason && (
                <p className="rounded-lg bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--ink)]">
                  <strong>Rejection reason:</strong> {c.rejectionReason}
                </p>
              )}

              {role !== 'ADMIN' && c.status !== 'CLOSED' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <input
                    value={replyDrafts[c.id] || ''}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    placeholder="Add a factual response or requested information..."
                    className="min-h-[38px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleReply(c)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3.5 text-xs font-semibold text-[var(--surface)] cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> Respond
                  </button>
                </div>
              )}

              {role !== 'ADMIN' && (c.status === 'RESOLVED' || c.status === 'REJECTED') && (
                <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-2">
                  <input
                    value={appealDrafts[c.id] || ''}
                    onChange={(e) => setAppealDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                    placeholder="Disagree with outcome? Enter appeal reason..."
                    className="min-h-[38px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleAppeal(c)}
                    className="min-h-[38px] rounded-lg border border-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand)] cursor-pointer"
                  >
                    Appeal Decision
                  </button>
                </div>
              )}

              {actionFeedback[c.id] && (
                <p className="text-xs text-[var(--brand)]">{actionFeedback[c.id]}</p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-2 text-[11px] text-[var(--muted)]">
                <span>
                  Updated {new Date(c.updatedAt).toLocaleString()}
                  {typeof c.evidenceCount === 'number' && c.evidenceCount > 0
                    ? ` · ${c.evidenceCount} evidence item(s)`
                    : ''}
                </span>
                <a
                  href={buildSupportMailto({ bookingId: c.repairId, complaintId: c.id })}
                  className="font-semibold text-[var(--brand)] hover:underline"
                >
                  Email support ({c.id})
                </a>
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  );
};
