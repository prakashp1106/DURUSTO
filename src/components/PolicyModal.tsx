import React, { useEffect, useRef } from 'react';
import { ExternalLink, Mail } from 'lucide-react';
import { Dialog, Button } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { POLICY_DOCUMENTS, getPolicyDocument, type PolicyDocId } from '../data/policyContent';
import { SUPPORT_EMAIL, SUPPORT_LINKEDIN_URL } from '../data/supportContacts';

function toSectionAnchor(docId: string, idx: number): string {
  return `policy-${docId}-sec-${idx}`;
}

/**
 * Clean, readable, mobile-friendly legal & policy document viewer.
 * - Separates informational legal documents from optional consent controls.
 * - Provides keyboard-navigable document tabs and quick table-of-contents jump links.
 * - Keeps internal engineering checklists out of public reading surfaces while
 *   honestly identifying the document as a pre-launch edition.
 */
export const PolicyModal: React.FC = () => {
  const { activePolicyDoc, openPolicyViewer, closePolicyViewer } = useDurusto();
  const tabRefs = useRef<Partial<Record<PolicyDocId, HTMLButtonElement | null>>>({});

  const activeDoc = activePolicyDoc ? getPolicyDocument(activePolicyDoc) : null;

  useEffect(() => {
    if (!activePolicyDoc) return;
    tabRefs.current[activePolicyDoc]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activePolicyDoc]);

  const handleTabKeyDown = (event: React.KeyboardEvent, idx: number) => {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const lastIdx = POLICY_DOCUMENTS.length - 1;
    let nextIdx = idx;
    if (event.key === 'ArrowRight') nextIdx = idx === lastIdx ? 0 : idx + 1;
    else if (event.key === 'ArrowLeft') nextIdx = idx === 0 ? lastIdx : idx - 1;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = lastIdx;
    const nextDoc = POLICY_DOCUMENTS[nextIdx];
    openPolicyViewer(nextDoc.id);
    window.requestAnimationFrame(() => {
      tabRefs.current[nextDoc.id]?.focus();
    });
  };

  return (
    <Dialog
      open={Boolean(activeDoc)}
      onClose={closePolicyViewer}
      title={activeDoc ? activeDoc.title : 'Policies & Legal Information'}
      description={
        activeDoc
          ? `${activeDoc.statusLabel} · Version ${activeDoc.version} · Updated ${activeDoc.lastUpdatedLabel}`
          : undefined
      }
      maxWidthClass="max-w-3xl"
      variant="fullscreen-mobile"
      closeLabel="Close policy document"
    >
      {activeDoc && (
        <div className="space-y-5">
          {/* Document switcher */}
          <div
            role="tablist"
            aria-label="Policy documents"
            className="flex gap-1.5 overflow-x-auto border-b border-[var(--line)] pb-3"
          >
            {POLICY_DOCUMENTS.map((docItem, idx) => {
              const selected = docItem.id === activeDoc.id;
              return (
                <button
                  key={docItem.id}
                  ref={(el) => {
                    tabRefs.current[docItem.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`policy-tab-${docItem.id}`}
                  aria-selected={selected}
                  aria-controls={`policy-panel-${docItem.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => openPolicyViewer(docItem.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`min-h-[40px] shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    selected
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink)] hover:border-[var(--brand)]'
                  }`}
                >
                  {docItem.shortLabel}
                </button>
              );
            })}
          </div>

          <article
            role="tabpanel"
            id={`policy-panel-${activeDoc.id}`}
            aria-labelledby={`policy-tab-${activeDoc.id}`}
            className="space-y-6"
          >
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--ink)]">
              {activeDoc.summary}
            </p>

            {/* Quick Table of Contents */}
            {activeDoc.sections.length > 2 && (
              <nav
                aria-label="Document sections"
                className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4"
              >
                <p className="text-xs font-semibold text-[var(--muted)]">In this document</p>
                <ul className="mt-2 grid gap-1.5 text-xs sm:grid-cols-2">
                  {activeDoc.sections.map((section, idx) => (
                    <li key={section.heading}>
                      <a
                        href={`#${toSectionAnchor(activeDoc.id, idx)}`}
                        onClick={(e) => {
                          e.preventDefault();
                          document
                            .getElementById(toSectionAnchor(activeDoc.id, idx))
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="inline-flex min-h-[32px] items-center font-medium text-[var(--brand)] underline-offset-4 hover:underline"
                      >
                        {section.heading}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}

            {/* Editorial policy sections */}
            <div className="divide-y divide-[var(--line)]">
              {activeDoc.sections.map((section, idx) => (
                <section
                  key={section.heading}
                  id={toSectionAnchor(activeDoc.id, idx)}
                  className="scroll-mt-4 py-5 first:pt-0 last:pb-0"
                >
                  <h3 className="font-display text-sm font-bold text-[var(--ink)] sm:text-base">
                    {section.heading}
                  </h3>
                  <div className="mt-2.5 space-y-2.5 text-sm leading-relaxed text-[var(--muted)]">
                    {section.body.map((paragraph, i) => (
                      <p key={i} className="text-[var(--ink)]/90">
                        {paragraph}
                      </p>
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {/* Quiet honest edition note without internal review checklists */}
            <p className="border-t border-[var(--line)] pt-4 text-xs leading-relaxed text-[var(--muted)]">
              Pre-launch edition. Final corporate entity details and applicable statutory disclosures will be published before public launch.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-[var(--brand)] hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{SUPPORT_EMAIL}</span>
                </a>
                <a
                  href={SUPPORT_LINKEDIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-[var(--brand)] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Official LinkedIn</span>
                </a>
              </div>
              <Button variant="secondary" size="sm" onClick={closePolicyViewer}>
                Close
              </Button>
            </div>
          </article>
        </div>
      )}
    </Dialog>
  );
};
