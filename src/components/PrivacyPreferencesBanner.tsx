import React, { useState } from 'react';
import { SlidersHorizontal, ShieldCheck } from 'lucide-react';
import { Button } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { tr } from '../data/i18n';

/**
 * Calm, non-blocking, dark-pattern-free first-visit Privacy Preferences banner.
 *
 * - Shown strictly AFTER the first-visit language selection step.
 * - Localized into the visitor's selected language.
 * - Equal-weight "Accept All", "Reject All", and "Customize Preferences" actions.
 * - Strictly separate from mandatory Terms of Service acceptance.
 */
export const PrivacyPreferencesBanner: React.FC = () => {
  const {
    lang,
    showFirstVisitBanner,
    saveFirstVisitPreferences,
    openPrivacyPreferences,
    openPolicyViewer,
    firebaseUser,
    isSandboxMode,
    activeRole,
    termsStatus,
  } = useDurusto();

  const [savingAction, setSavingAction] = useState<'accept' | 'reject' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const termsGateActive =
    !isSandboxMode &&
    Boolean(firebaseUser) &&
    Boolean(activeRole) &&
    (termsStatus === 'REQUIRED' ||
      termsStatus === 'UPDATE_REQUIRED' ||
      termsStatus === 'LOADING' ||
      termsStatus === 'ERROR');

  if (!showFirstVisitBanner || termsGateActive) return null;

  const isLive = !isSandboxMode && Boolean(firebaseUser);

  const handleAction = async (decision: 'ACCEPT_ALL' | 'REJECT_ALL') => {
    setErrorMsg(null);
    setSavingAction(decision === 'ACCEPT_ALL' ? 'accept' : 'reject');
    try {
      const res = await saveFirstVisitPreferences(decision);
      if (!res.ok) {
        setErrorMsg(res.error || tr(lang, 'privacySaveError'));
      }
    } finally {
      setSavingAction(null);
    }
  };

  const hasMobileBottomNav = activeRole === 'USER' || activeRole === 'SERVICE_PROFESSIONAL';

  return (
    <aside
      aria-label={tr(lang, 'privacyChoicesTitle')}
      data-testid="durusto-privacy-banner"
      className={`fixed left-3 right-3 z-40 mx-auto max-w-4xl rounded-2xl border border-[var(--line)] bg-[var(--surface-elevated)] px-4 py-3 text-[var(--ink)] shadow-lg sm:left-4 sm:right-4 ${
        hasMobileBottomNav
          ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom))] lg:bottom-4'
          : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:bottom-4'
      }`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <p className="flex items-center gap-1.5 font-display text-sm font-bold text-[var(--ink)]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>{tr(lang, 'privacyChoicesTitle')}</span>
            </p>
            <button
              type="button"
              onClick={() => openPolicyViewer('privacy')}
              className="inline-flex min-h-[32px] items-center text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
            >
              {tr(lang, 'privacyPolicy')}
            </button>
            <button
              type="button"
              onClick={() => openPolicyViewer('cookies')}
              className="inline-flex min-h-[32px] items-center text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
            >
              {tr(lang, 'cookiesLabel')}
            </button>
          </div>
          <p className="text-xs leading-snug text-[var(--muted)]">
            {tr(lang, 'privacyBannerBody')}{' '}
            {!isLive ? tr(lang, 'privacyBannerPreLogin') : tr(lang, 'privacyBannerLive')}
          </p>
          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-[var(--danger-ink)]">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center md:shrink-0">
          <Button
            variant="outline"
            size="sm"
            disabled={savingAction !== null}
            onClick={openPrivacyPreferences}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{tr(lang, 'customizePreferences')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={savingAction === 'reject'}
            disabled={savingAction !== null}
            onClick={() => void handleAction('REJECT_ALL')}
          >
            {tr(lang, 'rejectAll')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={savingAction === 'accept'}
            disabled={savingAction !== null}
            onClick={() => void handleAction('ACCEPT_ALL')}
          >
            {tr(lang, 'acceptAll')}
          </Button>
        </div>
      </div>
    </aside>
  );
};
