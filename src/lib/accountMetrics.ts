import type {
  BookingStatus,
  ComplaintRecord,
  RepairCardRecord,
  ServiceRequestRecord,
} from '../types';

export const TERMINAL_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'USER_CONFIRMED_RESOLVED',
  'PARTIALLY_RESOLVED',
  'CANCELLED',
  'CLOSED',
]);

export const COMPLETED_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'COMPLETED_PROVIDER_REPORTED',
  'USER_CONFIRMED_RESOLVED',
  'PARTIALLY_RESOLVED',
  'CLOSED',
]);

export const ACTIVE_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>([
  'DRAFT',
  'SUBMITTED',
  'MATCHING',
  'SENT_TO_PROVIDERS',
  'PROVISIONALLY_ACCEPTED',
  'SLOT_NEGOTIATION',
  'MUTUAL_SLOT_ACCEPTED',
  'AGREEMENT_CONFIRMATION',
  'CHAT_OPEN',
  'MUTUAL_AGREEMENT_PENDING',
  'CONFIRMED',
  'PROVIDER_ARRIVED',
  'START_OTP_VERIFIED',
  'BEFORE_EVIDENCE_PENDING',
  'INSPECTION',
  'ESTIMATE_PENDING',
  'ESTIMATE_APPROVED',
  'IN_PROGRESS',
  'AFTER_EVIDENCE_PENDING',
  'COMPLETION_PENDING',
  'REOPENED',
]);

export interface CustomerOverviewMetrics {
  totalBookings: number;
  activeBookings: number;
  completedServices: number;
  cancelledBookings: number;
  pendingActions: number;
  disputedCount: number;
  savedProsCount: number;
  openComplaintsCount: number;
  recentActivity: Array<{
    id: string;
    at: string;
    title: string;
    subtitle: string;
    kind: 'request' | 'card' | 'complaint';
    requestId?: string;
    status: string;
  }>;
}

export interface ProOverviewMetrics {
  newRequests: number;
  pendingResponses: number;
  confirmedAppointments: number;
  activeJobs: number;
  completedJobs: number;
  cancelledJobs: number;
  disputedJobs: number;
  openComplaints: number;
  averageRating: number;
  ratedCount: number;
  recentActivity: Array<{
    id: string;
    at: string;
    title: string;
    subtitle: string;
    kind: 'request' | 'card' | 'complaint';
    requestId?: string;
    status: string;
  }>;
}

export interface ProEarningsTransaction {
  id: string;
  repairId: string;
  date: string;
  categoryId: string;
  subcategory: string;
  status: string;
  visitCharge: number;
  approvedEstimate: number;
  reportedTotal: number;
  customerConfirmedAmount: number;
  hasDiscrepancy: boolean;
  settlementNote: string;
}

export interface MonthlyEarningsSummary {
  monthKey: string;
  label: string;
  jobCount: number;
  reportedTotal: number;
  confirmedTotal: number;
}

export interface ProEarningsSummary {
  completedJobCount: number;
  completedReportedTotal: number;
  customerConfirmedTotal: number;
  pendingEstimateTotal: number;
  discrepancyCount: number;
  monthlySummaries: MonthlyEarningsSummary[];
  transactions: ProEarningsTransaction[];
  onlinePaymentsEnabled: false;
  bankPayoutsEnabled: false;
}

export type HistorySortOption = 'newest' | 'oldest' | 'amount_high' | 'amount_low';

export interface HistoryFilterOptions {
  search?: string;
  categoryId?: string;
  status?: string;
  sort?: HistorySortOption;
  page?: number;
  pageSize?: number;
}

export interface UnifiedHistoryItem {
  id: string;
  repairId: string;
  requestId: string;
  date: string;
  categoryId: string;
  subcategory: string;
  problemText: string;
  counterpartyName: string;
  status: string;
  resolutionStatus: string;
  amount: number;
  visitCharge: number;
  rating?: number;
  hasDiscrepancy: boolean;
  source: 'CARD' | 'REQUEST';
  isDemo?: boolean;
  card?: RepairCardRecord;
  request?: ServiceRequestRecord;
}

