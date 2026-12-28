import React, { useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Mail,
  MessageSquarePlus,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import {
  LINKEDIN_READY_MESSAGE,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_DISCLAIMERS,
  SUPPORT_EMAIL,
  SUPPORT_EXPECTATION_NOTE,
  SUPPORT_LINKEDIN_URL,
  SUPPORT_STAGE_NOTE,
  buildSupportEmailDraft,
  type SupportEnquiryCategory,
} from '../data/supportContacts';

interface ContactUsSectionProps {
  /** Compact spacing when embedded inside HelpCentre or a modal. */
  compact?: boolean;
  /** Hide section heading when the parent modal already supplies the title. */
  hideHeader?: boolean;
  /** Pre-fill booking reference when launched from a booking or complaint panel. */
  defaultBookingId?: string;
  /** Pre-fill complaint reference when a complaint has just been created. */
  defaultComplaintId?: string;
  /** Optional callback invoked before opening another modal/route so parent modals close cleanly. */
  onNavigateAway?: () => void;
  /** Optional callback when already inside HelpSupportPanel to jump to the complaint form. */
  onJumpToComplaintForm?: () => void;
  /** Optional callback when already inside HelpSupportPanel to jump to tracked complaints. */
  onJumpToComplaintTracker?: () => void;
}

const DRAFT_CATEGORIES: SupportEnquiryCategory[] = ['GENERAL', 'FEEDBACK', 'COMPLAINT'];

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const ContactUsSection: React.FC<ContactUsSectionProps> = ({
  compact = false,
  hideHeader = false,
  defaultBookingId,
  defaultComplaintId,
  onNavigateAway,
  onJumpToComplaintForm,
  onJumpToComplaintTracker,
}) => {
  const {
    activeRole,
    openFeedbackModal,
    openOfficialSupport,
    openPolicyViewer,
  } = useDurusto();

  const [selectedEmailCategory, setSelectedEmailCategory] =
    useState<SupportEnquiryCategory>(defaultComplaintId ? 'COMPLAINT' : 'GENERAL');
  const [emailCopied, setEmailCopied] = useState(false);
  const [linkedInCopied, setLinkedInCopied] = useState(false);
  const [copyWarning, setCopyWarning] = useState<string | null>(null);

  const accountType: 'Customer' | 'Service Professional' | 'Guest' =
    activeRole === 'SERVICE_PROFESSIONAL'
      ? 'Service Professional'
      : activeRole === 'USER'
        ? 'Customer'
        : 'Guest';

  const activeDraft = buildSupportEmailDraft({
    category: selectedEmailCategory,
    accountType,
    bookingId: defaultBookingId,
    complaintId: defaultComplaintId,
  });

  const handleCopyEmail = async () => {
    setCopyWarning(null);
    const ok = await copyTextWithFallback(SUPPORT_EMAIL);
    if (ok) {
      setEmailCopied(true);
      window.setTimeout(() => setEmailCopied(false), 2600);
    } else {
      setCopyWarning(`Copy blocked by browser. Please copy manually: ${SUPPORT_EMAIL}`);
    }
  };

  const handleCopyLinkedIn = async () => {
    setCopyWarning(null);
    const ok = await copyTextWithFallback(LINKEDIN_READY_MESSAGE);
    if (ok) {
      setLinkedInCopied(true);
      window.setTimeout(() => setLinkedInCopied(false), 2600);
    } else {
      setCopyWarning('Copy blocked by browser. Select and copy the message text manually.');
    }
  };

  const runAfterClose = (fn: () => void) => {
    if (onNavigateAway) {
      onNavigateAway();
      window.requestAnimationFrame(fn);
    } else {
      fn();
    }
  };

  return (
    <section
      aria-labelledby={hideHeader ? undefined : 'contact-us-heading'}
      aria-label={hideHeader ? 'Contact Us' : undefined}
      className={compact ? 'space-y-3.5' : 'space-y-5'}
    >
      {/* Header */}
      {!hideHeader && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="contact-us-heading"
              className="font-display text-lg font-bold tracking-tight text-[var(--ink)] sm:text-xl"
            >
              Contact Us
            </h2>
            <span className="text-xs font-medium text-[var(--brand)]">
              Official DURUSTO Channels
            </span>
          </div>
          <p className="text-sm text-[var(--muted)]">
            We&apos;re here to listen, help and make your DURUSTO experience better.
          </p>
        </div>
      )}

      {/* Honest Support Expectation Notice */}
      <div className={`rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] ${compact ? 'p-3' : 'p-4'} text-xs leading-relaxed`}>
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]"
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-semibold text-[var(--ink)]">{SUPPORT_EXPECTATION_NOTE}</p>
            <p className="text-[var(--muted)]">{SUPPORT_STAGE_NOTE}</p>
          </div>
        </div>
      </div>

      {copyWarning && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100"
        >
          {copyWarning}
        </p>
      )}

      {/* Three Equal-Weight Contact Channels */}
      <div className={`grid ${compact ? 'gap-3' : 'gap-4'} md:grid-cols-3`}>
        {/* Card 1: Email Us */}
        <article className={`flex h-full flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <Mail className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">Email Us</h3>
                <p className="font-mono-data break-all text-xs text-[var(--brand)]">
                  {SUPPORT_EMAIL}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)]">
              Choose an enquiry type to prepare a pre-filled draft in your email app. Nothing is sent automatically.
            </p>

            {/* Category Draft Selector */}
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Choose email draft category"
            >
              {DRAFT_CATEGORIES.map((cat) => {
                const isSelected = selectedEmailCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedEmailCategory(cat)}
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--brand)]'
                    }`}
                  >
                    {SUPPORT_CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] leading-relaxed text-[var(--muted)]">
              {SUPPORT_DISCLAIMERS.emailBoundary}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <a
              href={activeDraft.mailtoUrl}
              data-testid="contact-email-draft-link"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] transition-opacity hover:opacity-90"
            >
              <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Draft {SUPPORT_CATEGORY_LABELS[selectedEmailCategory]}</span>
            </a>
            <button
              type="button"
              onClick={handleCopyEmail}
              data-testid="contact-copy-email"
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              {emailCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
                  <span className="text-[var(--brand)]">Email Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Email Address</span>
                </>
              )}
            </button>
          </div>
        </article>

        {/* Card 2: Connect on LinkedIn */}
        <article className={`flex h-full flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">
                  Connect on LinkedIn
                </h3>
                <p className="text-xs text-[var(--muted)]">Verified Official Profile</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)]">
              LinkedIn does not support universal pre-filled messages. Copy the ready message below and paste it into a direct message.
            </p>

            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5 font-sans text-[11px] leading-relaxed text-[var(--ink)]">
              {LINKEDIN_READY_MESSAGE}
            </pre>

            <p className="text-[11px] leading-relaxed text-[var(--muted)]">
              {SUPPORT_DISCLAIMERS.linkedinBoundary}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <a
              href={SUPPORT_LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="contact-linkedin-link"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] transition-opacity hover:opacity-90"
            >
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Open LinkedIn Profile</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLinkedIn}
              data-testid="contact-copy-linkedin"
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              {linkedInCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
                  <span className="text-[var(--brand)]">Message Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Message</span>
                </>
              )}
            </button>
          </div>
        </article>

        {/* Card 3: In-App Support */}
        <article className={`flex h-full flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">
                  In-App Support
                </h3>
                <p className="text-xs text-[var(--muted)]">Feedback &amp; Tracked Complaints</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)]">
              {activeRole
                ? 'Use product feedback for suggestions and UI notes. Use the official complaint system for trackable booking disputes or safety concerns.'
                : 'Anyone can share product feedback. To register or track a booking complaint, please sign in so your case stays linked to your account.'}
            </p>

            <p className="text-[11px] leading-relaxed text-[var(--muted)]">
              {SUPPORT_DISCLAIMERS.additionalChannelOnly}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              data-testid="contact-open-feedback"
              onClick={() => runAfterClose(openFeedbackModal)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] transition-opacity hover:opacity-90 cursor-pointer"
            >
              <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Send Feedback</span>
            </button>

            <button
              type="button"
              data-testid="contact-open-complaint"
              onClick={() =>
                onJumpToComplaintForm
                  ? onJumpToComplaintForm()
                  : runAfterClose(openOfficialSupport)
              }
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{activeRole ? 'Register a Complaint' : 'Grievance Policy'}</span>
            </button>

            {activeRole ? (
              <button
                type="button"
                data-testid="contact-track-complaint"
                onClick={() =>
                  onJumpToComplaintTracker
                    ? onJumpToComplaintTracker()
                    : runAfterClose(openOfficialSupport)
                }
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--muted)] transition-colors hover:border-[var(--brand)] hover:text-[var(--ink)] cursor-pointer"
              >
                <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Track Existing Complaint</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runAfterClose(() => openPolicyViewer('grievance'))}
                className="inline-flex min-h-[40px] w-full items-center justify-center text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
              >
                Learn how complaints are reviewed
              </button>
            )}
          </div>
        </article>
      </div>

      {/* Quick Category Email Draft Links */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-[11px] text-[var(--muted)]">
        <span>{SUPPORT_DISCLAIMERS.noSlaGuarantee}</span>
        <div className="flex flex-wrap items-center gap-3">
          {DRAFT_CATEGORIES.map((cat) => (
            <a
              key={cat}
              href={
                buildSupportEmailDraft({
                  category: cat,
                  accountType,
                  bookingId: defaultBookingId,
                  complaintId: defaultComplaintId,
                }).mailtoUrl
              }
              className="font-medium text-[var(--brand)] hover:underline"
            >
              Email: {SUPPORT_CATEGORY_LABELS[cat]}
            </a>
          ))}
        </div>
      </div>
    </section>
  );
};
