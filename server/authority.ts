/**
 * Server-Authoritative Firestore Access, Account Status, Professional Eligibility
 * & Booking Ownership Enforcement (Fail-Closed).
 *
 * Security & IAM notes:
 * - Reads authoritative records from the NAMED Firestore database
 *   (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`) via `firebase-admin/firestore`.
 * - Never requests, embeds, or commits a service account private key; relies strictly
 *   on Application Default Credentials (ADC) in IAM-enabled environments.
 * - Exposes a clean `AuthorityStore` interface so automated tests can inject
 *   controlled mocks without faking production behavior.
 * - On Google-hosted Starter Tier projects or missing IAM (`PERMISSION_DENIED`),
 *   every sensitive lookup FAILS CLOSED (`AUTHORITY_STORE_UNAVAILABLE`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Response } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { AuthedRequest } from './auth';
import { logSecurityEvent } from './security';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AuthoritativeConsentRecord {
  id: string;
  userId: string;
  purposeId: string;
  granted: boolean;
  noticeVersion: string;
  source: string;
  recordedAt: string;
  withdrawnAt?: string;
}

export interface AuthoritativeUserAccount {
  uid: string;
  role: 'USER' | 'SERVICE_PROFESSIONAL' | 'ADMIN';
  suspended?: boolean;
  deactivated?: boolean;
  deletedAt?: string | null;
  verificationStatus?: string;
  accountStatus?: string;
}

export interface AuthoritativeProfessionalRecord {
  uid: string;
  isEligible: boolean;
  verificationStatus: string;
  suspended?: boolean;
  deactivated?: boolean;
  primaryCategory?: string;
  secondaryCategories?: string[];
  availability?: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  documentsVerified?: boolean;
}

export interface AuthoritativeBookingRecord {
  id: string;
  repairId: string;
  userId: string;
  assignedProId: string | null;
  status: string;
  categoryId?: string;
}

export interface AuthorityStore {
  readonly mode: 'FIRESTORE_ADMIN' | 'INJECTED_MOCK';
  getUserAccount(uid: string): Promise<AuthoritativeUserAccount | null>;
  getProfessional(uid: string): Promise<AuthoritativeProfessionalRecord | null>;
  getConsentRecords(uid: string, purposeId: string): Promise<AuthoritativeConsentRecord[]>;
  getBookingByIdOrRepairId(idOrRepairId: string): Promise<AuthoritativeBookingRecord | null>;
}

export class AuthorityStoreUnavailableError extends Error {
  readonly code: string;
  constructor(reason: string) {
    super(`AUTHORITY_STORE_UNAVAILABLE:${reason}`);
    this.name = 'AuthorityStoreUnavailableError';
    this.code = 'AUTHORITY_STORE_UNAVAILABLE';
  }
}

interface AppletDbConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadAppletDbConfig(): AppletDbConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '../firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as AppletDbConfig;
      }
    } catch {
      // continue checking
    }
  }
  return {};
}

const appletDbConfig = loadAppletDbConfig();
const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || appletDbConfig.projectId || '').trim();
const DATABASE_ID = (
  process.env.FIRESTORE_DATABASE_ID ||
  appletDbConfig.firestoreDatabaseId ||
  'ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9'
).trim();

let firestoreInstance: Firestore | null = null;
let lastAuthorityError: string | null = null;
let injectedStore: AuthorityStore | null = null;

export function getAdminFirestore(): Firestore {
  if (firestoreInstance) return firestoreInstance;
  if (!PROJECT_ID) {
    lastAuthorityError = 'MISSING_PROJECT_ID';
    throw new AuthorityStoreUnavailableError('MISSING_PROJECT_ID');
  }
  let app: App;
  try {
    app = getApps().length > 0 ? getApp() : initializeApp({ projectId: PROJECT_ID });
  } catch {
    lastAuthorityError = 'ADMIN_APP_INIT_FAILED';
    throw new AuthorityStoreUnavailableError('ADMIN_APP_INIT_FAILED');
  }
  if (!DATABASE_ID || (DATABASE_ID === '(default)' && process.env.ALLOW_DEFAULT_FIRESTORE_DB !== 'true')) {
    lastAuthorityError = 'DEFAULT_DATABASE_FORBIDDEN';
    throw new AuthorityStoreUnavailableError('DEFAULT_DATABASE_FORBIDDEN');
  }
  try {
    firestoreInstance =
      DATABASE_ID !== '(default)'
        ? getFirestore(app, DATABASE_ID)
        : getFirestore(app);
    return firestoreInstance;
  } catch {
    lastAuthorityError = 'FIRESTORE_INIT_FAILED';
    throw new AuthorityStoreUnavailableError('FIRESTORE_INIT_FAILED');
  }
}

function toIsoString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function wrapFirestoreError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const reason =
    code === '7' || msg.includes('PERMISSION_DENIED') || msg.includes('Could not load the default credentials')
      ? 'IAM_OR_CREDENTIALS_UNAVAILABLE'
      : 'FIRESTORE_READ_FAILED';
  lastAuthorityError = reason;
  throw new AuthorityStoreUnavailableError(reason);
}

const firestoreAuthorityStore: AuthorityStore = {
  mode: 'FIRESTORE_ADMIN',

  async getUserAccount(uid: string): Promise<AuthoritativeUserAccount | null> {
    if (!uid) return null;
    try {
      const db = getAdminFirestore();
      const [snap, govSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('userGovernance').doc(uid).get(),
      ]);
      if (!snap.exists) return null;
      const d = snap.data() || {};
      const g = govSnap.exists ? (govSnap.data() || {}) : {};
      lastAuthorityError = null;
      return {
        uid: String(d.uid || uid),
        role:
          d.role === 'ADMIN' || d.role === 'SERVICE_PROFESSIONAL' ? d.role : 'USER',
        suspended: g.suspended === true || g.accountStatus === 'SUSPENDED',
        deactivated: d.deactivated === true || g.accountStatus === 'DEACTIVATED',
        deletedAt: typeof d.deletedAt === 'string' ? d.deletedAt : null,
        verificationStatus: typeof d.verificationStatus === 'string' ? d.verificationStatus : undefined,
        accountStatus: typeof g.accountStatus === 'string' ? g.accountStatus : undefined,
      };
    } catch (err) {
      if (err instanceof AuthorityStoreUnavailableError) throw err;
      wrapFirestoreError(err);
    }
  },

  async getProfessional(uid: string): Promise<AuthoritativeProfessionalRecord | null> {
    if (!uid) return null;
    try {
      const db = getAdminFirestore();
      const [snap, govSnap] = await Promise.all([
        db.collection('professionals').doc(uid).get(),
        db.collection('professionalGovernance').doc(uid).get(),
      ]);
      if (!snap.exists) return null;
      const d = snap.data() || {};
      const g = govSnap.exists ? (govSnap.data() || {}) : {};
      lastAuthorityError = null;
      return {
        uid: String(d.uid || uid),
        isEligible: d.isEligible === true,
        verificationStatus: String(d.verificationStatus || ''),
        suspended: g.suspended === true || d.verificationStatus === 'Temporarily Suspended',
        deactivated: d.deactivated === true,
        primaryCategory: typeof d.primaryCategory === 'string' ? d.primaryCategory : undefined,
        secondaryCategories: Array.isArray(d.secondaryCategories)
          ? d.secondaryCategories.filter((x): x is string => typeof x === 'string')
          : [],
        availability:
          d.availability === 'AVAILABLE' || d.availability === 'BUSY' || d.availability === 'OFFLINE'
            ? d.availability
            : undefined,
        documentsVerified:
          d.verificationStatus === 'Fully Eligible' ||
          d.verificationStatus === 'Documents Verified' ||
          d.documentsVerified === true,
      };
    } catch (err) {
      if (err instanceof AuthorityStoreUnavailableError) throw err;
      wrapFirestoreError(err);
    }
  },

  async getConsentRecords(uid: string, purposeId: string): Promise<AuthoritativeConsentRecord[]> {
    if (!uid || !purposeId) return [];
    try {
      const db = getAdminFirestore();
      const snap = await db
        .collection('consentRecords')
        .where('userId', '==', uid)
        .where('purposeId', '==', purposeId)
        .limit(50)
        .get();
      lastAuthorityError = null;
      return snap.docs.map((doc) => {
        const d = doc.data() || {};
        return {
          id: doc.id,
          userId: String(d.userId || ''),
          purposeId: String(d.purposeId || ''),
          granted: d.granted === true,
          noticeVersion: String(d.noticeVersion || ''),
          source: String(d.source || ''),
          recordedAt: toIsoString(d.recordedAt),
          withdrawnAt: d.withdrawnAt ? toIsoString(d.withdrawnAt) : undefined,
        };
      });
    } catch (err) {
      if (err instanceof AuthorityStoreUnavailableError) throw err;
      wrapFirestoreError(err);
    }
  },

  async getBookingByIdOrRepairId(idOrRepairId: string): Promise<AuthoritativeBookingRecord | null> {
    if (!idOrRepairId) return null;
    try {
      const db = getAdminFirestore();
      const direct = await db.collection('serviceRequests').doc(idOrRepairId).get();
      if (direct.exists) {
        const d = direct.data() || {};
        lastAuthorityError = null;
        return {
          id: direct.id,
          repairId: String(d.repairId || ''),
          userId: String(d.userId || ''),
          assignedProId: typeof d.assignedProId === 'string' ? d.assignedProId : null,
          status: String(d.status || ''),
          categoryId: typeof d.categoryId === 'string' ? d.categoryId : undefined,
        };
      }
      const byRepairId = await db
        .collection('serviceRequests')
        .where('repairId', '==', idOrRepairId)
        .limit(1)
        .get();
      if (byRepairId.empty) return null;
      const doc = byRepairId.docs[0];
      const d = doc.data() || {};
      lastAuthorityError = null;
      return {
        id: doc.id,
        repairId: String(d.repairId || ''),
        userId: String(d.userId || ''),
        assignedProId: typeof d.assignedProId === 'string' ? d.assignedProId : null,
        status: String(d.status || ''),
        categoryId: typeof d.categoryId === 'string' ? d.categoryId : undefined,
      };
    } catch (err) {
      if (err instanceof AuthorityStoreUnavailableError) throw err;
      wrapFirestoreError(err);
    }
  },
};

export function getAuthorityStore(): AuthorityStore {
  return injectedStore || firestoreAuthorityStore;
}

/**
 * Strictly for automated tests — never invoked in application runtime code.
 */
