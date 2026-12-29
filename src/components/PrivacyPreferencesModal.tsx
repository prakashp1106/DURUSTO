import React, { useEffect, useState } from 'react';
import { AlertCircle, Lock, ShieldCheck } from 'lucide-react';
import { Dialog, Button } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { tr, type TranslationKey } from '../data/i18n';
import {
  ALL_ACCEPTED_OPTIONAL_PREFS,
  ALL_REJECTED_OPTIONAL_PREFS,
  OPTIONAL_PURPOSE_MAPPINGS,
} from '../lib/firstVisitPrefs';
import type { OptionalPrivacyPrefs } from '../types';

const OPTIONAL_KEY_MAP: Record<keyof OptionalPrivacyPrefs, { title: TranslationKey; summary: TranslationKey }> = {
  aiAssistance: { title: 'privOptAiTitle', summary: 'privOptAiDesc' },
  locationEnhancement: { title: 'privOptLocTitle', summary: 'privOptLocDesc' },
  evidenceMetadata: { title: 'privOptEvidTitle', summary: 'privOptEvidDesc' },
  productUpdates: { title: 'privOptUpdTitle', summary: 'privOptUpdDesc' },
};

/**
 * Accessible Customize Privacy Preferences modal (equal-weight Reject All / Accept All / Save).
 *
 * - Strictly separates Essential storage (always on) from Optional preferences.
 * - Strictly separate from Terms of Service acceptance.
 * - Clearly discloses whether choices apply to this browser only or live Firestore records.
 */
export const PrivacyPreferencesModal: React.FC = () => {
  const {
    privacyPrefsModalOpen,
    closePrivacyPreferences,
    firstVisitPrefs,
    saveFirstVisitPreferences,
    openPolicyViewer,
    firebaseUser,
    isSandboxMode,
    lang,
  } = useDurusto();

  const isLive = !isSandboxMode && Boolean(firebaseUser);
  const [draft, setDraft] = useState<OptionalPrivacyPrefs>(ALL_REJECTED_OPTIONAL_PREFS);
  const [saving, setSaving] = useState<'save' | 'accept' | 'reject' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!privacyPrefsModalOpen) return;
    setErrorMsg(null);
    setDraft(firstVisitPrefs ? { ...firstVisitPrefs.optional } : { ...ALL_REJECTED_OPTIONAL_PREFS });
  }, [privacyPrefsModalOpen, firstVisitPrefs]);

  const handleToggle = (key: keyof OptionalPrivacyPrefs) => {
    setDraft((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async (
    decision: 'CUSTOM' | 'ACCEPT_ALL' | 'REJECT_ALL',
    optional: OptionalPrivacyPrefs
  ) => {
    setErrorMsg(null);
    setSaving(decision === 'ACCEPT_ALL' ? 'accept' : decision === 'REJECT_ALL' ? 'reject' : 'save');
    try {
      const res = await saveFirstVisitPreferences(decision, optional);
      if (!res.ok) {
        setErrorMsg(res.error || tr(lang, 'privModalSaveErr'));
        return;
      }
      closePrivacyPreferences();
    } finally {
      setSaving(null);
    }
  };

  return (
    <Dialog
      open={privacyPrefsModalOpen}
      onClose={() => {
        if (!saving) closePrivacyPreferences();
      }}
      title={tr(lang, 'privModalTitle')}
      description={tr(lang, 'privModalDesc')}
      maxWidthClass="max-w-xl"
      variant="fullscreen-mobile"
      closeLabel={tr(lang, 'privModalClose')}
    >
      <div className="min-w-0 space-y-4">
        <div className="flex min-w-0 items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <p className="min-w-0 leading-relaxed [overflow-wrap:anywhere]">
            {isLive
              ? tr(lang, 'privModalNoteLive')
              : isSandboxMode
                ? tr(lang, 'privModalNoteDemo')
                : tr(lang, 'privModalNoteVisitor')}
          </p>
        </div>

        {/* Always-on Essential Category */}
        <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
          <div className="min-w-0 flex-1 space-y-1 text-xs">
            <p className="font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
              {tr(lang, 'privEssentialTitle')}
            </p>
            <p className="leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'privEssentialDesc')}
            </p>
          </div>
          <span className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-[var(--surface-subtle)] px-2.5 text-xs font-semibold text-[var(--muted)]">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{tr(lang, 'privAlwaysOn')}</span>
          </span>
        </div>

        {/* Optional Categories */}
        <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          {OPTIONAL_PURPOSE_MAPPINGS.map((item) => {
            const enabled = draft[item.key];
            const keys = OPTIONAL_KEY_MAP[item.key];
            const label = tr(lang, keys.title);
            return (
              <div key={item.key} className="flex min-w-0 items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-1 text-xs">
                  <p className="font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">{label}</p>
                  <p className="leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                    {tr(lang, keys.summary)}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={label}
                  onClick={() => handleToggle(item.key)}
                  className={`relative mt-0.5 inline-flex h-[40px] min-w-[68px] shrink-0 items-center justify-center rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    enabled
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
                  }`}
                >
                  {enabled ? tr(lang, 'privToggleOn') : tr(lang, 'privToggleOff')}
                </button>
              </div>
            );
          })}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex min-w-0 items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 leading-relaxed [overflow-wrap:anywhere]">{errorMsg}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => openPolicyViewer('privacy')}
            className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
          >
            {tr(lang, 'privacyPolicy')}
          </button>
          <button
            type="button"
            onClick={() => openPolicyViewer('cookies')}
            className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
          >
            {tr(lang, 'cookiesAndStorage')}
          </button>
        </div>

        <div className="flex flex-col gap-2 border-t border-[var(--line)] pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            variant="secondary"
            size="sm"
            loading={saving === 'reject'}
            disabled={saving !== null}
            onClick={() => void handleSave('REJECT_ALL', ALL_REJECTED_OPTIONAL_PREFS)}
          >
            {tr(lang, 'rejectAll')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={saving === 'accept'}
            disabled={saving !== null}
            onClick={() => void handleSave('ACCEPT_ALL', ALL_ACCEPTED_OPTIONAL_PREFS)}
          >
            {tr(lang, 'acceptAll')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving === 'save'}
            disabled={saving !== null}
            onClick={() => void handleSave('CUSTOM', draft)}
          >
            {tr(lang, 'privSavePrefsBtn')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
};
