/**
 * Safe Developer-Admin Provisioning CLI (Dry-Run by Default).
 *
 * Sets the server-side Firebase Auth custom claims `{ admin: true, developer: true }`
 * on ONE exact Firebase UID. Never hardcodes emails, passwords, or private keys.
 *
 * IMPORTANT IAM NOTICE:
 * - `setCustomUserClaims()` requires IAM permissions (Application Default Credentials
 *   on a user-owned, upgraded Firebase project). It will NOT succeed on Google-hosted
 *   Starter Tier workspaces without IAM.
 * - After granting the claim, add the EXACT same UID to `DEVELOPER_ADMIN_UIDS` in your
 *   server environment and revoke old refresh tokens so the user receives a fresh token.
 *
 * Usage (dry run):
 *   npx tsx scripts/provision-developer-admin.ts --uid=<FIREBASE_UID>
 *
 * Usage (apply with IAM credentials):
 *   npx tsx scripts/provision-developer-admin.ts --uid=<FIREBASE_UID> --apply
 */
import fs from 'node:fs';
import path from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function parseArg(prefix: string): string | undefined {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

const uid = parseArg('--uid=');
const apply = process.argv.includes('--apply');
const revoke = process.argv.includes('--revoke');

if (!uid || !/^[a-zA-Z0-9_-]{6,128}$/.test(uid)) {
  console.error('Usage: npx tsx scripts/provision-developer-admin.ts --uid=<EXACT_FIREBASE_UID> [--apply] [--revoke]');
  process.exit(1);
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const appletConfig = fs.existsSync(configPath)
  ? (JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string })
  : {};
const projectId = (process.env.FIREBASE_PROJECT_ID || appletConfig.projectId || '').trim();

if (!projectId) {
  console.error('Missing FIREBASE_PROJECT_ID and firebase-applet-config.json projectId.');
  process.exit(1);
}

console.log(`Project: ${projectId}`);
console.log(`Target UID: ${uid}`);
console.log(`Claims to set: { admin: true, developer: true }`);
console.log(`Mode: ${apply ? 'APPLY' : 'DRY_RUN (no remote changes made)'}`);

if (!apply) {
  console.log('\nNext steps to enable developer admin access:');
  console.log(`1. Run with --apply in an environment with Firebase Admin IAM credentials.`);
  console.log(`2. Set server env: DEVELOPER_ADMIN_UIDS="${uid}"`);
  console.log('3. Enroll MFA (TOTP/Phone) on the account and set REQUIRE_ADMIN_MFA="true".');
  console.log('4. Optionally add `request.auth.uid in [\'' + uid + '\']` in firestore.rules.');
  console.log('5. Have the developer sign out and back in to refresh ID token claims.');
  process.exit(0);
}

async function run() {
  if (getApps().length === 0) {
    initializeApp({ projectId });
  }
  const auth = getAuth();
  const existing = await auth.getUser(uid!);
  const nextClaims = {
    ...(existing.customClaims || {}),
    admin: true,
    developer: true,
  };
  await auth.setCustomUserClaims(uid!, nextClaims);
  if (revoke) {
    await auth.revokeRefreshTokens(uid!);
  }
  console.log('SUCCESS: Custom claims updated for target UID.');
  console.log(`Remember to set DEVELOPER_ADMIN_UIDS="${uid}" on the server and re-authenticate.`);
}

run().catch((err) => {
  console.error('FAILED:', err instanceof Error ? err.message : 'UNKNOWN_ERROR');
  console.error('Note: setCustomUserClaims requires IAM permissions on a user-owned Firebase project.');
  process.exit(1);
});
