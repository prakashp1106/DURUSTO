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
import { tf, tr, type TranslationKey } from '../data/i18n';
import {
  LINKEDIN_READY_MESSAGE,
  SUPPORT_EMAIL,
  SUPPORT_LINKEDIN_URL,
  buildSupportEmailDraft,
  type SupportEnquiryCategory,
} from '../data/supportContacts';

const CONTACT_CAT_KEYS: Record<SupportEnquiryCategory, TranslationKey> = {
  GENERAL: 'ctCatGeneral',
  FEEDBACK: 'ctCatFeedback',
  COMPLAINT: 'ctCatComplaint',
};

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
    lang,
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
      setCopyWarning(tf(lang, 'ctCopyBlockedEmail', { email: SUPPORT_EMAIL }));
    }
  };

  const handleCopyLinkedIn = async () => {
    setCopyWarning(null);
    const ok = await copyTextWithFallback(LINKEDIN_READY_MESSAGE);
    if (ok) {
      setLinkedInCopied(true);
      window.setTimeout(() => setLinkedInCopied(false), 2600);
    } else {
      setCopyWarning(tr(lang, 'ctCopyBlockedMsg'));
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
      aria-label={hideHeader ? tr(lang, 'contactUs') : undefined}
      className={`min-w-0 ${compact ? 'space-y-3.5' : 'space-y-5'}`}
    >
      {/* Header */}
      {!hideHeader && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="contact-us-heading"
              className="font-display text-lg font-bold tracking-tight text-[var(--ink)] sm:text-xl"
            >
              {tr(lang, 'contactUs')}
            </h2>
            <span className="text-xs font-medium text-[var(--brand)]">
              {tr(lang, 'ctOfficialChannels')}
            </span>
          </div>
          <p className="text-sm text-[var(--muted)]">{tr(lang, 'ctSubtitle')}</p>
        </div>
      )}

      {/* Honest Support Expectation Notice */}
      <div className={`min-w-0 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] ${compact ? 'p-3' : 'p-4'} text-xs leading-relaxed`}>
        <div className="flex min-w-0 items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctExpectationNote')}
            </p>
            <p className="text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctStageNote')}
            </p>
          </div>
        </div>
      </div>

      {copyWarning && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100 [overflow-wrap:anywhere]"
        >
          {copyWarning}
        </p>
      )}

      {/* Three Equal-Weight Contact Channels */}
      <div className={`grid grid-cols-1 ${compact ? 'gap-3' : 'gap-4'} md:grid-cols-[repeat(3,minmax(0,1fr))] [&>*]:min-w-0`}>
        {/* Card 1: Email Us */}
        <article className={`flex h-full min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="min-w-0 space-y-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <Mail className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">
                  {tr(lang, 'ctEmailTitle')}
                </h3>
                <p className="font-mono-data break-all text-xs text-[var(--brand)]">
                  {SUPPORT_EMAIL}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctEmailDesc')}
            </p>

            {/* Category Draft Selector */}
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={tr(lang, 'ctEmailTitle')}
            >
              {DRAFT_CATEGORIES.map((cat) => {
                const isSelected = selectedEmailCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedEmailCategory(cat)}
                    className={`min-h-[36px] max-w-full rounded-lg border px-2.5 text-xs font-medium leading-snug transition-colors [overflow-wrap:anywhere] cursor-pointer ${
                      isSelected
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--brand)]'
                    }`}
                  >
                    {tr(lang, CONTACT_CAT_KEYS[cat])}
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctEmailBoundary')}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <a
              href={activeDraft.mailtoUrl}
              data-testid="contact-email-draft-link"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--brand-ink)] transition-opacity hover:opacity-90 [overflow-wrap:anywhere]"
            >
              <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tf(lang, 'ctEmailDraftBtn', { category: tr(lang, CONTACT_CAT_KEYS[selectedEmailCategory]) })}</span>
            </a>
            <button
              type="button"
              onClick={handleCopyEmail}
              data-testid="contact-copy-email"
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--ink)] transition-colors hover:border-[var(--brand)] [overflow-wrap:anywhere] cursor-pointer"
            >
              {emailCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <span className="text-[var(--brand)]">{tr(lang, 'ctEmailCopied')}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tr(lang, 'ctEmailCopyBtn')}</span>
                </>
              )}
            </button>
          </div>
        </article>

        {/* Card 2: Connect on LinkedIn */}
        <article className={`flex h-full min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="min-w-0 space-y-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">
                  {tr(lang, 'ctLinkedInTitle')}
                </h3>
                <p className="text-xs text-[var(--muted)]">{tr(lang, 'ctLinkedInSubtitle')}</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctLinkedInDesc')}
            </p>

            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5 font-sans text-[11px] leading-relaxed text-[var(--ink)]">
              {LINKEDIN_READY_MESSAGE}
            </pre>

            <p className="text-[11px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctLinkedInBoundary')}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <a
              href={SUPPORT_LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="contact-linkedin-link"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--brand-ink)] transition-opacity hover:opacity-90 [overflow-wrap:anywhere]"
            >
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tr(lang, 'ctLinkedInOpenBtn')}</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLinkedIn}
              data-testid="contact-copy-linkedin"
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--ink)] transition-colors hover:border-[var(--brand)] [overflow-wrap:anywhere] cursor-pointer"
            >
              {linkedInCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <span className="text-[var(--brand)]">{tr(lang, 'ctMessageCopied')}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tr(lang, 'ctCopyMessageBtn')}</span>
                </>
              )}
            </button>
          </div>
        </article>

        {/* Card 3: In-App Support */}
        <article className={`flex h-full min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] ${compact ? 'p-4' : 'p-4 sm:p-5'}`}>
          <div className="min-w-0 space-y-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold text-[var(--ink)]">
                  {tr(lang, 'ctInAppTitle')}
                </h3>
                <p className="text-xs text-[var(--muted)]">{tr(lang, 'ctInAppSubtitle')}</p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {activeRole ? tr(lang, 'ctInAppDescAuth') : tr(lang, 'ctInAppDescGuest')}
            </p>

            <p className="text-[11px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctAdditionalOnly')}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              data-testid="contact-open-feedback"
              onClick={() => runAfterClose(openFeedbackModal)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--brand-ink)] transition-opacity hover:opacity-90 [overflow-wrap:anywhere] cursor-pointer"
            >
              <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tr(lang, 'sendFeedback')}</span>
            </button>

            <button
              type="button"
              data-testid="contact-open-complaint"
              onClick={() =>
                onJumpToComplaintForm
                  ? onJumpToComplaintForm()
                  : runAfterClose(openOfficialSupport)
              }
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--ink)] transition-colors hover:border-[var(--brand)] [overflow-wrap:anywhere] cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{activeRole ? tr(lang, 'ctRegisterComplaint') : tr(lang, 'helpCardComplaintBtnGuest')}</span>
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
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-center text-xs font-semibold leading-snug text-[var(--muted)] transition-colors hover:border-[var(--brand)] hover:text-[var(--ink)] [overflow-wrap:anywhere] cursor-pointer"
              >
                <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tr(lang, 'ctTrackComplaint')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runAfterClose(() => openPolicyViewer('grievance'))}
                className="inline-flex min-h-[40px] w-full items-center justify-center text-center text-xs font-medium text-[var(--brand)] hover:underline [overflow-wrap:anywhere] cursor-pointer"
              >
                {tr(lang, 'ctLearnReview')}
              </button>
            )}
          </div>
        </article>
      </div>

      {/* Quick Category Email Draft Links */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-[11px] text-[var(--muted)]">
        <span className="[overflow-wrap:anywhere]">{tr(lang, 'ctNoSlaNote')}</span>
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
              {tf(lang, 'ctEmailQuickPrefix', { category: tr(lang, CONTACT_CAT_KEYS[cat]) })}
            </a>
          ))}
        </div>
      </div>
    </section>
  );
};
