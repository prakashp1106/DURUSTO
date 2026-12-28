import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Star } from 'lucide-react';
import { SERVICE_CATEGORIES } from '../data/categories';
import {
  buildUnifiedHistory,
  filterAndPaginateHistory,
  formatStatusLabel,
  type HistorySortOption,
} from '../lib/accountMetrics';
import { Button, Card, EmptyState, Input, Select, StatusBadge } from './ui';
import type { RepairCardRecord, ServiceRequestRecord } from '../types';

interface ServiceHistoryPanelProps {
  mode: 'customer' | 'pro';
  ownerUid?: string;
  repairCards: RepairCardRecord[];
  requests: ServiceRequestRecord[];
  onViewCard?: (card: RepairCardRecord) => void;
  onOpenRequest?: (requestId: string) => void;
}

export const ServiceHistoryPanel: React.FC<ServiceHistoryPanelProps> = ({
  mode,
  ownerUid,
  repairCards,
  requests,
  onViewCard,
  onOpenRequest,
}) => {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sort, setSort] = useState<HistorySortOption>('newest');
  const [page, setPage] = useState(1);

  const allItems = useMemo(
    () => buildUnifiedHistory(mode, repairCards, requests, ownerUid),
    [mode, ownerUid, repairCards, requests]
  );

  const result = useMemo(
    () =>
      filterAndPaginateHistory(allItems, {
        search,
        categoryId,
        status: statusFilter,
        sort,
        page,
        pageSize: 6,
      }),
    [allItems, categoryId, page, search, sort, statusFilter]
  );

  const reset = () => {
    setSearch('');
    setCategoryId('ALL');
    setStatusFilter('ALL');
    setSort('newest');
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <Card padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[var(--ink)]">
              {mode === 'pro' ? 'My Jobs & Service History' : 'Service History'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {mode === 'pro'
                ? 'Permanent record of completed, cancelled, and disputed jobs linked to your profile.'
                : 'Permanent searchable record of all your completed, cancelled, and past service requests.'}
            </p>
          </div>
          <p className="text-xs font-medium text-[var(--muted)]">
            {result.total} {result.total === 1 ? 'record' : 'records'}
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <Input
              aria-label="Search service history"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search repair ID, issue, or service..."
              className="pl-9"
            />
          </div>

          <div className="md:col-span-3">
            <Select
              aria-label="Filter history by category"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All categories</option>
              {SERVICE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nameEn}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Filter history by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">All statuses</option>
              <option value="RESOLVED">Resolved</option>
              <option value="PARTIALLY_RESOLVED">Partial</option>
              <option value="DISPUTED">Disputed</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Sort service history"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as HistorySortOption);
                setPage(1);
              }}
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="amount_high">Highest amount</option>
              <option value="amount_low">Lowest amount</option>
            </Select>
          </div>
        </div>
      </Card>

      {result.items.length === 0 ? (
        <EmptyState
          title="No history records match"
          description={
            allItems.length === 0
              ? 'Completed and closed service jobs will appear here automatically as permanent records.'
              : 'Adjust your search or filters to view other history records.'
          }
          actionLabel={allItems.length > 0 ? 'Clear filters' : undefined}
          onAction={allItems.length > 0 ? reset : undefined}
        />
      ) : (
        <div className="space-y-3">
          {result.items.map((item) => {
            const cat = SERVICE_CATEGORIES.find((c) => c.id === item.categoryId);
            const dateStr = (() => {
              const d = new Date(item.date);
              return Number.isNaN(d.getTime())
                ? 'Recorded'
                : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
            })();
            const tone =
              item.status === 'RESOLVED' || item.status === 'USER_CONFIRMED_RESOLVED'
                ? 'success'
                : item.status === 'DISPUTED' || item.hasDiscrepancy
                  ? 'danger'
                  : item.status === 'CANCELLED'
                    ? 'neutral'
                    : 'warning';

            return (
              <Card key={item.id} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[var(--brand)]">
                        {item.repairId}
                      </span>
                      <StatusBadge tone={tone} label={formatStatusLabel(item.status)} />
                      {item.hasDiscrepancy && (
                        <StatusBadge tone="danger" label="Price Discrepancy" />
                      )}
                      {item.isDemo && <StatusBadge tone="neutral" label="Sample" />}
                    </div>
                    <h3 className="text-sm font-bold text-[var(--ink)]">
                      {cat?.nameEn || item.categoryId} · {item.subcategory}
                    </h3>
                    <p className="text-xs leading-relaxed text-[var(--muted)]">{item.problemText}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-display text-base font-bold text-[var(--ink)]">
                      ₹{item.amount}
                    </p>
                    <p className="text-[11px] text-[var(--muted)]">{dateStr}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-3 text-[var(--muted)]">
                    <span>
                      {mode === 'customer' ? 'Professional: ' : 'Customer: '}
                      <strong className="text-[var(--ink)]">{item.counterpartyName}</strong>
                    </span>
                    {typeof item.rating === 'number' && item.rating > 0 && (
                      <span className="inline-flex items-center gap-1 text-[var(--ink)]">
                        <Star className="h-3.5 w-3.5 fill-current text-[var(--amber)]" aria-hidden="true" />
                        <span>{item.rating}/5</span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {item.card && onViewCard && (
                      <Button variant="outline" size="sm" onClick={() => onViewCard(item.card!)}>
                        View Service Card
                      </Button>
                    )}
                    {!item.card && onOpenRequest && (
                      <Button variant="outline" size="sm" onClick={() => onOpenRequest(item.requestId)}>
                        Open Booking
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}

          {result.totalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-xs">
              <span className="text-[var(--muted)]">
                Page {result.page} of {result.totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={result.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={result.page >= result.totalPages}
                  onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
