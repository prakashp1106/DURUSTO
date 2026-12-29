import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Mail, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { Button, Dialog, FormField, Input, Select, StatusBadge, Textarea } from './ui';
import { AssistedFieldHeader } from './VoiceAssistControls';
import { useDurusto } from '../context/DurustoContext';
import { tf, tr, type TranslationKey } from '../data/i18n';
import type { ProductFeedbackCategory } from '../types';

const FEEDBACK_CATEGORIES: Array<{ value: ProductFeedbackCategory; key: TranslationKey }> = [
  { value: 'GENERAL', key: 'fbCatGeneral' },
  { value: 'FEATURE_IDEA', key: 'fbCatIdea' },
  { value: 'BUG_OR_UI', key: 'fbCatBug' },
  { value: 'ACCESSIBILITY', key: 'fbCatAccessibility' },
  { value: 'HELP_OR_POLICY', key: 'fbCatHelpPolicy' },
];

/**
 * Separate Product Feedback modal (writes to `productFeedback` in live mode or
 * `durusto_demo_feedback_v1` in Demo/visitor mode).
 *
 * Strictly distinct from official booking complaints, disputes, appeals, or
 * emergency reporting.
 */
export const FeedbackModal: React.FC = () => {
  const {
    feedbackModalOpen,
    closeFeedbackModal,
    submitProductFeedback,
    productFeedbackList,
    openOfficialSupport,
    openContactUs,
    activeRole,
    firebaseUser,
    isSandboxMode,
    lang,
  } = useDurusto();

  const isLive = !isSandboxMode && Boolean(firebaseUser);

  const [category, setCategory] = useState<ProductFeedbackCategory>('GENERAL');
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const handleClose = () => {
    if (submitting) return;
    setErrorMsg(null);
    setSuccessNote(null);
    closeFeedbackModal();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessNote(null);
    setSubmitting(true);
    try {
      const res = await submitProductFeedback({
        category,
        rating,
        subject,
        message,
      });
      if (!res.ok) {
        setErrorMsg(res.error || tr(lang, 'fbSubmitError'));
        return;
      }
      setSubject('');
      setMessage('');
      setRating(undefined);
      setSuccessNote(res.isDemo ? tr(lang, 'fbSavedDemo') : tr(lang, 'fbSavedLive'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={feedbackModalOpen}
      onClose={handleClose}
      title={tr(lang, 'fbTitle')}
      description={tr(lang, 'fbDesc')}
      maxWidthClass="max-w-xl"
      variant="fullscreen-mobile"
      closeLabel={tr(lang, 'fbClose')}
    >
      <div className="min-w-0 space-y-4">
        {/* Clear separation warning: NOT for booking disputes or emergencies */}
        <div className="flex min-w-0 items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1.5">
            <p className="leading-relaxed [overflow-wrap:anywhere]">
              <strong>{tr(lang, 'fbWarningStrong')}</strong> {tr(lang, 'fbWarningBody')}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button
                type="button"
                onClick={() => {
                  closeFeedbackModal();
                  window.requestAnimationFrame(openOfficialSupport);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-amber-950 underline underline-offset-2 hover:opacity-80 dark:text-amber-100 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{activeRole ? tr(lang, 'fbGoComplaints') : tr(lang, 'helpReadGrievancePolicy')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  closeFeedbackModal();
                  window.requestAnimationFrame(openContactUs);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-amber-950 underline underline-offset-2 hover:opacity-80 dark:text-amber-100 cursor-pointer"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tr(lang, 'fbContactLink')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Honest Storage Mode Badge */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
          <span className="min-w-0 text-[var(--muted)] [overflow-wrap:anywhere]">
            {isLive ? tr(lang, 'fbStorageLive') : tr(lang, 'fbStorageDemo')}
          </span>
          <StatusBadge
            tone={isLive ? 'success' : 'warning'}
            label={isLive ? tr(lang, 'navBadgeActive') : tr(lang, 'navBadgeDemo')}
          />
        </div>

        <form onSubmit={handleSubmit} className="min-w-0 space-y-4" noValidate>
          <FormField label={tr(lang, 'fbCategoryLabel')}>
            {(fp) => (
              <Select
                {...fp}
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductFeedbackCategory)}
              >
                {FEEDBACK_CATEGORIES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {tr(lang, opt.key)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[var(--ink)]">{tr(lang, 'fbRatingLabel')}</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label={tr(lang, 'fbRatingLabel')}>
              {[1, 2, 3, 4, 5].map((value) => {
                const active = rating === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRating(active ? undefined : value)}
                    className={`min-h-[40px] min-w-[44px] rounded-xl border px-3 text-sm font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                        : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)]'
                    }`}
                  >
                    {value}
                  </button>
                );
              })}
            </div>
          </div>

          <FormField label={tr(lang, 'fbSubjectLabel')} hint={tr(lang, 'fbSubjectHint')}>
            {(fp) => (
              <Input
                {...fp}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={tr(lang, 'fbSubjectPlaceholder')}
                required
              />
            )}
          </FormField>

          <div className="min-w-0">
            <AssistedFieldHeader
              fieldId="feedbackMessage"
              lang={lang}
              htmlFor="fb-message-input"
              labelOverride={tr(lang, 'fbMessageLabel')}
              required
              showMic
              currentValue={message}
              onValueChange={setMessage}
            />
            <Textarea
              id="fb-message-input"
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={tr(lang, 'fbMessagePlaceholder')}
              required
            />
            <p className="mt-1 text-[11px] text-[var(--muted)]">{tr(lang, 'fbMessageHint')}</p>
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-[var(--danger-ink)] [overflow-wrap:anywhere]">
              {errorMsg}
            </p>
          )}
          {successNote && (
            <p
              role="status"
              className="flex min-w-0 items-start gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{successNote}</span>
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="secondary" size="sm" type="button" onClick={handleClose} disabled={submitting}>
              {tr(lang, 'close')}
            </Button>
            <Button variant="primary" size="sm" type="submit" loading={submitting}>
              <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tr(lang, 'fbSubmitBtn')}</span>
            </Button>
          </div>
        </form>

        {/* Compact Recent Feedback History */}
        {productFeedbackList.length > 0 && (
          <div className="space-y-2 border-t border-[var(--line)] pt-4">
            <p className="text-xs font-semibold text-[var(--ink)]">
              {tf(lang, 'fbRecentHeading', { count: String(productFeedbackList.length) })}
            </p>
            <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
              {productFeedbackList.slice(0, 5).map((item) => {
                const catEntry = FEEDBACK_CATEGORIES.find((c) => c.value === item.category);
                return (
                  <div
                    key={item.id}
                    className="min-w-0 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold text-[var(--ink)]">{item.subject}</span>
                      <span className="shrink-0 text-[11px] text-[var(--muted)]">
                        {catEntry ? tr(lang, catEntry.key) : item.category}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[var(--muted)] [overflow-wrap:anywhere]">{item.message}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