export function isRequestPendingCustomerAction(req: ServiceRequestRecord): boolean {
  return (
    req.status === 'MUTUAL_AGREEMENT_PENDING' &&
    (req.userAgreedVersion || 0) < (req.agreementVersion || 0)
  ) ||
    req.status === 'SLOT_NEGOTIATION' ||
    req.status === 'ESTIMATE_PENDING' ||
    req.status === 'COMPLETED_PROVIDER_REPORTED' ||
    req.status === 'COMPLETION_PENDING';
}

export function isRequestPendingProAction(req: ServiceRequestRecord): boolean {
  return (
    (req.status === 'MUTUAL_AGREEMENT_PENDING' &&
      (req.proAgreedVersion || 0) < (req.agreementVersion || 0)) ||
    req.status === 'SLOT_NEGOTIATION' ||
    req.status === 'PROVISIONALLY_ACCEPTED'
  );
}

export function computeCustomerOverviewMetrics(
  requests: ServiceRequestRecord[],
  repairCards: RepairCardRecord[],
  complaints: ComplaintRecord[],
  savedProfessionalIds: string[] = []
): CustomerOverviewMetrics {
  const cardRequestIds = new Set(repairCards.map((c) => c.requestId).filter(Boolean));
  const extraCompletedFromRequests = requests.filter(
    (r) => COMPLETED_BOOKING_STATUSES.has(r.status) && !cardRequestIds.has(r.id)
  ).length;

  const activeBookings = requests.filter((r) => ACTIVE_BOOKING_STATUSES.has(r.status)).length;
  const cancelledBookings = requests.filter((r) => r.status === 'CANCELLED').length;
  const disputedCount = requests.filter((r) => r.status === 'DISPUTED').length;
  const pendingActions = requests.filter(isRequestPendingCustomerAction).length;
  const openComplaintsCount = complaints.filter(
    (c) => c.status !== 'RESOLVED' && c.status !== 'CLOSED'
  ).length;

  const activity: CustomerOverviewMetrics['recentActivity'] = [];
  for (const r of requests) {
    const latest = r.timeline?.[r.timeline.length - 1];
    activity.push({
      id: `req-${r.id}`,
      at: latest?.at || r.updatedAt || r.createdAt,
      title: `${r.repairId} · ${formatStatusLabel(r.status)}`,
      subtitle: latest?.label || r.problemText.slice(0, 90),
      kind: 'request',
      requestId: r.id,
      status: r.status,
    });
  }
  for (const c of repairCards) {
    activity.push({
      id: `card-${c.id}`,
      at: c.updatedAt || c.createdAt,
      title: `Service Card ${c.id}`,
      subtitle: `${c.proName} · ${c.subcategory || c.categoryId}`,
      kind: 'card',
      requestId: c.requestId,
      status: c.resolutionStatus,
    });
  }
  for (const cmp of complaints) {
    activity.push({
      id: `cmp-${cmp.id}`,
      at: cmp.updatedAt || cmp.createdAt,
      title: `Issue ${cmp.id} · ${formatStatusLabel(cmp.status)}`,
      subtitle: cmp.reason,
      kind: 'complaint',
      requestId: cmp.requestId,
      status: cmp.status,
    });
  }

  activity.sort((a, b) => Date.parse(b.at || '') - Date.parse(a.at || ''));

  return {
    totalBookings: Math.max(requests.length, requests.length + repairCards.filter((c) => !requests.some((r) => r.id === c.requestId)).length),
    activeBookings,
    completedServices: repairCards.length + extraCompletedFromRequests,
    cancelledBookings,
    pendingActions,
    disputedCount,
    savedProsCount: savedProfessionalIds.length,
    openComplaintsCount,
    recentActivity: activity.slice(0, 6),
  };
}

