import React, { useId, useState } from 'react';
import { AlertCircle, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { Dialog, Button, LoadingSpinner } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { TERMS_UPDATE_NOTES, TERMS_VERSION, type PolicyDocId } from '../data/policyContent';

/**
 * Mandatory affirmative Terms of Service review & acceptance gate for live
 * authenticated users when they have not accepted the current TERMS_VERSION
 * (or when a material update requires re-acknowledgement).
 *
 * - Never interrupts unauthenticated visitors or Demo sessions.
 * - Never pre-checks acceptance.
 * - Never bundles optional AI or marketing consent.
 */
export const TermsAcceptanceDialog: React.FC = () => {
  const {
    firebaseUser,
    isSandboxMode,
    activeRole,
    needsOnboarding,
    termsStatus,
    consentError,
    consentDiagnostic,
    retryConsentSync,
    acceptCurrentTerms,
    openPolicyViewer,
    signOut,
  } = useDurusto();

  const checkboxId = useId();
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isLiveSignedIn = !isSandboxMode && Boolean(firebaseUser) && Boolean(activeRole);
  const shouldShow =
    isLiveSignedIn &&
    !needsOnboarding &&
    (termsStatus === 'REQUIRED' ||
      termsStatus === 'UPDATE_REQUIRED' ||
      termsStatus === 'LOADING' ||
      termsStatus === 'ERROR');

  if (!shouldShow) return null;

  const isUpdate = termsStatus === 'UPDATE_REQUIRED';
  const latestNote = TERMS_UPDATE_NOTES.find((n) => n.version === TERMS_VERSION);

  const handleAccept = async () => {
    if (!checked || submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await acceptCurrentTerms('SIGNUP_NOTICE');
      if (!res.ok) {
        setSubmitError(res.error || 'Could not save your acceptance right now. Please try again.');
        return;
      }
      setChecked(false);
    } finally {
      setSubmitting(false);
    }
  };

  const policyLinks: Array<{ id: PolicyDocId; label: string }> = [
    { id: 'terms', label: 'Terms of Service' },
    { id: 'privacy', label: 'Privacy Policy' },
    { id: 'cookies', label: 'Cookies & Storage' },
    { id: 'safety', label: 'Safety Guidelines' },
    { id: 'grievance', label: 'Complaints & Grievance' },
    { id: 'data-rights', label: 'Data Rights' },
  ];

  return (
    <Dialog
      open={shouldShow}
      onClose={() => {
        // Intentionally non-dismissible until user accepts current Terms or signs out.
      }}
      dismissible={false}
      title={
        termsStatus === 'LOADING'
          ? 'Checking Your Account Preferences'
          : termsStatus === 'ERROR'
            ? 'Unable to Verify Terms Status'
            : isUpdate
              ? 'Updated Terms of Service'
              : 'Review & Accept Terms of Service'
      }
      description={
        termsStatus === 'REQUIRED' || termsStatus === 'UPDATE_REQUIRED'
          ? `Pre-launch edition · Version ${TERMS_VERSION}. Optional problem assistance stays OFF unless you separately enable it.`
          : undefined
      }
      maxWidthClass="max-w-xl"
      variant="fullscreen-mobile"
    >
      {termsStatus === 'LOADING' ? (
        <div className="py-6">
          <LoadingSpinner label="Verifying your recorded policy preferences..." />
        </div>
      ) : termsStatus === 'ERROR' ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="leading-relaxed">
                {consentError || 'We could not load your Terms acceptance record from the server.'}
              </p>
            </div>
          </div>
          {consentDiagnostic && (
            <dl
              data-testid="terms-diagnostic-panel"
              className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-[11px] text-[var(--muted)]"
            >
              <dt className="font-semibold text-[var(--ink)]">Code</dt>
              <dd className="font-mono-data break-all">{consentDiagnostic.code}</dd>
              <dt className="font-semibold text-[var(--ink)]">Operation</dt>
              <dd className="font-mono-data break-all">{consentDiagnostic.operation}</dd>
              <dt className="font-semibold text-[var(--ink)]">Path</dt>
              <dd className="font-mono-data break-all">{consentDiagnostic.path}</dd>
              {consentDiagnostic.requestId && (
                <>
                  <dt className="font-semibold text-[var(--ink)]">Request ID</dt>
                  <dd className="font-mono-data break-all">{consentDiagnostic.requestId}</dd>
                </>
              )}
            </dl>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void signOut()}
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Sign out</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={retryConsentSync}
            >
              <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4 text-xs leading-relaxed text-[var(--ink)]">
            <p className="flex items-center gap-2 font-bold">
              <ShieldCheck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
              <span>
                {isUpdate ? 'Summary of what changed' : 'Before you continue with your live account'}
              </span>
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              {(latestNote?.summaryPoints || [
                'Google sign-in verifies your email account only; it does not silently accept these Terms or optional permissions.',
                'Optional problem-description AI assistance is completely separate and remains OFF unless you enable it yourself.',
              ]).map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap gap-2">
            {policyLinks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openPolicyViewer(item.id)}
                className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--brand)] transition-colors hover:border-[var(--brand)] cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          <label
            htmlFor={checkboxId}
            className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs leading-relaxed text-[var(--ink)]"
          >
            <input
              id={checkboxId}
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setChecked(e.target.checked);
                if (submitError) setSubmitError(null);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--line)] accent-[var(--brand)]"
            />
            <span>
              I have reviewed the draft{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  openPolicyViewer('terms');
                }}
                className="font-semibold text-[var(--brand)] underline cursor-pointer"
              >
                Terms of Service
              </button>{' '}
              (version {TERMS_VERSION}) and acknowledge the{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  openPolicyViewer('privacy');
                }}
                className="font-semibold text-[var(--brand)] underline cursor-pointer"
              >
                Privacy Policy
              </button>
              . I understand optional AI features remain OFF unless I separately turn them on.
            </span>
          </label>

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">{submitError}</p>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 border-t border-[var(--line)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={() => void signOut()}
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Sign out</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={submitting}
              disabled={!checked || submitting}
              onClick={() => void handleAccept()}
            >
              Accept &amp; Continue
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
};