export function setTestAuthorityStore(store: AuthorityStore | null): void {
  if (process.env.NODE_ENV === 'production' && store !== null) {
    throw new Error('TEST_AUTHORITY_STORE_FORBIDDEN_IN_PRODUCTION');
  }
  injectedStore = store;
}

export interface AccountCheckResult {
  allowed: boolean;
  statusCode: 200 | 401 | 403 | 503;
  code:
    | 'OK'
    | 'AUTH_REQUIRED'
    | 'ACCOUNT_NOT_FOUND'
    | 'ACCOUNT_SUSPENDED'
    | 'ACCOUNT_DEACTIVATED'
    | 'ACCOUNT_DELETED'
    | 'PRO_RECORD_MISSING'
    | 'PRO_NOT_ELIGIBLE'
    | 'PRO_SUSPENDED'
    | 'PRO_DEACTIVATED'
    | 'PRO_CATEGORY_UNAUTHORIZED'
    | 'AUTHORITY_STORE_UNAVAILABLE';
  message: string;
  account?: AuthoritativeUserAccount;
  professional?: AuthoritativeProfessionalRecord;
}

const RESTRICTED_PRO_STATUSES = new Set([
  'Temporarily Suspended',
  'Deactivated',
  'Verification Rejected',
]);

export async function verifyAuthoritativeAccount(
  uid: string,
  opts: {
    isAdmin?: boolean;
    requireEligibleProfessional?: boolean;
    requiredCategoryId?: string;
    store?: AuthorityStore;
  } = {}
): Promise<AccountCheckResult> {
  if (!uid) {
    return {
      allowed: false,
      statusCode: 401,
      code: 'AUTH_REQUIRED',
      message: 'Verified identity is required.',
    };
  }

  const store = opts.store || getAuthorityStore();
  let account: AuthoritativeUserAccount | null;
  try {
    account = await store.getUserAccount(uid);
  } catch {
    return {
      allowed: false,
      statusCode: 503,
      code: 'AUTHORITY_STORE_UNAVAILABLE',
      message: 'Account status verification is temporarily unavailable.',
    };
  }

  if (!account) {
    if (opts.isAdmin) {
      return {
        allowed: true,
        statusCode: 200,
        code: 'OK',
        message: 'Verified administrator token.',
      };
    }
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_NOT_FOUND',
      message: 'Account record was not found.',
    };
  }

  if (account.deletedAt || account.accountStatus === 'DELETED') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_DELETED',
      message: 'This account has been marked deleted and cannot perform this action.',
    };
  }
  if (account.deactivated || account.accountStatus === 'DEACTIVATED') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_DEACTIVATED',
      message: 'This account is deactivated.',
    };
  }
  if (account.suspended || account.accountStatus === 'SUSPENDED' || account.verificationStatus === 'Temporarily Suspended') {
    return {
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      message: 'This account is temporarily suspended.',
    };
  }

  if (opts.requireEligibleProfessional || account.role === 'SERVICE_PROFESSIONAL') {
    if (opts.requireEligibleProfessional) {
      let pro: AuthoritativeProfessionalRecord | null;
      try {
        pro = await store.getProfessional(uid);
      } catch {
        return {
          allowed: false,
          statusCode: 503,
          code: 'AUTHORITY_STORE_UNAVAILABLE',
          message: 'Professional eligibility verification is temporarily unavailable.',
        };
      }
      if (!pro) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'PRO_RECORD_MISSING',
          message: 'Professional profile record was not found.',
        };
      }
      if (pro.deactivated || pro.verificationStatus === 'Deactivated') {
        return {
          allowed: false,
          statusCode: 403,
          code: 'PRO_DEACTIVATED',
          message: 'Professional account is deactivated.',
        };
      }
      if (pro.suspended || RESTRICTED_PRO_STATUSES.has(pro.verificationStatus)) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'PRO_SUSPENDED',
          message: 'Professional account is restricted or suspended.',
        };
      }
      if (!pro.isEligible) {
        return {
          allowed: false,
          statusCode: 403,
          code: 'PRO_NOT_ELIGIBLE',
          message: 'Professional is not currently eligible for this operation.',
        };
      }
      if (opts.requiredCategoryId) {
        const authorizedCats = new Set([
          pro.primaryCategory || '',
          ...(pro.secondaryCategories || []),
        ]);
        if (!authorizedCats.has(opts.requiredCategoryId)) {
          return {
            allowed: false,
            statusCode: 403,
            code: 'PRO_CATEGORY_UNAUTHORIZED',
            message: 'Professional is not authorized for the requested service category.',
          };
        }
      }
      return {
        allowed: true,
        statusCode: 200,
        code: 'OK',
        message: 'Active eligible professional verified.',
        account,
        professional: pro,
      };
    }
  }

  return {
    allowed: true,
    statusCode: 200,
    code: 'OK',
    message: 'Active account verified.',
    account,
  };
}