export function computeProOverviewMetrics(
  proUid: string,
  requests: ServiceRequestRecord[],
  repairCards: RepairCardRecord[],
  complaints: ComplaintRecord[]
): ProOverviewMetrics {
  const newRequests = requests.filter(
    (r) =>
      r.status === 'SENT_TO_PROVIDERS' &&
      !r.assignedProId &&
      r.invitations.some((inv) => inv.proId === proUid && inv.status === 'PENDING')
  ).length;

  const assigned = requests.filter((r) => r.assignedProId === proUid);
  const pendingResponses = assigned.filter(isRequestPendingProAction).length;
  const confirmedAppointments = assigned.filter((r) => r.status === 'CONFIRMED').length;
  const activeJobs = assigned.filter((r) =>
    [
      'CONFIRMED',
      'PROVIDER_ARRIVED',
      'START_OTP_VERIFIED',
      'BEFORE_EVIDENCE_PENDING',
      'INSPECTION',
      'ESTIMATE_PENDING',
      'ESTIMATE_APPROVED',
      'IN_PROGRESS',
      'AFTER_EVIDENCE_PENDING',
      'COMPLETION_PENDING',
      'REOPENED',
    ].includes(r.status)
  ).length;
  const cancelledJobs = assigned.filter((r) => r.status === 'CANCELLED').length;
  const disputedJobs = assigned.filter((r) => r.status === 'DISPUTED').length;

  const proCards = repairCards.filter((c) => !proUid || c.proId === proUid);
  const cardReqIds = new Set(proCards.map((c) => c.requestId).filter(Boolean));
  const extraCompleted = assigned.filter(
    (r) => COMPLETED_BOOKING_STATUSES.has(r.status) && !cardReqIds.has(r.id)
  ).length;

  const ratedCards = proCards.filter((c) => c.feedback && typeof c.feedback.rating === 'number' && c.feedback.rating > 0);
  const averageRating =
    ratedCards.length > 0
      ? Number(
          (ratedCards.reduce((sum, c) => sum + (c.feedback?.rating || 0), 0) / ratedCards.length).toFixed(1)
        )
      : 0;

  const openComplaints = complaints.filter(
    (c) => (!proUid || c.againstProId === proUid) && c.status !== 'RESOLVED' && c.status !== 'CLOSED'
  ).length;

  const activity: ProOverviewMetrics['recentActivity'] = [];
  for (const r of assigned) {
    const latest = r.timeline?.[r.timeline.length - 1];
    activity.push({
      id: `req-${r.id}`,
      at: latest?.at || r.updatedAt || r.createdAt,
      title: `${r.repairId} · ${formatStatusLabel(r.status)}`,
      subtitle: latest?.label || r.problemText.slice(0, 90),
      kind: 'request',
      requestId: r.id,
      status: r.status,
    });
  }
  for (const c of proCards) {
    activity.push({
      id: `card-${c.id}`,
      at: c.updatedAt || c.createdAt,
      title: `Completed Record ${c.id}`,
      subtitle: `${c.subcategory || c.categoryId} · ${formatStatusLabel(c.resolutionStatus)}`,
      kind: 'card',
      requestId: c.requestId,
      status: c.resolutionStatus,
    });
  }
  activity.sort((a, b) => Date.parse(b.at || '') - Date.parse(a.at || ''));

  return {
    newRequests,
    pendingResponses,
    confirmedAppointments,
    activeJobs,
    completedJobs: proCards.length + extraCompleted,
    cancelledJobs,
    disputedJobs,
    openComplaints,
    averageRating,
    ratedCount: ratedCards.length,
    recentActivity: activity.slice(0, 6),
  };
}

/**
 * Calculates professional earnings strictly from authoritative recorded job data.
 * Never fabricates payouts, bank settlements, or external gateway transactions.
 */
