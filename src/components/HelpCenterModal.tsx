import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  MessageSquarePlus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { Dialog, Button, Input } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { tf, tr, type TranslationKey } from '../data/i18n';
import {
  HELP_CATEGORIES,
  HELP_FAQ_ITEMS,
  type HelpCategoryId,
} from '../data/helpCenterContent';
import { POLICY_DOCUMENTS } from '../data/policyContent';
import { ContactUsSection } from './ContactUsSection';

const HELP_CAT_KEY_MAP: Record<HelpCategoryId, TranslationKey> = {
  'getting-started': 'helpCatGettingStarted',
  bookings: 'helpCatBookings',
  pricing: 'helpCatPricing',
  safety: 'helpCatSafety',
  'privacy-ai': 'helpCatPrivacyAi',
  'demo-mode': 'helpCatDemoMode',
  complaints: 'helpCatComplaints',
};

const POLICY_KEY_MAP: Record<string, TranslationKey> = {
  terms: 'termsOfService',
  privacy: 'privacyPolicy',
  cookies: 'cookiesAndStorage',
  safety: 'safetyGuidelines',
  grievance: 'complaintsAndGrievance',
  'data-rights': 'dataRights',
};

/**
 * Searchable, category-filterable Help Centre Dialog.
 * Reuses verified contacts (`supportContacts.ts`), Draft policies (`policyContent.ts`),
 * and routes complaints directly to the existing `HelpSupportPanel` tab.
 */
