import React from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, ShieldAlert } from 'lucide-react';
import { getCategoryName } from '../data/categories';
import { useDurusto } from '../context/DurustoContext';
import type { RepairCardRecord } from '../types';

interface RepairCardViewProps {
  card: RepairCardRecord;
  compact?: boolean;
}

export const RepairCardView: React.FC<RepairCardViewProps> = ({ card, compact = false }) => {
  const { lang } = useDurusto();
  const catLabel = getCategoryName(card.categoryId, lang);

  const resolutionLabel = {
    RESOLVED: 'Confirmed resolved',
    PARTIALLY_RESOLVED: 'Partially resolved',
    NOT_RESOLVED: 'Not resolved',
    CONCERN_RAISED: 'Concern raised',
  }[card.resolutionStatus];

  const isResolved = card.resolutionStatus === 'RESOLVED';

  return (
    <article
      className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]"
      style={{ borderTop: '6px solid var(--amber)' }}
    >
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-dashed border-[var(--line)] pb-4">
          <div>
            <p className="text-xs text-[var(--muted)]">
              Repair Card{card.isDemo ? ' · Sample Record' : ''}
            </p>
            <h3 className="font-mono-data mt-0.5 text-lg font-semibold text-[var(--ink)]">{card.id}</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">
              {catLabel} · {card.subcategory} · {card.proName}
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
            {isResolved ? (
              <CheckCircle2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[var(--amber)]" aria-hidden="true" />
            )}
            <span>{resolutionLabel}</span>
          </div>
        </div>

        <div className="mt-4 space-y-2.5 text-sm">
          <p className="text-[var(--ink)]">{card.problemText}</p>
          <p className="text-xs text-[var(--muted)]">
            Booking Ref: <span className="font-mono-data text-[var(--ink)]">{card.requestId}</span> · Verification snapshot: {card.proVerificationSnapshot}
          </p>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-[var(--line)] pt-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--muted)]">Visit charge</dt>
            <dd className="font-mono-data font-medium text-[var(--ink)]">₹{card.visitCharge}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--muted)]">Approved estimate</dt>
            <dd className="font-mono-data font-medium text-[var(--ink)]">₹{card.approvedEstimate}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--muted)]">Final reported</dt>
            <dd className="font-mono-data font-medium text-[var(--ink)]">₹{card.finalReportedPrice}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--muted)]">Customer confirmed paid</dt>
            <dd className="font-mono-data font-semibold text-[var(--ink)]">
              ₹{card.customerConfirmedPaid}
              {card.hasPriceDiscrepancy && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs font-medium text-[var(--danger)]">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" /> Discrepancy
                </span>
              )}
            </dd>
          </div>
        </dl>

        {!compact && (
          <>
            <dl className="mt-4 grid gap-3 border-t border-[var(--line)] pt-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="font-semibold text-[var(--ink)]">Start Verification</dt>
                <dd className="mt-0.5 text-[var(--muted)]">
                  {card.startVerificationStatus || 'RECORDED'}
                  {card.startVerifiedAt ? ` · ${new Date(card.startVerifiedAt).toLocaleString()}` : ''}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[var(--ink)]">Completion Handover Code</dt>
                <dd className="mt-0.5 text-[var(--muted)]">
                  {card.completionVerificationStatus || 'RECORDED'}
                  {card.completionVerifiedAt ? ` · ${new Date(card.completionVerifiedAt).toLocaleString()}` : ''}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[var(--ink)]">Customer Resolution</dt>
                <dd className="mt-0.5 text-[var(--muted)]">
                  {resolutionLabel}
                  {card.proReportedCompletionAt ? ` (Pro reported ${new Date(card.proReportedCompletionAt).toLocaleDateString()})` : ''}
                </dd>
              </div>
            </dl>

            <div className="mt-4 grid gap-3 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)] sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <div>
                  <span className="font-semibold text-[var(--ink)]">Before-service evidence</span>
                  <p className="mt-0.5">{card.beforeEvidenceSummary}</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <FileCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <div>
                  <span className="font-semibold text-[var(--ink)]">After-service evidence</span>
                  <p className="mt-0.5">{card.afterEvidenceSummary}</p>
                </div>
              </div>
            </div>

            {(card.warrantyNote || card.feedback?.comment || card.complaintRef || card.complaintResolution) && (
              <div className="mt-4 space-y-2 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]">
                {card.warrantyNote && (
                  <p>
                    <strong className="text-[var(--ink)]">Warranty offered:</strong> {card.warrantyNote}
                  </p>
                )}
                {card.feedback?.comment && (
                  <p>
                    <strong className="text-[var(--ink)]">Customer feedback ({card.feedback.rating}/5):</strong> {card.feedback.comment}
                  </p>
                )}
                {card.complaintRef && (
                  <p className="text-[var(--danger)]">
                    <strong>Complaint reference:</strong> {card.complaintRef}
                    {card.complaintResolution ? ` — ${card.complaintResolution}` : ''}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 border-t border-[var(--line)] pt-4">
              <p className="mb-2 text-xs font-semibold text-[var(--ink)]">Service Audit Timeline</p>
              <ol className="space-y-1.5 text-xs text-[var(--muted)]">
                {card.timeline.map((step, idx) => (
                  <li key={`${step.at}-${idx}`} className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      {step.label} <span className="opacity-70">({step.actor})</span>
                    </span>
                    <span className="font-mono-data text-[11px]">{new Date(step.at).toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            </div>
          </>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
          <span>{card.completionStatus}</span>
          <span className="font-mono-data">{new Date(card.createdAt).toLocaleDateString()}</span>
        </div>
      </div>
    </article>
  );
};
