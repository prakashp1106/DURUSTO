/**
 * Cloudinary Private Authenticated Media Lifecycle (Server-Side Only).
 *
 * Implements:
 * - Strict `publicId` format and booking-prefix validation (blocks traversal, KYC paths, and cross-booking access).
 * - Short-lived signed private download URL generation (`type=authenticated`, `expires_at`, SHA-256).
 * - Role- and dispute-aware deletion authorization (`CUSTOMER_ERASURE`, `ADMIN_TAKEDOWN`, `ORPHAN_CLEANUP`).
 * - Server-side Cloudinary `/destroy` execution with redirect blocking, timeout, and duplicate-deletion guard.
 * - Never exposes or logs `CLOUDINARY_API_SECRET`.
 *
 * Limitations (Cloudinary authenticated assets):
 * - Requires SHA-256 signature algorithm enabled on the Cloudinary account.
 * - `private_download_url` expires at `expires_at` (max 900s); previously downloaded bytes cannot be recalled.
 * - Cloudinary CDN edge caches do not apply to authenticated download endpoints, though deletions may take
 *   brief propagation time across Cloudinary storage replicas.
 * - Live upload/download/delete verification requires real Cloudinary credentials (`NOT-LIVE-VERIFIED`).
 */
import crypto from 'node:crypto';
import type { AuthoritativeBookingRecord } from './authority';

export type MediaResourceType = 'image' | 'video';
export type MediaDeletionReason = 'CUSTOMER_ERASURE' | 'ADMIN_TAKEDOWN' | 'ORPHAN_CLEANUP';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export interface MediaDestroyTransportRequest {
  url: string;
  body: URLSearchParams;
  timeoutMs: number;
}

export interface MediaDestroyTransportResponse {
  ok: boolean;
  status: number;
  json: { result?: string; error?: { message?: string } };
}

export type MediaDestroyTransport = (
  req: MediaDestroyTransportRequest
) => Promise<MediaDestroyTransportResponse>;

const PUBLIC_ID_REGEX = /^durusto\/repairs\/([a-zA-Z0-9_-]{1,128})\/(before|after|discovery)\/([a-zA-Z0-9_-]{1,160})$/;
const DISPUTED_STATUSES = new Set(['DISPUTED', 'COMPLAINT_OPEN', 'UNDER_REVIEW', 'APPEALED']);
const MAX_DELETED_TRACKING = 2_000;
const MIN_DELIVERY_TTL_SEC = 60;
const MAX_DELIVERY_TTL_SEC = 900;
const DEFAULT_DELIVERY_TTL_SEC = 300;
const DESTROY_TIMEOUT_MS = 8_000;

const deletedAssetTimestamps = new Map<string, number>();
let injectedDestroyTransport: MediaDestroyTransport | null = null;

/**
 * Strictly for automated unit tests — refuses injection when NODE_ENV === 'production'.
 */
export function setTestMediaDestroyTransport(transport: MediaDestroyTransport | null): void {
  if (process.env.NODE_ENV === 'production' && transport !== null) {
    throw new Error('TEST_MEDIA_TRANSPORT_FORBIDDEN_IN_PRODUCTION');
  }
  injectedDestroyTransport = transport;
}

export function clearDeletedMediaTrackingForTests(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('TEST_MEDIA_CLEAR_FORBIDDEN_IN_PRODUCTION');
  }
  deletedAssetTimestamps.clear();
}

export function readCloudinaryConfigFromEnv(): CloudinaryConfig | null {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export function sanitizeRepairIdForPath(repairId: string): string {
  return repairId.replace(/[^a-zA-Z0-9_-]/g, '');
}

export interface PublicIdCheckResult {
  valid: boolean;
  statusCode: 200 | 400 | 403;
  code: 'OK' | 'INVALID_PUBLIC_ID' | 'MEDIA_BOOKING_MISMATCH';
  message: string;
}

/**
 * Validates that `publicId` strictly matches DURUSTO's private booking repair path
 * and belongs to the exact verified booking `canonicalRepairId`.
 */
export function validateCloudinaryPublicId(
  publicId: string,
  canonicalRepairId: string
): PublicIdCheckResult {
  const trimmed = publicId.trim();
  if (
    !trimmed ||
    trimmed.length > 320 ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('/') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    /%2e/i.test(trimmed)
  ) {
    return {
      valid: false,
      statusCode: 400,
      code: 'INVALID_PUBLIC_ID',
      message: 'Media public ID format is invalid.',
    };
  }

  const match = trimmed.match(PUBLIC_ID_REGEX);
  if (!match) {
    return {
      valid: false,
      statusCode: 400,
      code: 'INVALID_PUBLIC_ID',
      message: 'Media public ID must reside inside a valid booking repair evidence path.',
    };
  }

  const safeExpectedRepairId = sanitizeRepairIdForPath(canonicalRepairId);
  if (!safeExpectedRepairId || match[1] !== safeExpectedRepairId) {
    return {
      valid: false,
      statusCode: 403,
      code: 'MEDIA_BOOKING_MISMATCH',
      message: 'Requested media asset does not belong to this booking.',
    };
  }

  return {
    valid: true,
    statusCode: 200,
    code: 'OK',
    message: 'Media public ID verified for booking.',
  };
}

export function clampDeliveryTtlSec(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested)) {
    return DEFAULT_DELIVERY_TTL_SEC;
  }
  return Math.max(MIN_DELIVERY_TTL_SEC, Math.min(MAX_DELIVERY_TTL_SEC, Math.floor(requested)));
}