/**
 * Express middleware enforcing server-authoritative active account status.
 * Fails closed (`503`) if Firestore Admin IAM is unavailable.
 */
export function requireActiveAccount(opts: { requireEligibleProfessional?: boolean } = {}) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const uid = req.auth?.uid;
    if (!uid) {
      res.status(401).json({ code: 'AUTH_REQUIRED', error: 'A valid Firebase ID token is required.' });
      return;
    }

    const check = await verifyAuthoritativeAccount(uid, {
      isAdmin: req.auth?.isAdmin === true,
      requireEligibleProfessional: opts.requireEligibleProfessional,
    });

    if (!check.allowed) {
      logSecurityEvent({
        level: check.statusCode === 503 ? 'ERROR' : 'WARN',
        code: check.code,
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: check.statusCode,
        meta: { uid },
      });
      res.status(check.statusCode).json({
        code: check.code,
        error: check.message,
      });
      return;
    }

    next();
  };
}

export interface BookingAccessResult {
  allowed: boolean;
  statusCode: 200 | 403 | 404 | 503;
  code: 'OK' | 'BOOKING_NOT_FOUND' | 'BOOKING_ACCESS_DENIED' | 'AUTHORITY_STORE_UNAVAILABLE';
  message: string;
  booking?: AuthoritativeBookingRecord;
}