export const HelpCenterModal: React.FC = () => {
  const {
    helpCenterOpen,
    closeHelpCenter,
    openFeedbackModal,
    openPrivacyPreferences,
    openPolicyViewer,
    openOfficialSupport,
    openDiagnosticsCoverage,
    lang,
    activeRole,
  } = useDurusto();

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<HelpCategoryId | 'all'>('all');
  const [expandedId, setExpandedId] = useState<string | null>('gs-account');

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return HELP_FAQ_ITEMS.filter((item) => {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.some((p) => p.toLowerCase().includes(q)) ||
        item.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [query, selectedCategory]);

  const jumpTo = (fn: () => void) => {
    closeHelpCenter();
    window.requestAnimationFrame(fn);
  };

  return (
    <Dialog
      open={helpCenterOpen}
      onClose={closeHelpCenter}
      title={tr(lang, 'helpTitle')}
      description={tr(lang, 'helpDescription')}
      maxWidthClass="max-w-3xl"
      variant="fullscreen-mobile"
      closeLabel={tr(lang, 'helpCloseLabel')}
    >
      <div className="min-w-0 space-y-5">
        {/* Search Input */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr(lang, 'helpSearchPlaceholder')}
            aria-label={tr(lang, 'helpSearchPlaceholder')}
            className="ps-10"
          />
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr(lang, 'helpTitle')}>
          <button
            type="button"
            aria-pressed={selectedCategory === 'all'}
            onClick={() => setSelectedCategory('all')}
            className={`min-h-[40px] max-w-full rounded-xl border px-3 text-xs font-semibold leading-snug transition-colors [overflow-wrap:anywhere] cursor-pointer ${
              selectedCategory === 'all'
                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
            }`}
          >
            {tf(lang, 'helpAllCount', { count: String(HELP_FAQ_ITEMS.length) })}
          </button>
          {HELP_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={selectedCategory === cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-[40px] max-w-full rounded-xl border px-3 text-xs font-semibold leading-snug transition-colors [overflow-wrap:anywhere] cursor-pointer ${
                selectedCategory === cat.id
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
              }`}
            >
              {tr(lang, HELP_CAT_KEY_MAP[cat.id])}
            </button>
          ))}
        </div>

        {/* Accordion FAQs */}
        {filteredItems.length === 0 ? (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-6 text-center text-sm text-[var(--muted)] [overflow-wrap:anywhere]">
            {tf(lang, 'helpNoResults', { query: query.trim() })}
          </div>
        ) : (
          <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
            {filteredItems.map((item) => {
              const isOpen = expandedId === item.id;
              const panelId = `help-panel-${item.id}`;
              const policyKey = item.relatedPolicy ? POLICY_KEY_MAP[item.relatedPolicy] : undefined;
              const policyLabel = policyKey
                ? tr(lang, policyKey)
                : POLICY_DOCUMENTS.find((p) => p.id === item.relatedPolicy)?.shortLabel || tr(lang, 'privacyPolicy');
              return (
                <div key={item.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setExpandedId(isOpen ? null : item.id)}
                    className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-start text-sm font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">{item.question}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--muted)] transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div id={panelId} className="space-y-2.5 px-4 pb-4 text-xs leading-relaxed text-[var(--muted)]">
                      {item.answer.map((paragraph, i) => (
                        <p key={i} className="[overflow-wrap:anywhere]">{paragraph}</p>
                      ))}
                      {(item.relatedPolicy || item.action) && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {item.relatedPolicy && (
                            <button
                              type="button"
                              onClick={() => jumpTo(() => openPolicyViewer(item.relatedPolicy!))}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              {tf(lang, 'helpReadPolicy', { policy: policyLabel })}
                            </button>
                          )}
                          {item.action === 'OPEN_PRIVACY_PREFS' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openPrivacyPreferences)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              {tr(lang, 'helpOpenPrivacyPrefs')}
                            </button>
                          )}
                          {item.action === 'OPEN_FEEDBACK' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openFeedbackModal)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              {tr(lang, 'helpOpenProductFeedback')}
                            </button>
                          )}
                          {item.action === 'OPEN_SUPPORT' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openOfficialSupport)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              {activeRole ? tr(lang, 'helpOpenOfficialComplaints') : tr(lang, 'helpReadGrievancePolicy')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Action Separation Cards: Official Complaint vs Product Feedback vs Privacy */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))] [&>*]:min-w-0">
          <div className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="min-w-0 space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">{tr(lang, 'helpCardComplaintTitle')}</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                {activeRole ? tr(lang, 'helpCardComplaintDescAuth') : tr(lang, 'helpCardComplaintDescGuest')}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openOfficialSupport)}
            >
              {activeRole ? tr(lang, 'helpCardComplaintBtnAuth') : tr(lang, 'helpCardComplaintBtnGuest')}
            </Button>
          </div>

          <div className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="min-w-0 space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <MessageSquarePlus className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">{tr(lang, 'helpCardFeedbackTitle')}</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                {tr(lang, 'helpCardFeedbackDesc')}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openFeedbackModal)}
            >
              {tr(lang, 'sendFeedback')}
            </Button>
          </div>

          <div className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="min-w-0 space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">{tr(lang, 'helpCardPrivacyTitle')}</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                {tr(lang, 'helpCardPrivacyDesc')}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openPrivacyPreferences)}
            >
              {tr(lang, 'helpCardPrivacyBtn')}
            </Button>
          </div>
        </div>

        {/* Equal-weight Contact Us Section */}
        <div className="border-t border-[var(--line)] pt-5">
          <ContactUsSection compact onNavigateAway={closeHelpCenter} />
        </div>

        {/* Quick Policy Links */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--line)] pt-3 text-xs">
          {POLICY_DOCUMENTS.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => jumpTo(() => openPolicyViewer(doc.id))}
              className="inline-flex min-h-[40px] items-center font-medium text-[var(--muted)] hover:text-[var(--brand)] hover:underline cursor-pointer"
            >
              {POLICY_KEY_MAP[doc.id] ? tr(lang, POLICY_KEY_MAP[doc.id]) : doc.shortLabel}
            </button>
          ))}
          <button
            type="button"
            onClick={() => jumpTo(openDiagnosticsCoverage)}
            data-testid="open-diagnostics-matrix-btn"
            className="inline-flex min-h-[40px] items-center font-medium text-[var(--brand)] hover:underline cursor-pointer"
          >
            {tr(lang, 'onbCoverageMatrixBtn')}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
