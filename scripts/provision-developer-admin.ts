/**
 * Safe Developer-Admin Provisioning CLI (Dry-Run by Default).
 *
 * Grants server-issued Firebase Auth custom claims `{ admin: true, developer: true }`
 * on ONE exact Firebase UID while preserving all unrelated custom claims.
 *
 * Security invariants:
 * - Strictly deny-by-default & dry-run unless `--apply` is explicitly passed.
 * - Rejects email-shaped or malformed UIDs (never authorizes by email or display name).
 * - Never prints emails, display names, phone numbers, tokens, or private keys.
 * - Revokes old refresh tokens by default on `--apply` (opt out with `--no-revoke`).
 * - Handles PERMISSION_DENIED / missing IAM cleanly without raw stack crashes.
 *
 * Usage:
 *   Dry-run: npx tsx scripts/provision-developer-admin.ts --uid=<EXACT_FIREBASE_UID>
 *   Status:  npx tsx scripts/provision-developer-admin.ts --uid=<EXACT_FIREBASE_UID> --status
 *   Apply:   npx tsx scripts/provision-developer-admin.ts --uid=<EXACT_FIREBASE_UID> --apply
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const FIREBASE_UID_RE = /^[a-zA-Z0-9_-]{6,128}$/;

export function validateProvisionTargetUid(uid: string | undefined): {
  ok: boolean;
  uid?: string;
  error?: string;
} {
  const clean = (uid || '').trim();
  if (!clean) {
    return { ok: false, error: 'Missing required --uid=<EXACT_FIREBASE_UID> argument.' };
  }
  if (clean.includes('@')) {
    return { ok: false, error: 'Email addresses are forbidden. Provide an exact Firebase UID.' };
  }
  if (!FIREBASE_UID_RE.test(clean)) {
    return { ok: false, error: 'Invalid Firebase UID format (expected 6-128 alphanumeric, _ or - chars).' };
  }
  return { ok: true, uid: clean };
}

export function buildNextAdminClaims(
  existingClaims: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  return {
    ...(existingClaims && typeof existingClaims === 'object' ? existingClaims : {}),
    admin: true,
    developer: true,
  };
}

export interface ProvisionAdminAdapter {
  getUser(uid: string): Promise<{
    uid: string;
    customClaims?: Record<string, unknown>;
    mfaEnrolledCount: number;
    disabled: boolean;
  }>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
}

export interface ProvisionResult {
  ok: boolean;
  mode: 'DRY_RUN' | 'STATUS' | 'APPLY';
  code: string;
  projectId: string;
  uid: string;
  mfaEnrolledCount?: number;
  hasAdminClaim?: boolean;
  hasDeveloperClaim?: boolean;
  preservedClaimKeys?: string[];
  refreshTokensRevoked?: boolean;
  message: string;
  nextSteps?: string[];
}

function classifyIamError(err: unknown): { code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('permission_denied') ||
    lower.includes('insufficient-permission') ||
    lower.includes('insufficient permissions')
  ) {
    return {
      code: 'PERMISSION_DENIED',
      message:
        'Firebase Admin IAM permissions (roles/firebaseauth.admin) are unavailable in this environment.',
    };
  }
  if (lower.includes('credential') || lower.includes('unauthenticated')) {
    return {
      code: 'MISSING_ADMIN_CREDENTIALS',
      message:
        'Run in an owner-authorized environment with Application Default Credentials (roles/firebaseauth.admin).',
    };
  }
  if (lower.includes('user-not-found')) {
    return {
      code: 'USER_NOT_FOUND',
      message: 'No Firebase Auth user exists for the specified UID in this project.',
    };
  }
  return {
    code: 'PROVISION_FAILED',
    message: 'Unable to complete Firebase Auth admin claim operation.',
  };
}

function createFirebaseProvisionAdapter(projectId: string): ProvisionAdminAdapter {
  if (getApps().length === 0) {
    initializeApp({ projectId });
  }
  const auth = getAuth();
  return {
    async getUser(uid) {
      const user = await auth.getUser(uid);
      return {
        uid: user.uid,
        customClaims: (user.customClaims as Record<string, unknown> | undefined) || {},
        mfaEnrolledCount: user.multiFactor?.enrolledFactors?.length ?? 0,
        disabled: Boolean(user.disabled),
      };
    },
    async setCustomUserClaims(uid, claims) {
      await auth.setCustomUserClaims(uid, claims);
    },
    async revokeRefreshTokens(uid) {
      await auth.revokeRefreshTokens(uid);
    },
  };
}

export async function runProvisionDeveloperAdmin(input: {
  uid: string | undefined;
  projectId: string;
  apply?: boolean;
  statusOnly?: boolean;
  revokeTokens?: boolean;
  adapter?: ProvisionAdminAdapter;
}): Promise<ProvisionResult> {
  const mode: ProvisionResult['mode'] = input.statusOnly
    ? 'STATUS'
    : input.apply
      ? 'APPLY'
      : 'DRY_RUN';
  const uidCheck = validateProvisionTargetUid(input.uid);
  if (!uidCheck.ok || !uidCheck.uid) {
    return {
      ok: false,
      mode,
      code: 'INVALID_UID',
      projectId: input.projectId,
      uid: '',
      message: uidCheck.error || 'Invalid UID.',
    };
  }
  if (!input.projectId.trim()) {
    return {
      ok: false,
      mode,
      code: 'MISSING_PROJECT_ID',
      projectId: '',
      uid: uidCheck.uid,
      message: 'Missing FIREBASE_PROJECT_ID and firebase-applet-config.json projectId.',
    };
  }

  const nextSteps = [
    `Set Render env DEVELOPER_ADMIN_UIDS="${uidCheck.uid}"`,
    'Starter Tier (billing-free, no IAM): set Render env ADMIN_AUTH_MODE="uid_allowlist_only" and ADMIN_REAUTH_MAX_AGE_SEC="900" (note: MFA & revocation checks remain unavailable on Starter Tier, and firestore.rules keeps direct admin reads locked).',
    'Upgraded project (with IAM): enroll MFA on the developer account, run with --apply, keep ADMIN_AUTH_MODE="claims_and_uid", and set REQUIRE_ADMIN_MFA="true".',
    'Sign out and sign back in on https://durusto.onrender.com/auth/admin/login to verify your session.',
  ];

  if (mode === 'DRY_RUN') {
    return {
      ok: true,
      mode,
      code: 'DRY_RUN_READY',
      projectId: input.projectId,
      uid: uidCheck.uid,
      message: 'Dry-run only. No remote Firebase Auth claims or tokens were modified.',
      nextSteps: [
        `Re-run with --apply in an environment with roles/firebaseauth.admin IAM access.`,
        ...nextSteps,
      ],
    };
  }

  const adapter = input.adapter ?? createFirebaseProvisionAdapter(input.projectId);
  try {
    const existing = await adapter.getUser(uidCheck.uid);
    const existingClaims = existing.customClaims || {};
    const preservedClaimKeys = Object.keys(existingClaims).filter(
      (k) => k !== 'admin' && k !== 'developer'
    );

    if (mode === 'STATUS') {
      return {
        ok: true,
        mode,
        code: 'STATUS_OK',
        projectId: input.projectId,
        uid: uidCheck.uid,
        mfaEnrolledCount: existing.mfaEnrolledCount,
        hasAdminClaim: existingClaims.admin === true,
        hasDeveloperClaim: existingClaims.developer === true,
        preservedClaimKeys,
        message: existing.disabled
          ? 'User exists but is currently disabled in Firebase Auth.'
          : 'Inspected Firebase Auth claim and MFA status (read-only).',
      };
    }

    if (existing.disabled) {
      return {
        ok: false,
        mode,
        code: 'USER_DISABLED',
        projectId: input.projectId,
        uid: uidCheck.uid,
        message: 'Refusing to grant developer admin claims to a disabled account.',
      };
    }

    const nextClaims = buildNextAdminClaims(existingClaims);
    await adapter.setCustomUserClaims(uidCheck.uid, nextClaims);

    const shouldRevoke = input.revokeTokens !== false;
    if (shouldRevoke) {
      await adapter.revokeRefreshTokens(uidCheck.uid);
    }

    return {
      ok: true,
      mode,
      code: 'CLAIMS_APPLIED',
      projectId: input.projectId,
      uid: uidCheck.uid,
      mfaEnrolledCount: existing.mfaEnrolledCount,
      hasAdminClaim: true,
      hasDeveloperClaim: true,
      preservedClaimKeys,
      refreshTokensRevoked: shouldRevoke,
      message: 'Custom claims { admin: true, developer: true } applied while preserving existing claims.',
      nextSteps,
    };
  } catch (err) {
    const classified = classifyIamError(err);
    return {
      ok: false,
      mode,
      code: classified.code,
      projectId: input.projectId,
      uid: uidCheck.uid,
      message: classified.message,
      nextSteps,
    };
  }
}

function parseArg(prefix: string): string | undefined {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

function resolveDefaultProjectId(): string {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const appletConfig = fs.existsSync(configPath)
    ? (JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string })
    : {};
  return (process.env.FIREBASE_PROJECT_ID || appletConfig.projectId || '').trim();
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  const uid = parseArg('--uid=');
  const apply = process.argv.includes('--apply');
  const statusOnly = process.argv.includes('--status');
  const noRevoke = process.argv.includes('--no-revoke');
  const projectId = resolveDefaultProjectId();

  runProvisionDeveloperAdmin({
    uid,
    projectId,
    apply,
    statusOnly,
    revokeTokens: !noRevoke,
  }).then((result) => {
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 1;
    }
  });
}
