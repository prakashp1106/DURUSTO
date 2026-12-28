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
import {
  HELP_CATEGORIES,
  HELP_FAQ_ITEMS,
  type HelpCategoryId,
} from '../data/helpCenterContent';
import { POLICY_DOCUMENTS } from '../data/policyContent';
import { ContactUsSection } from './ContactUsSection';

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
      title="Help Centre"
      description="Find quick answers, manage privacy settings, or reach the official complaint and feedback channels."
      maxWidthClass="max-w-3xl"
      variant="fullscreen-mobile"
      closeLabel="Close Help Centre"
    >
      <div className="space-y-5">
        {/* Search Input */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bookings, privacy, AI controls, Demo mode, complaints..."
            aria-label="Search Help Centre"
            className="pl-10"
          />
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter FAQs by category">
          <button
            type="button"
            aria-pressed={selectedCategory === 'all'}
            onClick={() => setSelectedCategory('all')}
            className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
              selectedCategory === 'all'
                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
            }`}
          >
            All ({HELP_FAQ_ITEMS.length})
          </button>
          {HELP_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={selectedCategory === cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                selectedCategory === cat.id
                  ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Accordion FAQs */}
        {filteredItems.length === 0 ? (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-6 text-center text-sm text-[var(--muted)]">
            No matching answers found for &ldquo;{query.trim()}&rdquo;. Try another keyword or clear your filter.
          </div>
        ) : (
          <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
            {filteredItems.map((item) => {
              const isOpen = expandedId === item.id;
              const panelId = `help-panel-${item.id}`;
              return (
                <div key={item.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setExpandedId(isOpen ? null : item.id)}
                    className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--muted)] transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div id={panelId} className="space-y-2.5 px-4 pb-4 text-xs leading-relaxed text-[var(--muted)]">
                      {item.answer.map((paragraph, i) => (
                        <p key={i}>{paragraph}</p>
                      ))}
                      {(item.relatedPolicy || item.action) && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {item.relatedPolicy && (
                            <button
                              type="button"
                              onClick={() => jumpTo(() => openPolicyViewer(item.relatedPolicy!))}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              Read {POLICY_DOCUMENTS.find((p) => p.id === item.relatedPolicy)?.shortLabel || 'Policy'}
                            </button>
                          )}
                          {item.action === 'OPEN_PRIVACY_PREFS' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openPrivacyPreferences)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              Open Privacy Preferences
                            </button>
                          )}
                          {item.action === 'OPEN_FEEDBACK' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openFeedbackModal)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              Open Product Feedback
                            </button>
                          )}
                          {item.action === 'OPEN_SUPPORT' && (
                            <button
                              type="button"
                              onClick={() => jumpTo(openOfficialSupport)}
                              className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                            >
                              {activeRole ? 'Open Official Complaints' : 'Read Complaints & Grievance Policy'}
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
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <ShieldCheck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>Official Complaint</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)]">
                {activeRole
                  ? 'Use the trackable in-app complaint workflow for booking disputes, pricing discrepancies, or appeals.'
                  : 'Sign in to submit a trackable complaint linked to a booking or Repair Card.'}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openOfficialSupport)}
            >
              {activeRole ? 'Raise Complaint' : 'Grievance Policy'}
            </Button>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <MessageSquarePlus className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>Product Feedback</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)]">
                Share UI bugs, feature ideas, or accessibility suggestions separately from booking disputes.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openFeedbackModal)}
            >
              Send Feedback
            </Button>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
            <div className="space-y-1 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <SlidersHorizontal className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>Privacy Controls</span>
              </p>
              <p className="leading-relaxed text-[var(--muted)]">
                Review optional problem assistance, cookies, and storage settings at any time.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => jumpTo(openPrivacyPreferences)}
            >
              Preferences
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
              {doc.shortLabel}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
};