/**
 * Verifies booking ownership / assignment strictly from authoritative Firestore records.
 */
export async function verifyBookingParticipant(input: {
  uid: string;
  isAdmin?: boolean;
  repairIdOrRequestId: string;
  store?: AuthorityStore;
}): Promise<BookingAccessResult> {
  const store = input.store || getAuthorityStore();
  let booking: AuthoritativeBookingRecord | null;
  try {
    booking = await store.getBookingByIdOrRepairId(input.repairIdOrRequestId);
  } catch {
    return {
      allowed: false,
      statusCode: 503,
      code: 'AUTHORITY_STORE_UNAVAILABLE',
      message: 'Booking ownership verification is temporarily unavailable.',
    };
  }
  if (!booking) {
    return {
      allowed: false,
      statusCode: 404,
      code: 'BOOKING_NOT_FOUND',
      message: 'Referenced booking was not found.',
    };
  }
  const isOwner = booking.userId === input.uid;
  const isAssignedPro = Boolean(booking.assignedProId && booking.assignedProId === input.uid);
  if (!isOwner && !isAssignedPro && !input.isAdmin) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'BOOKING_ACCESS_DENIED',
      message: 'You are not authorized to access or upload evidence for this booking.',
    };
  }
  return {
    allowed: true,
    statusCode: 200,
    code: 'OK',
    message: 'Booking participant verified.',
    booking,
  };
}

export function getAuthorityStoreStatus() {
  return {
    mode: getAuthorityStore().mode,
    databaseId: DATABASE_ID || 'NOT_CONFIGURED',
    lastError: lastAuthorityError,
    failClosed: true,
    note:
      getAuthorityStore().mode === 'FIRESTORE_ADMIN'
        ? 'Requires IAM roles/datastore.viewer (or roles/datastore.user) on wise-leaf-ljp90; fails closed with 503 when unavailable.'
        : 'Test mock store injected (non-production only).',
  };
}
