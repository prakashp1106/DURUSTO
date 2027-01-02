/**
 * Express Router for the DURUSTO Admin Control Centre (`/api/admin/*`).
 *
 * Every route strictly enforces:
 *   1. Rate limiting (`securityAdminLimiter`)
 *   2. Cryptographically verified Firebase ID token (`verifyFirebaseIdToken`)
 *   3. App Check verification when enforced (`verifyAppCheck`)
 *   4. Exact server-side developer UID allowlist (`requireDeveloperAdmin`)
 *   5. Fresh sign-in window (`requireRecentAuth`) on every state-changing mutation
 *   6. `Cache-Control: no-store` on every response
 *   7. Idempotency-Key checking on mutations (409 on payload mismatch)
 */
import express, { type RequestHandler } from 'express';
import {
  ADMIN_IDEMPOTENCY_KEY_RE,
  AdminBookingInterventionSchema,
  AdminComplaintAssignSchema,
  AdminCustomerStatusSchema,
  AdminDateRangeSchema,
  AdminProVerificationSchema,
  AdminStoreUnavailableError,
  AdminTaxonomyUpdateSchema,
  applyAdminProAction,
  buildAdminAnalytics,
  buildAdminOverview,
  buildAdminTaxonomy,
  buildAnalyticsCsv,
  buildGovernanceConfigSummary,
  checkAdminIdempotency,
  getAdminDataStore,
  logSecurityEvent,
  saveAdminIdempotency,
  type AdminAuditEntry,
} from './adminControlCentre';
import {
  requireDeveloperAdmin,
  requireRecentAuth,
  verifyAppCheck,
  verifyFirebaseIdToken,
  type AuthedRequest,
} from './auth';
import { getActiveComplaintStore, sanitizeComplaintForViewer } from './complaints';
import { getRecentRuntimeEvents, getRuntimeEventSummary, prototypePollutionGuard } from './security';

export interface AdminRouterDeps {
  limiter: RequestHandler;
  isProd: boolean;
  getAuthStatus: () => Record<string, unknown>;
  getAuthorityStatus: () => Record<string, unknown>;
  getRateLimitStatus: () => Record<string, unknown>;
  getBudgetGuardStatus: () => Record<string, unknown>;
  getMapplsStatus: () => { configured: boolean; authMode: string };
  hasGeminiKey: () => boolean;
  hasCloudinary: () => boolean;
  isOtpSecretConfigured: () => boolean;
}

function getIdempotencyKey(req: AuthedRequest): { ok: true; key?: string } | { ok: false } {
  const raw = req.headers['idempotency-key'];
  if (raw === undefined || raw === '') return { ok: true, key: undefined };
  if (typeof raw !== 'string' || !ADMIN_IDEMPOTENCY_KEY_RE.test(raw.trim())) {
    return { ok: false };
  }
  return { ok: true, key: raw.trim() };
}

function handleStoreError(res: express.Response, err: unknown) {
  if (err instanceof AdminStoreUnavailableError) {
    return res.status(503).json({
      ok: false,
      dataState: 'DATABASE_UNAVAILABLE',
      code: 'DATA_STORE_UNAVAILABLE',
      blocker: err.code === 'IAM_OR_CREDENTIALS_UNAVAILABLE' ? 'STARTER_TIER_NO_IAM' : 'FIRESTORE_ERROR',
      message: err.message,
    });
  }
  return res.status(500).json({
    ok: false,
    code: 'INTERNAL_ADMIN_ERROR',
    message: 'Unexpected server error handling admin request.',
  });
}

function paginate<T>(items: T[], rawPage: unknown, rawPageSize: unknown) {
  const page = Math.max(1, Math.min(1000, Number(rawPage) || 1));
  const pageSize = Math.max(1, Math.min(100, Number(rawPageSize) || 20));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: { page: safePage, pageSize, total, totalPages },
  };
}