export function isSignedDeliveryExpired(expiresAtUnixSec: number, nowSec = Math.floor(Date.now() / 1000)): boolean {
  return !Number.isFinite(expiresAtUnixSec) || nowSec >= expiresAtUnixSec;
}

/**
 * Generates a short-lived signed Cloudinary `private_download_url` for `type=authenticated` assets.
 * Requires SHA-256 signature algorithm enabled on the Cloudinary account.
 * Never returns an unsigned public asset URL or exposes `apiSecret`.
 */
export function buildSignedPrivateDeliveryUrl(input: {
  config: CloudinaryConfig;
  resourceType: MediaResourceType;
  publicId: string;
  expiresInSec?: number;
  nowSec?: number;
}): {
  deliveryUrl: string;
  deliveryMode: 'CLOUDINARY_SIGNED_DOWNLOAD_URL';
  signatureAlgorithm: 'sha256';
  type: 'authenticated';
  expiresAtUnix: number;
  expiresAt: string;
  ttlSec: number;
} {
  const nowSec = typeof input.nowSec === 'number' ? Math.floor(input.nowSec) : Math.floor(Date.now() / 1000);
  const ttlSec = clampDeliveryTtlSec(input.expiresInSec);
  const expiresAtUnix = nowSec + ttlSec;
  const paramsToSign = `expires_at=${expiresAtUnix}&public_id=${input.publicId}&timestamp=${nowSec}&type=authenticated`;
  const signature = crypto
    .createHash('sha256')
    .update(`${paramsToSign}${input.config.apiSecret}`)
    .digest('hex');

  const query = new URLSearchParams({
    api_key: input.config.apiKey,
    expires_at: String(expiresAtUnix),
    public_id: input.publicId,
    signature,
    timestamp: String(nowSec),
    type: 'authenticated',
  });

  const deliveryUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    input.config.cloudName
  )}/${input.resourceType}/download?${query.toString()}`;

  return {
    deliveryUrl,
    deliveryMode: 'CLOUDINARY_SIGNED_DOWNLOAD_URL',
    signatureAlgorithm: 'sha256',
    type: 'authenticated',
    expiresAtUnix,
    expiresAt: new Date(expiresAtUnix * 1000).toISOString(),
    ttlSec,
  };
}

export interface MediaDeleteAuthResult {
  allowed: boolean;
  statusCode: 200 | 403 | 409;
  code: 'OK' | 'ADMIN_REQUIRED' | 'ERASURE_OWNER_REQUIRED' | 'DELETE_ACCESS_DENIED' | 'LEGAL_HOLD_ACTIVE';
  message: string;
}

export function authorizeMediaDeletion(input: {
  uid: string;
  isAdmin: boolean;
  booking: AuthoritativeBookingRecord;
  reason: MediaDeletionReason;
}): MediaDeleteAuthResult {
  if (input.reason === 'ADMIN_TAKEDOWN') {
    if (!input.isAdmin) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'ADMIN_REQUIRED',
        message: 'Only verified administrators may perform an admin media takedown.',
      };
    }
    return { allowed: true, statusCode: 200, code: 'OK', message: 'Admin takedown authorized.' };
  }

  const isOwner = input.booking.userId === input.uid;
  if (input.reason === 'CUSTOMER_ERASURE') {
    if (!isOwner && !input.isAdmin) {
      return {
        allowed: false,
        statusCode: 403,
        code: 'ERASURE_OWNER_REQUIRED',
        message: 'Only the booking customer or an administrator may request evidence erasure.',
      };
    }
    if (!input.isAdmin && DISPUTED_STATUSES.has(input.booking.status)) {
      return {
        allowed: false,
        statusCode: 409,
        code: 'LEGAL_HOLD_ACTIVE',
        message: 'Evidence deletion is blocked while a dispute or compliance hold is active on this booking.',
      };
    }
    return { allowed: true, statusCode: 200, code: 'OK', message: 'Customer erasure authorized.' };
  }

  // ORPHAN_CLEANUP
  if (!isOwner && !input.isAdmin) {
    return {
      allowed: false,
      statusCode: 403,
      code: 'DELETE_ACCESS_DENIED',
      message: 'Only the booking owner or an administrator may clean up orphaned media.',
    };
  }
  if (!input.isAdmin && DISPUTED_STATUSES.has(input.booking.status)) {
    return {
      allowed: false,
      statusCode: 409,
      code: 'LEGAL_HOLD_ACTIVE',
      message: 'Evidence deletion is blocked while a dispute or compliance hold is active on this booking.',
    };
  }
  return { allowed: true, statusCode: 200, code: 'OK', message: 'Orphan cleanup authorized.' };
}

function recordDeletedAsset(publicId: string): void {
  if (deletedAssetTimestamps.size >= MAX_DELETED_TRACKING) {
    const oldestKey = deletedAssetTimestamps.keys().next().value;
    if (oldestKey) deletedAssetTimestamps.delete(oldestKey);
  }
  deletedAssetTimestamps.set(publicId, Date.now());
}

export interface MediaDeleteResult {
  deleted: boolean;
  alreadyDeleted?: boolean;
  statusCode: 200 | 404 | 409 | 502 | 503;
  code:
    | 'MEDIA_DELETED'
    | 'MEDIA_NOT_FOUND'
    | 'MEDIA_ALREADY_DELETED'
    | 'CLOUDINARY_NOT_CONFIGURED'
    | 'MEDIA_DELETE_FAILED';
  message: string;
}

async function defaultDestroyTransport(
  req: MediaDestroyTransportRequest
): Promise<MediaDestroyTransportResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  try {
    const res = await fetch(req.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: req.body.toString(),
      redirect: 'error',
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      result?: string;
      error?: { message?: string };
    };
    return { ok: res.ok, status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeCloudinaryDestroy(input: {
  config: CloudinaryConfig | null;
  resourceType: MediaResourceType;
  publicId: string;
  nowSec?: number;
}): Promise<MediaDeleteResult> {
  if (!input.config) {
    return {
      deleted: false,
      statusCode: 503,
      code: 'CLOUDINARY_NOT_CONFIGURED',
      message: 'Cloud media deletion is unavailable because Cloudinary credentials are not configured on the server.',
    };
  }

  if (deletedAssetTimestamps.has(input.publicId)) {
    return {
      deleted: false,
      alreadyDeleted: true,
      statusCode: 409,
      code: 'MEDIA_ALREADY_DELETED',
      message: 'This media asset has already been deleted.',
    };
  }

  const timestamp = typeof input.nowSec === 'number' ? Math.floor(input.nowSec) : Math.floor(Date.now() / 1000);
  const paramsToSign = `public_id=${input.publicId}&timestamp=${timestamp}&type=authenticated`;
  const signature = crypto
    .createHash('sha256')
    .update(`${paramsToSign}${input.config.apiSecret}`)
    .digest('hex');

  const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    input.config.cloudName
  )}/${input.resourceType}/destroy`;
  const body = new URLSearchParams({
    public_id: input.publicId,
    timestamp: String(timestamp),
    type: 'authenticated',
    api_key: input.config.apiKey,
    signature,
  });

  const transport = injectedDestroyTransport || defaultDestroyTransport;
  try {
    const resp = await transport({ url, body, timeoutMs: DESTROY_TIMEOUT_MS });
    if (!resp.ok) {
      return {
        deleted: false,
        statusCode: 502,
        code: 'MEDIA_DELETE_FAILED',
        message: 'Cloudinary rejected the media deletion request.',
      };
    }
    if (resp.json.result === 'not found') {
      recordDeletedAsset(input.publicId);
      return {
        deleted: false,
        alreadyDeleted: true,
        statusCode: 404,
        code: 'MEDIA_NOT_FOUND',
        message: 'Media asset was not found in cloud storage.',
      };
    }
    if (resp.json.result !== 'ok') {
      return {
        deleted: false,
        statusCode: 502,
        code: 'MEDIA_DELETE_FAILED',
        message: 'Cloudinary did not confirm media deletion.',
      };
    }
    recordDeletedAsset(input.publicId);
    return {
      deleted: true,
      statusCode: 200,
      code: 'MEDIA_DELETED',
      message: 'Media asset deleted from authenticated cloud storage.',
    };
  } catch {
    return {
      deleted: false,
      statusCode: 502,
      code: 'MEDIA_DELETE_FAILED',
      message: 'Cloud media deletion failed due to a network or timeout error.',
    };
  }
}

export function getMediaLifecycleStatus() {
  const configured = Boolean(readCloudinaryConfigFromEnv());
  return {
    configured,
    uploadSigning: 'SHA256_AUTHENTICATED',
    privateDelivery: 'SIGNED_DOWNLOAD_URL_IMPLEMENTED',
    deliveryTtlRangeSec: [MIN_DELIVERY_TTL_SEC, MAX_DELIVERY_TTL_SEC],
    deletionEndpoint: 'AUTHENTICATED_DESTROY_IMPLEMENTED',
    liveVerified: false,
    note: configured
      ? 'Credentials present; verify SHA-256 signing and run live upload/download/delete test before marking LIVE-VERIFIED.'
      : 'Unconfigured (503 CLOUDINARY_NOT_CONFIGURED in production); zero unsigned public KYC or evidence URLs emitted.',
  };
}
