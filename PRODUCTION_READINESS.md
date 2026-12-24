# DURUSTO — Production Readiness & Deployment Checklist

**Current Verdict:** **`SECURITY-HARDENED STAGING`**
*(Do NOT promote to controlled pilot or public traffic until Java emulator run + Firestore rules deploy, backend IAM, live App Check, live SMS OTP replacing client-stored booking handover codes, Cloudinary direct upload, CERT-In 180-day sink, backup/restore drill, and legal/CA sign-off below are completed and verified.)*

## 1. Environment Variable Matrix
| Variable | Purpose | Required When | Secret? | Verification |
|---|---|---|---|---|
| `NODE_ENV` | Enables CSP, HSTS, static `dist/` serving & startup warnings | Production | No | `production` on Render |
| `PORT` | HTTP listen port (Render injects automatically; 3000 local) | Always | No | Health check responds |
| `APP_URL` / `CORS_ALLOWED_ORIGINS` | Explicit CORS allowlist (no wildcard `*`) | Production | No | Trusted origin allowed, untrusted returns `403` |
| `FIREBASE_PROJECT_ID` | Defense-in-depth `aud`/`iss` verification (`wise-leaf-ljp90`) | Required for server Admin reads | No | Matches `firebase-applet-config.json` |
| `FIRESTORE_DATABASE_ID` | Named Firestore database (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`) | Required for server Admin reads | No | Never `(default)` |
| `FIREBASE_CHECK_REVOKED` | Enables `verifyIdToken(token, true)` (needs project IAM!) | Optional (user-owned project only) | No | Keep `false` until IAM confirmed |
| `VITE_FIREBASE_APP_CHECK_SITE_KEY` | Public reCAPTCHA v3 site key for App Check | App Check setup | No (public, domain-restricted) | Real `X-Firebase-AppCheck` token sent |
| `FIREBASE_APP_CHECK_ENFORCED` | Fails closed on missing/invalid App Check tokens | After live token test passes | No | Keep `false` until verified live |
| `GEMINI_API_KEY` | Backend Gemini AI problem classification | AI feature | **YES** | Must be set in Render separately from AI Studio |
| `VITE_MAPPLS_STATIC_KEY` | Browser Mappls Web SDK v3 key (referrer-restricted) | Mappls map view | No (public, referrer-restricted) | Allow `https://durusto.onrender.com` + localhost dev |
| `MAPPLS_CLIENT_ID` / `MAPPLS_CLIENT_SECRET` | Server Mappls OAuth2 credentials | Mappls OAuth2 | **YES** | Never prefix with `VITE_` |
| `MAPPLS_REST_KEY` | Server Mappls static REST key | Mappls static mode | **YES** | Never prefix with `VITE_` |
| `CLOUDINARY_CLOUD_NAME` / `API_KEY` / `API_SECRET` | Signed upload signature endpoint (`503` when unset) + direct browser upload | Live cloud media | `API_SECRET`: **YES** | Enable SHA-256 signing in Cloudinary console & verify live |
| `ALLOW_DEMO_OTP` | Dev-only isolation switch (startup **throws** if `true` in prod) | Production | No | **Must be `"false"`** in production |
| `OTP_HMAC_SECRET` | Keyed HMAC-SHA256 + HKDF AES-256-GCM secret (≥16 chars) for **in-app 6-digit Start/Completion codes** & OTP digests | **Required in prod** (fail-closed `503 VERIFICATION_SECRET_MISSING`) | **YES** | Ephemeral dev fallback only when `NODE_ENV !== 'production'` |
| `SMS_PROVIDER` / `SMS_API_KEY` / `SMS_SENDER_ID` / `SMS_DLT_ENTITY_ID` / `SMS_DLT_TEMPLATE_ID` | TRAI DLT SMS OTP credentials (`503` until adapter registered) | Live SMS OTP | `SMS_API_KEY`: **YES** | Wire concrete `SmsProviderAdapter`; never log plaintext OTP |
| `REDIS_URL` | Shared atomic Redis rate limiting (`redis://` / `rediss://`) | Multi-instance scaling | **YES** | Single instance runs in-memory without paid Redis |
| `REQUIRE_REDIS_RATE_LIMIT` | Fails closed (`503`) if Redis unavailable | Multi-instance scaling | No | `false` on single instance; `true` on multi-instance |
| `STRICT_PROD_STARTUP` | Fails boot on conflicting mandatory security flags | Hardened production | No | Enable after env vars verified |
| `CERTIN_LOG_SINK_URL` / `CERTIN_LOG_SINK_TOKEN` | India-region 180-day HTTPS ICT log archive | CERT-In compliance | Token: **YES** | Admin `POST /api/security/log-sink-test` |
| `GRIEVANCE_OFFICER_NAME` / `EMAIL` | E-Commerce Rules public grievance contact | Public launch | No | Displayed on `/api/compliance/notice` |
| `CERTIN_POC_EMAIL` | Named CERT-In 6-hour incident Point of Contact | Public launch | No | Tracked in admin `/api/security/status` |
| `DATA_RETENTION_DRY_RUN` | Prevents automated destructive deletions | Always (until approved) | No | Keep `"true"` |

> **Important:** Google AI Studio Secrets do **NOT** automatically transfer to Render. Configure every required secret manually in Render Dashboard → Environment.
>
> **Backend IAM Requirement:** `server/authority.ts` and `server/consent.ts` read authoritative user/professional/booking/consent records via ADC (`firebase-admin/firestore`, zero embedded service account JSON). Grant the backend runtime **`roles/datastore.viewer`** (minimum) on project `wise-leaf-ljp90`; without it, AI classification, media signing, and protected routes **fail closed with HTTP `503`**.

## 2. Exact Reviewed Firestore Rules Deployment Command
Target **named** database only (never `(default)`):
```bash
firebase deploy --only firestore:ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9 --project wise-leaf-ljp90
```
*(Verify `firebase.json` maps `"database": "ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9"` to `"rules": "firestore.rules"` before executing.)*

## 3. Backup & Disaster Recovery Procedure (`BLOCKED — EXTERNAL ACTION REQUIRED`)
- Template script: `scripts/backup-firestore.sh` (invoke via `bash scripts/backup-firestore.sh`; defaults to safe `--dry-run`; supports `--validate-only`, `--retention-days` [default `180`, fails `<30`, warns `<180`], `--manifest-out` [JSON metadata with `backupAndRestoreVerified: false`], and `--alert-webhook-url` [HTTPS-only validation]; documents AES-256 default / CMEK recommended encryption; emits structured JSON `BACKUP_SCRIPT_FAILED` on `EXIT` trap — outbound webhook POST is not yet wired; hard-blocks production restore unless **both** `--allow-production-restore` and `--confirm-production-db ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9` are passed).
- **Target RPO/RTO (design objectives, NOT yet achieved):** RPO 24h (daily scheduled export) / RTO 4h.
- **Required setup:**
  1. Confirm Blaze billing & project ownership on `wise-leaf-ljp90`.
  2. Create a dedicated GCS bucket in **`asia-south1` (Mumbai, India)** with **Object Retention / Soft Delete** enabled so compromised admins cannot wipe backups.
  3. Grant `roles/datastore.importExportAdmin` + `roles/storage.objectCreator` (export) / `roles/storage.objectViewer` (restore) to a dedicated scheduler service account.
  4. Schedule daily runs of `bash scripts/backup-firestore.sh --bucket gs://<bucket> --retention-days 180 --manifest-out /tmp/backup-manifest.json --execute`.
  5. Perform a quarterly **restore drill into a staging database** (never overwrite production blindly), measure actual RPO/RTO, and only then change `backupAndRestoreVerified` to `true`.

## 3.1 Separate Firebase Environment Identity & Least-Privilege IAM Matrix
| Environment | Runtime Identity | Recommended Least-Privilege Roles | Notes |
|---|---|---|---|
| **AI Studio Preview** | `ais-sandbox@ais-asia-east1-ad48889b024a446.iam.gserviceaccount.com` | Managed sandbox identity (shared across user's preview apps) | Starter Tier projects cannot grant custom IAM until upgraded to a user-owned Cloud project; **do NOT treat as production SA** |
| **Staging / Local Dev** | Separate staging project/DB or local JDK 11+ emulator (`durusto-rules-test`) | Emulator needs zero IAM/prod credentials | Never run restore drills against production |
| **Production (Render)** | Dedicated Render ADC / WIF identity (**distinct from preview SA**) | `roles/datastore.viewer` (`roles/datastore.user` only if backend writes needed); `roles/firebaseauth.viewer` **only** if `FIREBASE_CHECK_REVOKED=true` | Never grant Owner/Editor; `server/auth.ts` also accepts `decoded.admin === true` claim in addition to verified `ADMIN_EMAIL` |

## 4. Render Build & Start Settings
- Build command: `npm install && npm run build`
- Start command: `npm start` (`node server.js`)
- Health check path: `/api/health` (minimal `{ ok: true, timestamp }`)

## 5. Standardized Integration & Control Inventory
Status labels: `LIVE-VERIFIED` · `CODE-TESTED` · `MOCK-VERIFIED` · `STATICALLY-VERIFIED` · `CONFIGURATION-PENDING` · `NOT-IMPLEMENTED` · `NOT-RUN` · `EXTERNAL-BLOCKER`

| Provider / Control | Config Variables (Public vs Secret) | Auth / Failure Behavior | Current Status |
|---|---|---|---|
| **Firebase Auth (ID Token)** | `FIREBASE_PROJECT_ID` (public), `FIREBASE_CHECK_REVOKED` | Public JWKS verify (`aud`/`iss` checked); `401` invalid/expired; `503` IAM outage on `checkRevoked=true` | `CODE-TESTED` · `NOT-RUN` (live tokens pending) |
| **Firebase Admin / Firestore Authority** | `FIRESTORE_DATABASE_ID` (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`); ADC-only | Named DB enforced (`(default)` hard-blocked); prod mock-store injection blocked; fails closed `503` without `roles/datastore.viewer` | `MOCK-VERIFIED` · `EXTERNAL-BLOCKER` (IAM pending) |
| **Firestore Security Rules** | `firebase.json` -> `firestore.rules` + `.github/workflows/firestore-rules-ci.yml` | Default-deny, immutable fields, `isDemo` create lock, terminal-status write locks, HTTPS `photoUrl`, complaint `againstProId` binding, `repairCard`/evidence bounds | `STATICALLY-VERIFIED` (ESLint + CI YAML) · `NOT-RUN` (CI workflow run) · `EXTERNAL-BLOCKER` (local Java JRE absent; deploy pending) |
| **Firebase App Check** | `VITE_FIREBASE_APP_CHECK_SITE_KEY` (public), `FIREBASE_APP_CHECK_ENFORCED` | reCAPTCHA v3; `401` missing/invalid when enforced; zero debug tokens | `CODE-TESTED` · `CONFIGURATION-PENDING` |
| **Gemini AI (`@google/genai`)** | `GEMINI_API_KEY` (**secret**) | Pre-/post-Gemini authoritative consent + `minimizeTextForAi` PII strip + strict Zod output validation; `20s` timeout; `store: false`; `503` if unset | `MOCK-VERIFIED` · `CONFIGURATION-PENDING` (Render key) |
| **Mappls (MapmyIndia)** | `VITE_MAPPLS_STATIC_KEY` (public referrer-restricted); `MAPPLS_CLIENT_ID`/`SECRET`/`REST_KEY` (**secret**) | OAuth2/Static Key; SSRF host allowlist (`mappls.com`/`mapmyindia.com`); `mapplsLimiter` before Firestore Admin; `8s` timeout; Haversine fallback | `CODE-TESTED` · `CONFIGURATION-PENDING` (keys) |
| **Cloudinary Media** | `CLOUDINARY_CLOUD_NAME`/`API_KEY` (non-secret), `CLOUDINARY_API_SECRET` (**secret**) | `server/media.ts`: strict `publicId` allowlist, MIME↔ext allowlist, size caps, booking ownership, `type=authenticated` SHA-256 upload signature, signed `private_download_url` delivery (`60–900s`), authenticated destroy (`CUSTOMER_ERASURE` & non-admin `ORPHAN_CLEANUP` legal hold / `ADMIN_TAKEDOWN`, dup `409`), direct browser `FormData` upload; `503` when unset | `CODE-TESTED` + `MOCK-VERIFIED` (destroy) · `CONFIGURATION-PENDING` (credentials + SHA-256 live test) |
| **In-App 6-Digit Start & Completion Codes** | `OTP_HMAC_SECRET` (**secret**, ≥16 chars) | Zero SMS/Phone Auth dependency; HMAC-SHA256 digest + AES-256-GCM customer-only ciphertext; pro 2-digit prefix only; atomic single-use, replay `409`, booking-state gate `409 INVALID_BOOKING_STATE`, expiry `410`, 5-attempt lockout `423`, cooldown `429`, revocation, completion never auto-sets `RESOLVED`; `503 VERIFICATION_SECRET_MISSING` in prod if unset; `/api/verification-codes/status` admin-gated | `MOCK-VERIFIED` + `CODE-TESTED` (`npm run test:trust`) · `EXTERNAL-BLOCKER` (live Firestore IAM/transactions pending) |
| **In-App Complaint Management & Support** | None (uses named Firestore DB + `durusto00@gmail.com` / LinkedIn) | 12 categories, `DUR-CMP-YYYY-NNNNNN` atomic counter IDs, 10-state machine, participant scoping, IDOR-hardened booking resolution, `INTERNAL_ADMIN` note isolation, canonical Cloudinary evidence check (blocked on `GENERAL` complaints), appeals, legal-hold erasure block (`409 LEGAL_HOLD_ACTIVE`) | `MOCK-VERIFIED` + `CODE-TESTED` (`npm run test:trust`) · `EXTERNAL-BLOCKER` (live Firestore IAM/transactions pending) |
| **SMS / OTP (TRAI DLT)** | `OTP_HMAC_SECRET`/`SMS_API_KEY` (**secret**), `SMS_PROVIDER`/`SMS_SENDER_ID`/`SMS_DLT_ENTITY_ID`/`SMS_DLT_TEMPLATE_ID`, `ALLOW_DEMO_OTP="false"` | HMAC-SHA256 bound to `uid`+`phone`+`purpose`+`repairId`+`assignedProId`; formal `SmsProviderAdapter` contract; prod blocks demo OTP; `503 SMS_ADAPTER_NOT_IMPLEMENTED` until concrete adapter registered | `MOCK-VERIFIED` (engine) · `NOT-IMPLEMENTED` (concrete DLT adapter) · `CONFIGURATION-PENDING` |
| **Redis Rate Limiting** | `REDIS_URL` (**secret**), `REQUIRE_REDIS_RATE_LIMIT` | Atomic Lua `INCR`+`PEXPIRE`; `503` when required & absent; single-instance memory fallback (`otpAttemptMap`/`otpReplayCache` remain process-local Maps) | `CODE-TESTED` · `CONFIGURATION-PENDING` (only if >1 instance) |
| **CERT-In 180-day Log Sink** | `CERTIN_LOG_SINK_URL`, `CERTIN_LOG_SINK_TOKEN` (**secret**) | HTTPS-only, SSRF-blocked, UTC/IST, redacted; 1 retry; stderr failure alert | `MOCK-VERIFIED` · `EXTERNAL-BLOCKER` (India SIEM pending) |
| **Backup & Restore** | `scripts/backup-firestore.sh` | Export/restore split; dry-run default; `--validate-only`, `--retention-days`, `--manifest-out`, HTTPS `--alert-webhook-url`; dual-flag prod restore hard-block | `CODE-TESTED` (dry-run & validation) · `EXTERNAL-BLOCKER` (`asia-south1` bucket + drill) |
| **Transactional Email** | None configured (official support inbox `durusto00@gmail.com` shown via safe `mailto:`) | Reported as `NOT_IMPLEMENTED_MAILTO_ONLY` in `/api/security/status` | `NOT-IMPLEMENTED` |

## 6. External Actions Required Before Launch
1. **Firebase Console & IAM (`wise-leaf-ljp90`):** Assign a **distinct** Render production runtime ADC/WIF identity (not preview SA `ais-sandbox@ais-asia-east1-ad48889b024a446.iam.gserviceaccount.com`) with `roles/datastore.viewer` (minimum) and `roles/firebaseauth.viewer` only if `FIREBASE_CHECK_REVOKED=true`; separate backup/export principal (`roles/datastore.importExportAdmin` + `roles/storage.objectCreator`/`objectViewer`). Enable App Check (reCAPTCHA v3), set `VITE_FIREBASE_APP_CHECK_SITE_KEY`, test real tokens, then set `FIREBASE_APP_CHECK_ENFORCED=true`.
2. **Firestore Emulator CI & Rules Deploy:** Run `.github/workflows/firestore-rules-ci.yml` on GitHub Actions (or `npm run test:rules` locally with Java JRE 11+) to execute `PASS [1]`–`[17]`, then manually deploy: `firebase deploy --only firestore:ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9 --project wise-leaf-ljp90`. *(Note: backend `roles/datastore.user` is required on the Render runtime identity so transactions can persist `verificationChallenges`, `counters`, and `complaints`.)*
3. **CERT-In Log Sink:** Provision an India-region HTTPS immutable 180-day log archive, set `CERTIN_LOG_SINK_URL` + `CERTIN_LOG_SINK_TOKEN`, and verify via admin `POST /api/security/log-sink-test`.
4. **Backup & Restore:** Enable Blaze + `asia-south1` bucket + retention lock + scheduled export + real staging restore drill.
5. **Redis (only if scaling >1 instance):** Attach Upstash/Render Key Value, set `REDIS_URL`, and enable `REQUIRE_REDIS_RATE_LIMIT=true`.
6. **Legal & Governance:** Designate Grievance Officer & CERT-In PoC, publish entity name/address, execute vendor DPAs, complete Dark Patterns self-audit prior to 1 Jan 2027, and complete Indian counsel review prior to DPDP 13 May 2027 commencement.
7. **Media & OTP:** Configure Cloudinary credentials + enable SHA-256 signing in Cloudinary console to live-verify direct upload, `POST /api/media/delivery-url`, and `POST /api/media/delete` / `DELETE /api/media/evidence`; register a concrete TRAI DLT `SmsProviderAdapter` (`SMS_PROVIDER`, `SMS_API_KEY`, `SMS_SENDER_ID`, `SMS_DLT_ENTITY_ID`, `SMS_DLT_TEMPLATE_ID`, `OTP_HMAC_SECRET`; currently returns `503 SMS_PROVIDER_NOT_CONFIGURED` / `503 SMS_ADAPTER_NOT_IMPLEMENTED` in prod).