export function createAdminControlCentreRouter(deps: AdminRouterDeps) {
  const router = express.Router();

  // Baseline guard for every route in this router
  router.use(
    deps.limiter,
    verifyFirebaseIdToken,
    verifyAppCheck,
    requireDeveloperAdmin,
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    }
  );

  // A. Executive Overview
  router.get('/overview', async (req: AuthedRequest, res) => {
    const parsedRange = AdminDateRangeSchema.safeParse(req.query.range || '30d');
    const range = parsedRange.success ? parsedRange.data : '30d';
    const result = await buildAdminOverview(range);
    return res.status(result.statusCode).json(result);
  });

  // B. Professional Management & Verification
  router.get('/professionals', async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'ALL';
    const categoryFilter = typeof req.query.category === 'string' ? req.query.category.trim() : 'ALL';
    try {
      const store = getAdminDataStore();
      const all = await store.listProfessionals();
      const filtered = all.filter((p) => {
        if (statusFilter === 'PENDING' && (p.isEligible || p.verificationStatus === 'Verification Rejected' || p.suspended)) return false;
        if (statusFilter === 'ELIGIBLE' && (!p.isEligible || p.suspended || p.deactivated)) return false;
        if (statusFilter === 'SUSPENDED' && !p.suspended && p.verificationStatus !== 'Temporarily Suspended') return false;
        if (statusFilter === 'REJECTED' && p.verificationStatus !== 'Verification Rejected') return false;
        if (statusFilter === 'REVERIFY' && p.verificationStatus !== 'Reverification Required') return false;
        if (categoryFilter !== 'ALL' && p.primaryCategory !== categoryFilter && !p.secondaryCategories.includes(categoryFilter)) return false;
        if (search) {
          const hay = `${p.displayName} ${p.uid} ${p.locality} ${p.state} ${p.primaryCategory}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
      const paged = paginate(filtered, req.query.page, req.query.pageSize);
      return res.json({
        ok: true,
        dataState: all.length === 0 ? 'EMPTY' : 'OK',
        source: store.mode,
        truncated: all.length >= 200,
        privacyNotice: 'Identity numbers (Aadhaar/PAN) and residential addresses are strictly redacted.',
        ...paged,
      });
    } catch (err) {
      return handleStoreError(res, err);
    }
  });

  router.post(
    '/professionals/:proId/verification',
    requireRecentAuth(),
    prototypePollutionGuard,
    async (req: AuthedRequest, res) => {
      const proId = String(req.params.proId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(proId)) {
        return res.status(400).json({ ok: false, code: 'INVALID_PRO_ID', message: 'Invalid professional identifier.' });
      }
      const parsed = AdminProVerificationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_VERIFICATION_REQUEST',
          message: parsed.error.issues[0]?.message || 'Provide valid action, reason (>=5 chars), and confirm: true.',
        });
      }
      const idem = getIdempotencyKey(req);
      if (!idem.ok) {
        return res.status(400).json({ ok: false, code: 'INVALID_IDEMPOTENCY_KEY', message: 'Malformed Idempotency-Key header.' });
      }
      const check = checkAdminIdempotency(req.auth!.uid, `pro_verify:${proId}`, idem.key, parsed.data);
      if (check.state === 'MISMATCH') {
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', message: 'Idempotency key reused with a different request payload.' });
      }
      if (check.state === 'REPLAY') {
        return res.json({ ...check.response, idempotentReplay: true });
      }
      const mapped = applyAdminProAction(parsed.data.action);
      try {
        const updated = await getAdminDataStore().updateProfessionalVerification({
          proId,
          actorUid: req.auth!.uid,
          action: parsed.data.action,
          targetStatus: mapped.status,
          isEligible: mapped.isEligible,
          reason: parsed.data.reason,
          requestId: req.requestId,
        });
        if (!updated) {
          return res.status(404).json({ ok: false, code: 'PROFESSIONAL_NOT_FOUND', message: 'Professional record not found.' });
        }
        logSecurityEvent({
          level: 'INFO',
          code: 'ADMIN_PRO_VERIFICATION_UPDATED',
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          statusCode: 200,
          meta: { targetProId: proId, action: parsed.data.action, toStatus: mapped.status },
        });
        const responseBody = { ok: true, professional: updated };
        saveAdminIdempotency(req.auth!.uid, `pro_verify:${proId}`, idem.key, parsed.data, responseBody);
        return res.json(responseBody);
      } catch (err) {
        return handleStoreError(res, err);
      }
    }
  );

  // C. Customer Management
  router.get('/customers', async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'ALL';
    try {
      const store = getAdminDataStore();
      const all = await store.listCustomers();
      const filtered = all.filter((c) => {
        if (statusFilter !== 'ALL' && c.accountStatus !== statusFilter) return false;
        if (search) {
          const hay = `${c.displayName} ${c.uid} ${c.maskedEmail} ${c.locality} ${c.state}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
      const paged = paginate(filtered, req.query.page, req.query.pageSize);
      return res.json({
        ok: true,
        dataState: all.length === 0 ? 'EMPTY' : 'OK',
        source: store.mode,
        truncated: all.length >= 200,
        privacyNotice: 'Emails/phones are masked; private street addresses and coordinates are never exposed.',
        ...paged,
      });
    } catch (err) {
      return handleStoreError(res, err);
    }
  });

  router.post(
    '/customers/:uid/status',
    requireRecentAuth(),
    prototypePollutionGuard,
    async (req: AuthedRequest, res) => {
      const targetUid = String(req.params.uid || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
        return res.status(400).json({ ok: false, code: 'INVALID_UID', message: 'Invalid customer identifier.' });
      }
      const parsed = AdminCustomerStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_CUSTOMER_ACTION',
          message: parsed.error.issues[0]?.message || 'Provide valid action, reason, and confirm: true.',
        });
      }
      if (targetUid === req.auth!.uid && parsed.data.action !== 'ADD_NOTE') {
        return res.status(409).json({ ok: false, code: 'SELF_MODIFICATION_BLOCKED', message: 'Administrators cannot restrict or suspend their own account.' });
      }
      const idem = getIdempotencyKey(req);
      if (!idem.ok) {
        return res.status(400).json({ ok: false, code: 'INVALID_IDEMPOTENCY_KEY', message: 'Malformed Idempotency-Key header.' });
      }
      const check = checkAdminIdempotency(req.auth!.uid, `cust_status:${targetUid}`, idem.key, parsed.data);
      if (check.state === 'MISMATCH') {
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', message: 'Idempotency key reused with a different request payload.' });
      }
      if (check.state === 'REPLAY') {
        return res.json({ ...check.response, idempotentReplay: true });
      }
      try {
        const updated = await getAdminDataStore().updateCustomerStatus({
          uid: targetUid,
          actorUid: req.auth!.uid,
          action: parsed.data.action,
          reason: parsed.data.reason,
          note: parsed.data.note,
          requestId: req.requestId,
        });
        if (!updated) {
          return res.status(404).json({ ok: false, code: 'CUSTOMER_NOT_FOUND', message: 'Customer account not found or protected.' });
        }
        logSecurityEvent({
          level: 'INFO',
          code: 'ADMIN_CUSTOMER_STATUS_UPDATED',
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          statusCode: 200,
          meta: { targetUid, action: parsed.data.action },
        });
        const responseBody = { ok: true, customer: updated };
        saveAdminIdempotency(req.auth!.uid, `cust_status:${targetUid}`, idem.key, parsed.data, responseBody);
        return res.json(responseBody);
      } catch (err) {
        return handleStoreError(res, err);
      }
    }
  );

  // D. Booking Operations
  router.get('/bookings', async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'ALL';
    try {
      const store = getAdminDataStore();
      const all = await store.listBookings();
      const filtered = all.filter((b) => {
        if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
        if (search) {
          const hay = `${b.repairId} ${b.id} ${b.userName} ${b.assignedProName || ''} ${b.categoryId} ${b.coarseLocality}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
      const paged = paginate(filtered, req.query.page, req.query.pageSize);
      return res.json({
        ok: true,
        dataState: all.length === 0 ? 'EMPTY' : 'OK',
        source: store.mode,
        truncated: all.length >= 250,
        privacyNotice: 'Only coarse locality / PIN-3 prefix is shown. Exact customer addresses and coordinates are never exposed.',
        ...paged,
      });
    } catch (err) {
      return handleStoreError(res, err);
    }
  });

  router.post(
    '/bookings/:requestId/intervene',
    requireRecentAuth(),
    prototypePollutionGuard,
    async (req: AuthedRequest, res) => {
      const requestId = String(req.params.requestId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(requestId)) {
        return res.status(400).json({ ok: false, code: 'INVALID_REQUEST_ID', message: 'Invalid booking identifier.' });
      }
      const parsed = AdminBookingInterventionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_INTERVENTION',
          message: parsed.error.issues[0]?.message || 'Provide valid action, reason (>=8 chars), and confirm: true.',
        });
      }
      const idem = getIdempotencyKey(req);
      if (!idem.ok) {
        return res.status(400).json({ ok: false, code: 'INVALID_IDEMPOTENCY_KEY', message: 'Malformed Idempotency-Key header.' });
      }
      const check = checkAdminIdempotency(req.auth!.uid, `booking_int:${requestId}`, idem.key, parsed.data);
      if (check.state === 'MISMATCH') {
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', message: 'Idempotency key reused with a different request payload.' });
      }
      if (check.state === 'REPLAY') {
        return res.json({ ...check.response, idempotentReplay: true });
      }
      try {
        const result = await getAdminDataStore().interveneBooking({
          requestId,
          actorUid: req.auth!.uid,
          action: parsed.data.action,
          reason: parsed.data.reason,
          requestIdHeader: req.requestId,
        });
        if (!result.ok) {
          return res.status(result.code === 'NOT_FOUND' ? 404 : 409).json({
            ok: false,
            code: result.code,
            message: result.message,
          });
        }
        logSecurityEvent({
          level: 'INFO',
          code: 'ADMIN_BOOKING_INTERVENTION',
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          statusCode: 200,
          meta: { bookingId: requestId, action: parsed.data.action },
        });
        const responseBody = { ok: true, booking: result.booking };
        saveAdminIdempotency(req.auth!.uid, `booking_int:${requestId}`, idem.key, parsed.data, responseBody);
        return res.json(responseBody);
      } catch (err) {
        return handleStoreError(res, err);
      }
    }
  );

  // E. Complaints queue & reviewer assignment (transitions & messages reuse existing /api/complaints/*)
  router.get('/complaints', async (req: AuthedRequest, res) => {
    try {
      const store = getActiveComplaintStore();
      const rows = await store.listComplaints({
        viewerUid: req.auth!.uid,
        viewerRole: 'ADMIN',
        status: typeof req.query.status === 'string' && req.query.status !== 'ALL' ? req.query.status : undefined,
        category: typeof req.query.category === 'string' && req.query.category !== 'ALL' ? req.query.category : undefined,
        severity: typeof req.query.severity === 'string' && req.query.severity !== 'ALL' ? req.query.severity : undefined,
        fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
        limit: 100,
      });
      const reviewersById =
        rows.length > 0
          ? await getAdminDataStore()
              .getComplaintReviewers(rows.map((r) => r.id))
              .catch(() => ({} as Record<string, string>))
          : ({} as Record<string, string>);
      const sanitized = rows.map((r) =>
        sanitizeComplaintForViewer(
          {
            ...r,
            ...(reviewersById[r.id] ? { assignedReviewer: reviewersById[r.id] } : {}),
          },
          'ADMIN'
        )
      );
      const paged = paginate(sanitized, req.query.page, req.query.pageSize);
      return res.json({
        ok: true,
        dataState: rows.length === 0 ? 'EMPTY' : 'OK',
        source: store.mode,
        truncated: rows.length >= 100,
        ...paged,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      if (lower.includes('failed_precondition') || lower.includes('requires an index') || lower.includes('missing index')) {
        return res.status(503).json({
          ok: false,
          dataState: 'DATABASE_UNAVAILABLE',
          code: 'COMPLAINT_QUERY_INDEX_REQUIRED',
          blocker: 'MISSING_INDEX',
          message: 'A composite Firestore index is required for the selected complaint filter combination. Try fewer filters or deploy firestore.indexes.json.',
        });
      }
      if (
        lower.includes('permission_denied') ||
        lower.includes('could not load the default credentials') ||
        lower.includes('missing_project_id') ||
        lower.includes('iam_or_credentials_unavailable')
      ) {
        return res.status(503).json({
          ok: false,
          dataState: 'DATABASE_UNAVAILABLE',
          code: 'COMPLAINT_STORE_UNAVAILABLE',
          blocker: 'STARTER_TIER_NO_IAM',
          message: 'Server-side complaint store is unavailable on Starter Tier (requires Firestore Admin IAM).',
        });
      }
      return res.status(503).json({
        ok: false,
        dataState: 'DATABASE_UNAVAILABLE',
        code: 'COMPLAINT_STORE_ERROR',
        blocker: 'FIRESTORE_ERROR',
        message: 'Could not query complaints from Firestore right now.',
      });
    }
  });

  router.post(
    '/complaints/:complaintId/assign',
    requireRecentAuth(),
    prototypePollutionGuard,
    async (req: AuthedRequest, res) => {
      const complaintId = String(req.params.complaintId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,80}$/.test(complaintId)) {
        return res.status(400).json({ ok: false, code: 'INVALID_COMPLAINT_ID', message: 'Invalid complaint identifier.' });
      }
      const parsed = AdminComplaintAssignSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ ok: false, code: 'INVALID_ASSIGNMENT', message: 'Provide a valid reviewer label.' });
      }
      const idem = getIdempotencyKey(req);
      if (!idem.ok) {
        return res.status(400).json({ ok: false, code: 'INVALID_IDEMPOTENCY_KEY', message: 'Malformed Idempotency-Key header.' });
      }
      const check = checkAdminIdempotency(req.auth!.uid, `cmp_assign:${complaintId}`, idem.key, parsed.data);
      if (check.state === 'MISMATCH') {
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', message: 'Idempotency key reused with a different request payload.' });
      }
      if (check.state === 'REPLAY') {
        return res.json({ ...check.response, idempotentReplay: true });
      }
      try {
        const result = await getAdminDataStore().assignComplaint({
          complaintId,
          actorUid: req.auth!.uid,
          reviewerLabel: parsed.data.reviewerLabel,
          internalNote: parsed.data.internalNote,
          requestId: req.requestId,
        });
        if (!result.ok) {
          return res.status(404).json({ ok: false, code: result.code, message: result.message });
        }
        saveAdminIdempotency(req.auth!.uid, `cmp_assign:${complaintId}`, idem.key, parsed.data, result);
        return res.json(result);
      } catch (err) {
        return handleStoreError(res, err);
      }
    }
  );

  // F. Audit & Security Centre (combines Firestore append-only logs when available + real runtime ring buffer)
  router.get('/audit', async (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const levelFilter = typeof req.query.level === 'string' ? req.query.level.toUpperCase() : '';
    const validLevel = levelFilter === 'INFO' || levelFilter === 'WARN' || levelFilter === 'ERROR' ? levelFilter : undefined;

    const runtimeEvents = getRecentRuntimeEvents({
      level: validLevel,
      search: search || undefined,
      limit: 120,
    }).map<AdminAuditEntry>((e, idx) => ({
      id: `rt_${e.tsUtc}_${idx}`,
      actorId: 'durusto-api',
      actorRole: 'SYSTEM',
      action: e.code,
      targetType: e.path ? 'HTTP_ROUTE' : 'RUNTIME',
      targetId: e.path || 'server',
      summary: `${e.level}${e.method ? ` ${e.method}` : ''}${e.statusCode ? ` -> ${e.statusCode}` : ''}`,
      outcome: e.level === 'ERROR' ? 'ERROR' : e.statusCode === 401 || e.statusCode === 403 ? 'DENIED' : 'SUCCESS',
      requestId: e.requestId,
      createdAt: e.tsUtc,
      source: 'RUNTIME_PROCESS_BUFFER',
    }));

    const expectedFirestoreOutcome =
      validLevel === 'ERROR'
        ? 'ERROR'
        : validLevel === 'WARN'
          ? 'DENIED'
          : validLevel === 'INFO'
            ? 'SUCCESS'
            : undefined;

    let firestoreLogs: AdminAuditEntry[] = [];
    let firestoreState: 'OK' | 'EMPTY' | 'DATABASE_UNAVAILABLE' = 'OK';
    let firestoreMessage = 'Append-only Firestore audit logs loaded.';
    let firestoreTruncated = false;
    try {
      const raw = await getAdminDataStore().listAuditLogs(100);
      firestoreTruncated = raw.length >= 100;
      firestoreLogs = raw.filter((l) => {
        if (expectedFirestoreOutcome && l.outcome !== expectedFirestoreOutcome) return false;
        if (!search) return true;
        return `${l.action} ${l.targetId} ${l.summary} ${l.actorId} ${l.requestId || ''}`.toLowerCase().includes(search);
      });
      if (raw.length === 0) {
        firestoreState = 'EMPTY';
        firestoreMessage = 'No persistent Firestore audit records found.';
      }
    } catch (err) {
      const classified = err instanceof AdminStoreUnavailableError ? err : null;
      firestoreState = 'DATABASE_UNAVAILABLE';
      firestoreMessage = classified?.message || 'Firestore audit store unavailable without Admin IAM.';
    }

    const combined = [...firestoreLogs, ...runtimeEvents].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    const paged = paginate(combined, req.query.page, req.query.pageSize);
    return res.json({
      ok: true,
      firestoreState,
      firestoreMessage,
      durableStorageAvailable: firestoreState !== 'DATABASE_UNAVAILABLE',
      firestoreTruncated,
      ephemeralRuntimeBufferNote: 'Runtime events live in API process memory only and reset on server restart. They are not a durable audit log.',
      runtimeSummary: getRuntimeEventSummary(),
      ...paged,
    });
  });

  // G. Service Taxonomy & Localization Coverage
  router.get('/taxonomy', async (_req, res) => {
    const result = await buildAdminTaxonomy();
    return res.status(result.statusCode).json(result);
  });

  router.patch(
    '/taxonomy/:categoryId',
    requireRecentAuth(),
    prototypePollutionGuard,
    async (req: AuthedRequest, res) => {
      const categoryId = String(req.params.categoryId || '').trim();
      const parsed = AdminTaxonomyUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_TAXONOMY_UPDATE',
          message: parsed.error.issues[0]?.message || 'Provide valid fields, reason, and confirm: true.',
        });
      }
      const idem = getIdempotencyKey(req);
      if (!idem.ok) {
        return res.status(400).json({ ok: false, code: 'INVALID_IDEMPOTENCY_KEY', message: 'Malformed Idempotency-Key header.' });
      }
      const check = checkAdminIdempotency(req.auth!.uid, `taxonomy:${categoryId}`, idem.key, parsed.data);
      if (check.state === 'MISMATCH') {
        return res.status(409).json({ ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', message: 'Idempotency key reused with a different request payload.' });
      }
      if (check.state === 'REPLAY') {
        return res.json({ ...check.response, idempotentReplay: true });
      }
      try {
        const saved = await getAdminDataStore().updateTaxonomyCategory({
          categoryId,
          actorUid: req.auth!.uid,
          pilotActive: parsed.data.pilotActive,
          shortDesc: parsed.data.shortDesc,
          reason: parsed.data.reason,
          requestId: req.requestId,
        });
        logSecurityEvent({
          level: 'INFO',
          code: 'ADMIN_TAXONOMY_UPDATED',
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          statusCode: 200,
          meta: { categoryId, version: saved.version, pilotActive: saved.pilotActive },
        });
        const responseBody = { ok: true, override: saved };
        saveAdminIdempotency(req.auth!.uid, `taxonomy:${categoryId}`, idem.key, parsed.data, responseBody);
        return res.json(responseBody);
      } catch (err) {
        if (err instanceof Error && err.message === 'UNKNOWN_CATEGORY_ID') {
          return res.status(404).json({ ok: false, code: 'CATEGORY_NOT_FOUND', message: 'Unknown service category ID.' });
        }
        return handleStoreError(res, err);
      }
    }
  );

  // H. Platform Operations (100% real live runtime & config data — zero fake indicators)
  router.get('/operations', (_req, res) => {
    const mem = process.memoryUsage();
    const authStatus = deps.getAuthStatus();
    const authorityStatus = deps.getAuthorityStatus();
    const rateLimitStatus = deps.getRateLimitStatus();
    const mappls = deps.getMapplsStatus();
    return res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      apiHealth: {
        status: 'UP',
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        environment: deps.isProd ? 'production' : 'development',
        memoryRssMb: Math.round(mem.rss / 1_048_576),
        memoryHeapUsedMb: Math.round(mem.heapUsed / 1_048_576),
      },
      deployment: {
        platform: process.env.RENDER ? 'Render' : 'Node.js runtime',
        serviceName: process.env.RENDER_SERVICE_NAME || 'durusto',
        gitCommit: (process.env.RENDER_GIT_COMMIT || '').slice(0, 12) || 'unavailable',
        region: process.env.RENDER_REGION || 'unavailable',
      },
      firebase: {
        projectId: authStatus.projectId,
        adminSdkInitialized: authStatus.firebaseAdminSdkInitialized,
        idTokenVerification: authStatus.firebaseAdminIdTokenVerification,
        databaseId: authorityStatus.databaseId,
        serverFirestoreAccess:
          authorityStatus.lastError === 'IAM_OR_CREDENTIALS_UNAVAILABLE'
            ? 'BLOCKED_STARTER_TIER_NO_IAM'
            : authorityStatus.lastError
              ? `ERROR_${String(authorityStatus.lastError)}`
              : 'NOT_YET_VERIFIED_ON_THIS_BOOT',
      },
      rateLimiting: rateLimitStatus,
      integrations: {
        geminiAi: deps.hasGeminiKey() ? 'CONFIGURED_NOT_LIVE_PROBED' : 'NOT_CONFIGURED',
        cloudinaryMedia: deps.hasCloudinary() ? 'CONFIGURED_NOT_LIVE_PROBED' : 'NOT_CONFIGURED',
        mapplsGeolocation: mappls.configured ? `CONFIGURED_${mappls.authMode.toUpperCase()}` : 'NOT_CONFIGURED',
        verificationCodeSecret: deps.isOtpSecretConfigured() ? 'CONFIGURED' : 'MISSING',
      },
      backgroundJobs: {
        retentionScheduler: 'MANUAL_DRY_RUN_ONLY',
        scheduledBackupDrill: 'NOT_LIVE_VERIFIED',
      },
      runtimeEvents: getRuntimeEventSummary(),
      recentErrorsAndWarnings: getRecentRuntimeEvents({ limit: 25 }).filter(
        (e) => e.level === 'WARN' || e.level === 'ERROR'
      ),
    });
  });

  // I. Analytics & Safe CSV Export
  router.get('/analytics', async (req: AuthedRequest, res) => {
    const parsedRange = AdminDateRangeSchema.safeParse(req.query.range || '30d');
    const range = parsedRange.success ? parsedRange.data : '30d';
    const result = await buildAdminAnalytics(range);
    return res.status(result.statusCode).json(result);
  });

  router.get('/analytics/export', async (req: AuthedRequest, res) => {
    const parsedRange = AdminDateRangeSchema.safeParse(req.query.range || '30d');
    const range = parsedRange.success ? parsedRange.data : '30d';
    const result = await buildAdminAnalytics(range);
    if (!result.ok) {
      return res.status(result.statusCode).json(result);
    }
    const csv = buildAnalyticsCsv(result);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="durusto-analytics-${range}.csv"`);
    return res.send(csv);
  });

  // J. Configuration & Governance (strictly read-only env summary, zero secrets)
  router.get('/config', (_req, res) => {
    return res.json(
      buildGovernanceConfigSummary({
        isProd: deps.isProd,
        authStatus: deps.getAuthStatus(),
        authorityStatus: deps.getAuthorityStatus(),
        rateLimitStatus: deps.getRateLimitStatus(),
        budgetGuardStatus: deps.getBudgetGuardStatus(),
        mapplsStatus: deps.getMapplsStatus(),
        geminiConfigured: deps.hasGeminiKey(),
        cloudinaryConfigured: deps.hasCloudinary(),
        otpSecretConfigured: deps.isOtpSecretConfigured(),
      })
    );
  });

  return router;
}
