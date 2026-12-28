import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Mail, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { Button, Dialog, FormField, Input, Select, StatusBadge, Textarea } from './ui';
import { useDurusto } from '../context/DurustoContext';
import type { ProductFeedbackCategory } from '../types';

const FEEDBACK_CATEGORIES: Array<{ value: ProductFeedbackCategory; label: string }> = [
  { value: 'GENERAL', label: 'General Feedback' },
  { value: 'FEATURE_IDEA', label: 'Suggest an Improvement' },
  { value: 'BUG_OR_UI', label: 'Report a Technical Issue' },
  { value: 'ACCESSIBILITY', label: 'Accessibility or Clarity' },
  { value: 'HELP_OR_POLICY', label: 'Service Experience / Policy' },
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
        setErrorMsg(res.error || 'Could not submit feedback. Please check your entries and try again.');
        return;
      }
      setSubject('');
      setMessage('');
      setRating(undefined);
      setSuccessNote(
        res.isDemo
          ? 'Saved locally in Demo mode. It was not sent to live cloud records.'
          : 'Thank you! Your product feedback has been recorded.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={feedbackModalOpen}
      onClose={handleClose}
      title="Send Product Feedback"
      description="Help improve DURUSTO with interface bugs, accessibility notes, or ideas."
      maxWidthClass="max-w-xl"
      variant="fullscreen-mobile"
      closeLabel="Close product feedback"
    >
      <div className="space-y-4">
        {/* Clear separation warning: NOT for booking disputes or emergencies */}
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1.5">
            <p className="leading-relaxed">
              <strong>Not for booking disputes or safety emergencies.</strong> For pricing issues, missed appointments, conduct concerns, or appeals, use the official trackable complaint workflow.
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
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{activeRole ? 'Go to Official Complaints' : 'Read Complaints & Grievance Policy'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  closeFeedbackModal();
                  window.requestAnimationFrame(openContactUs);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-amber-950 underline underline-offset-2 hover:opacity-80 dark:text-amber-100 cursor-pointer"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Contact Us (Email / LinkedIn)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Honest Storage Mode Badge */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
          <span className="text-[var(--muted)]">
            {isLive
              ? 'Stored securely in your signed-in account feedback log.'
              : 'Stored locally in your browser (Demo / Visitor preview only).'}
          </span>
          <StatusBadge tone={isLive ? 'success' : 'warning'} label={isLive ? 'Live' : 'Demo Only'} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <FormField label="Feedback category">
            {(fp) => (
              <Select
                {...fp}
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductFeedbackCategory)}
              >
                {FEEDBACK_CATEGORIES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[var(--ink)]">Optional rating</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Rate your experience from 1 to 5">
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

          <FormField label="Short subject" hint="2 to 120 characters">
            {(fp) => (
              <Input
                {...fp}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Slot picker wording could be clearer"
                required
              />
            )}
          </FormField>

          <FormField label="Your feedback" hint="Avoid sharing passwords, IDs, or private booking addresses">
            {(fp) => (
              <Textarea
                {...fp}
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share what worked well or what we should improve..."
                required
              />
            )}
          </FormField>

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-[var(--danger-ink)]">
              {errorMsg}
            </p>
          )}
          {successNote && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{successNote}</span>
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="secondary" size="sm" type="button" onClick={handleClose} disabled={submitting}>
              Close
            </Button>
            <Button variant="primary" size="sm" type="submit" loading={submitting}>
              <MessageSquarePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Submit Feedback</span>
            </Button>
          </div>
        </form>

        {/* Compact Recent Feedback History */}
        {productFeedbackList.length > 0 && (
          <div className="space-y-2 border-t border-[var(--line)] pt-4">
            <p className="text-xs font-semibold text-[var(--ink)]">
              My Recent Feedback ({productFeedbackList.length})
            </p>
            <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
              {productFeedbackList.slice(0, 5).map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-[var(--ink)]">{item.subject}</span>
                    <span className="shrink-0 text-[11px] text-[var(--muted)]">
                      {FEEDBACK_CATEGORIES.find((c) => c.value === item.category)?.label || item.category}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[var(--muted)]">{item.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