export function computeProEarningsSummary(
  proUid: string,
  requests: ServiceRequestRecord[],
  repairCards: RepairCardRecord[]
): ProEarningsSummary {
  const proCards = repairCards.filter((c) => !proUid || c.proId === proUid);
  const proAssigned = requests.filter((r) => !proUid || r.assignedProId === proUid);
  const cardReqIds = new Set(proCards.map((c) => c.requestId).filter(Boolean));

  const transactions: ProEarningsTransaction[] = [];
  let completedReportedTotal = 0;
  let customerConfirmedTotal = 0;
  let discrepancyCount = 0;

  for (const card of proCards) {
    const reported = Math.max(0, Number(card.finalReportedPrice || 0));
    const confirmed = Math.max(0, Number(card.customerConfirmedPaid || 0));
    const hasDiscrepancy = Boolean(card.hasPriceDiscrepancy) || (confirmed > 0 && reported !== confirmed);

    completedReportedTotal += reported;
    customerConfirmedTotal += confirmed;
    if (hasDiscrepancy) discrepancyCount += 1;

    transactions.push({
      id: `txn-${card.id}`,
      repairId: card.id,
      date: card.updatedAt || card.createdAt,
      categoryId: card.categoryId,
      subcategory: card.subcategory || card.categoryId,
      status: card.resolutionStatus,
      visitCharge: Math.max(0, Number(card.visitCharge || 0)),
      approvedEstimate: Math.max(0, Number(card.approvedEstimate || card.initialEstimate || 0)),
      reportedTotal: reported,
      customerConfirmedAmount: confirmed,
      hasDiscrepancy,
      settlementNote: 'Recorded directly from service card · Online settlement not yet enabled',
    });
  }

  let pendingEstimateTotal = 0;
  for (const req of proAssigned) {
    if (cardReqIds.has(req.id)) continue;
    if (COMPLETED_BOOKING_STATUSES.has(req.status)) {
      const reported = Math.max(0, Number(req.finalReportedPrice || req.approvedEstimate || req.visitCharge || 0));
      const confirmed = Math.max(0, Number(req.customerConfirmedPaid || 0));
      completedReportedTotal += reported;
      customerConfirmedTotal += confirmed;
      const hasDiscrepancy = confirmed > 0 && reported !== confirmed;
      if (hasDiscrepancy) discrepancyCount += 1;
      transactions.push({
        id: `txn-${req.id}`,
        repairId: req.repairId,
        date: req.updatedAt || req.createdAt,
        categoryId: req.categoryId,
        subcategory: req.subcategory || req.categoryId,
        status: req.status,
        visitCharge: Math.max(0, Number(req.visitCharge || 0)),
        approvedEstimate: Math.max(0, Number(req.approvedEstimate || req.initialEstimate || 0)),
        reportedTotal: reported,
        customerConfirmedAmount: confirmed,
        hasDiscrepancy,
        settlementNote: 'Recorded from booking log · Online settlement not yet enabled',
      });
    } else if (ACTIVE_BOOKING_STATUSES.has(req.status)) {
      const estimate = Math.max(
        0,
        Number(req.approvedEstimate || req.initialEstimate || req.visitCharge || 0)
      );
      pendingEstimateTotal += estimate;
    }
  }

  transactions.sort((a, b) => Date.parse(b.date || '') - Date.parse(a.date || ''));

  const monthlyMap = new Map<string, MonthlyEarningsSummary>();
  for (const t of transactions) {
    const dt = new Date(t.date);
    const valid = !Number.isNaN(dt.getTime());
    const monthKey = valid
      ? `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
      : 'unknown';
    const label = valid
      ? dt.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
      : 'Undated';
    const existing = monthlyMap.get(monthKey) || {
      monthKey,
      label,
      jobCount: 0,
      reportedTotal: 0,
      confirmedTotal: 0,
    };
    existing.jobCount += 1;
    existing.reportedTotal += t.reportedTotal;
    existing.confirmedTotal += t.customerConfirmedAmount;
    monthlyMap.set(monthKey, existing);
  }

  const monthlySummaries = Array.from(monthlyMap.values()).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey)
  );

  return {
    completedJobCount: transactions.length,
    completedReportedTotal,
    customerConfirmedTotal,
    pendingEstimateTotal,
    discrepancyCount,
    monthlySummaries,
    transactions,
    onlinePaymentsEnabled: false,
    bankPayoutsEnabled: false,
  };
}

export function buildUnifiedHistory(
  mode: 'customer' | 'pro',
  repairCards: RepairCardRecord[],
  requests: ServiceRequestRecord[],
  ownerUid?: string
): UnifiedHistoryItem[] {
  const items: UnifiedHistoryItem[] = [];
  const cardReqIds = new Set<string>();

  for (const c of repairCards) {
    if (mode === 'pro' && ownerUid && c.proId !== ownerUid) continue;
    if (mode === 'customer' && ownerUid && c.userId !== ownerUid) continue;
    if (c.requestId) cardReqIds.add(c.requestId);
    items.push({
      id: c.id,
      repairId: c.id,
      requestId: c.requestId,
      date: c.updatedAt || c.createdAt,
      categoryId: c.categoryId,
      subcategory: c.subcategory || c.categoryId,
      problemText: c.problemText,
      counterpartyName: mode === 'customer' ? c.proName : 'Verified Customer',
      status: c.resolutionStatus,
      resolutionStatus: c.resolutionStatus,
      amount: Number(c.customerConfirmedPaid || c.finalReportedPrice || c.visitCharge || 0),
      visitCharge: Number(c.visitCharge || 0),
      rating: c.feedback?.rating,
      hasDiscrepancy: Boolean(c.hasPriceDiscrepancy),
      source: 'CARD',
      isDemo: c.isDemo,
      card: c,
    });
  }

  for (const r of requests) {
    if (cardReqIds.has(r.id)) continue;
    if (mode === 'pro' && ownerUid && r.assignedProId !== ownerUid) continue;
    if (mode === 'customer' && ownerUid && r.userId !== ownerUid) continue;
    if (
      COMPLETED_BOOKING_STATUSES.has(r.status) ||
      r.status === 'CANCELLED' ||
      r.status === 'DISPUTED'
    ) {
      items.push({
        id: r.id,
        repairId: r.repairId,
        requestId: r.id,
        date: r.updatedAt || r.createdAt,
        categoryId: r.categoryId,
        subcategory: r.subcategory || r.categoryId,
        problemText: r.problemText,
        counterpartyName:
          mode === 'customer' ? r.assignedProName || 'Unassigned' : 'Customer Reference #' + r.userId.slice(-4),
        status: r.status,
        resolutionStatus: r.resolution || r.status,
        amount: Number(r.customerConfirmedPaid || r.finalReportedPrice || r.approvedEstimate || r.visitCharge || 0),
        visitCharge: Number(r.visitCharge || 0),
        rating: r.feedback?.rating,
        hasDiscrepancy:
          Boolean(r.customerConfirmedPaid && r.finalReportedPrice && r.customerConfirmedPaid !== r.finalReportedPrice),
        source: 'REQUEST',
        isDemo: r.isDemo,
        request: r,
      });
    }
  }

  return items;
}

export function filterAndPaginateHistory(
  items: UnifiedHistoryItem[],
  options: HistoryFilterOptions
): {
  items: UnifiedHistoryItem[];
  total: number;
  page: number;
  totalPages: number;
} {
  const search = (options.search || '').trim().toLowerCase();
  const categoryId = (options.categoryId || '').trim();
  const status = (options.status || '').trim();
  const sort: HistorySortOption = options.sort || 'newest';
  const pageSize = Math.max(1, options.pageSize || 6);

  const filtered = items.filter((item) => {
    if (categoryId && categoryId !== 'ALL' && item.categoryId !== categoryId) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (search) {
      const hay = `${item.repairId} ${item.problemText} ${item.subcategory} ${item.counterpartyName} ${item.status}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'oldest') return Date.parse(a.date || '') - Date.parse(b.date || '');
    if (sort === 'amount_high') return b.amount - a.amount;
    if (sort === 'amount_low') return a.amount - b.amount;
    return Date.parse(b.date || '') - Date.parse(a.date || '');
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, options.page || 1), totalPages);
  const start = (page - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    totalPages,
  };
}

export function formatStatusLabel(status: string): string {
  if (!status) return 'Pending';
  return status
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
