# DURUSTO — Production Setup, Security Validation & Render Deployment Guide

> **Security Notice**: Never commit `.env` files, API secrets, service account JSON files, or private credentials to GitHub. Configure all secrets strictly through your hosting provider's Environment settings (Render Dashboard / AI Studio Secrets).

---

## 1. Architecture Summary
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Framer Motion, Leaflet + OpenStreetMap
- **Backend**: Node.js + Express (`server.ts` compiled to `server.js` via `esbuild`), Helmet (production CSP + `same-origin-allow-popups` COOP for Google Sign-In popups), strict origin-allowlist CORS, `express-rate-limit`, Zod request validation
- **AI**: Server-side `@google/genai` Interactions API (`gemini-helium`) via `POST /api/ai/classify` — API key never leaves the server
- **Database & Auth**: Firebase Authentication (Google Sign-In) + Cloud Firestore Enterprise database (`firebase-applet-config.json`)
- **Hosting Target**: Render Web Service (`render.yaml` provided; manual deployment required)

## 2. Project Folder Structure
- `server.ts` — Express API + Vite dev middleware (dev) / static `dist/` SPA server (prod) + graceful `SIGTERM`/`SIGINT` shutdown (`server.js` is gitignored and regenerated on every `npm run build`)
- `server/media.ts` — Cloudinary private media lifecycle: strict `publicId` validation, SHA-256 signed `private_download_url` delivery (`POST /api/media/delivery-url`), and authorized authenticated destroy (`POST /api/media/delete`, `DELETE /api/media/evidence`)
- `server/verificationCodes.ts` — Server-authoritative in-app 6-digit Start & Completion Verification Code engine (HMAC-SHA256 + HKDF AES-256-GCM customer-only copy, pro 2-digit masked hint, fail-closed `OTP_HMAC_SECRET` in prod)
- `server/complaints.ts` — Server-authoritative 10-state Complaint Management engine (`DUR-CMP-YYYY-NNNNNN` atomic counter IDs, participant scoping, internal admin notes, legal hold)
- `.github/workflows/firestore-rules-ci.yml` — JDK 21 GitHub Actions CI verifying `firebase.json` mapping, backup validation, ESLint rules, lint, tests (incl. `npm run test:trust`), build, and `firebase-tools@15` Firestore Emulator suite (`PASS [1]`–`[17]`); zero prod secrets, never deploys rules
- `firebase.json` — Named Firestore database rules mapping (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9` array form) & Emulator Suite configuration (`firestore:8080`, `auth:9099`, `ui:4000`)
- `firestore.rules` — Hardened default-deny Firestore security rules with server timestamps, role escalation guards, 24-state booking enforcement, atomic acceptance checks, historical agreement locking, exact-address isolation, deny-all `verificationChallenges`/`counters`, and complaint subcollection scoping
- `firestore.rules.test.ts` — Automated Firebase Emulator security, concurrency (`Promise.allSettled`), mutual agreement versioning, and trust/complaint rules test suite (`PASS [1]`–`[17]`)
- `scripts/verify-core-logic.ts` — Pure Node verification of 24-state booking transitions, exact parity with `firestore.rules`, address gating, race-guard invariants, agreement version invalidation, 4 phases / 16 categories, and 14 languages
- `scripts/verify-trust-and-complaints.ts` — Automated verification of 6-digit Start/Completion codes, 10-state complaints, all 17 exact audit events, and fail-closed `401` checks across compiled `server.js` endpoints
- `scripts/verify-production-server.ts` — Self-terminating production smoke test for `server.js`
- `scripts/backup-firestore.sh` — Safe dry-run/validation export & restore template (invoke via `bash scripts/backup-firestore.sh`; supports `--validate-only`, `--retention-days`, `--manifest-out`, HTTPS `--alert-webhook-url`; never auto-restores over production)
- `render.yaml` — Render Web Service Blueprint (includes `SMS_DLT_ENTITY_ID` and `SMS_DLT_TEMPLATE_ID`)
- `src/lib/firestoreService.ts` — Typed Firestore CRUD, atomic transactions, and scoped real-time listeners for all 14 collections/subcollections
- `src/context/DurustoContext.tsx` — Role-aware app state strictly separating live Firestore accounts from `localStorage` Sandbox Mode

---

## 3. Firebase Project & Configuration
- **Project ID**: `wise-leaf-ljp90`
- **Firestore Database ID**: `ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`
- **Client Config**: `firebase-applet-config.json` (contains public web client config only — never private admin credentials)
- **Bootstrapped Admin Email**: `rinapathak470@gmail.com` (must have `email_verified: true`)
- **Additional Admins**: Add documents manually in Firebase Console under `/admins/{uid}` (client writes to `/admins` are permanently denied by security rules).
- **Admin Email & Public Repository Hygiene**: `prakashp1106/DURUSTO` is intentionally a **public** repository. The bootstrap admin email in `src/lib/firebase.ts`, `firestore.rules`, `firestore.rules.test.ts`, and this guide is an authorization identifier, **not** a secret credential. Authorization is strictly enforced by Firebase Auth (`email_verified: true`), server-side `firestore.rules`, and locked `/admins/{uid}` documents. Never commit `.env`, service-account JSON, private keys, or debug tokens, and apply HTTP-referrer/API restrictions to public browser keys (`firebase-applet-config.json`, `VITE_MAPPLS_STATIC_KEY`).

### Authentication Provider Setup
1. Open **Firebase Console → Authentication → Sign-in method**.
2. Verify **Google** is enabled (default for provisioned project).
3. *(Optional)* If enabling non-Google email/password accounts later, enable **Email/Password** and wire `createUserWithEmailAndPassword` / `signInWithEmailAndPassword` in `AuthPortal.tsx`.
4. **Do not** treat Firebase Authentication as identity or professional verification. Professionals start with `isEligible: false` and `verificationStatus: 'Registration Incomplete'` until reviewed by an Admin.

### Firebase Authorized Domains Setup (Required before going live)
1. Open **Firebase Console → Authentication → Settings → Authorized domains**.
2. Add your production domains:
   - Your Render domain (e.g. `<your-service>.onrender.com`)
   - Any custom domain (e.g. `app.durusto.example`)
3. Keep `localhost` enabled only for local development/testing.
4. Wait 1–2 minutes and test Google Sign-In popup (`signInWithPopup`) on the production HTTPS URL.

### Production Browser API Key Restrictions (Recommended)
The `apiKey` inside `firebase-applet-config.json` is a **public Firebase Web Client identifier**, not a private server secret. Before launching publicly:
1. Open **Google Cloud Console → APIs & Services → Credentials** for project `wise-leaf-ljp90`.
2. Select the browser API key used by the Firebase Web App.
3. Under **Application restrictions → Websites (HTTP referrers)**, restrict usage to your allowed origins (for example: `https://<your-service>.onrender.com/*`, any custom domain `https://<custom-domain>/*`, and `http://localhost:3000/*` for local testing).
4. Under **API restrictions**, limit the key to the Firebase/Identity Toolkit/Firestore APIs required by the web client.
5. Save changes and verify Google Sign-In and Firestore access still work on the production domain.

### Firestore Rules Deployment
- Rules live in `/firestore.rules` and are mapped via multi-database array syntax in `firebase.json` strictly to `ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9` (not `(default)`).
- Deploy manually via Firebase CLI (with `firebase.json` present):
  ```bash
  firebase login
  firebase deploy --only firestore:ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9 --project wise-leaf-ljp90
  ```
- **Note**: Confirm the rules deploy targets database `ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9` in Firebase Console → Firestore Database → Rules. Dispatch batches are capped at `MAX_DISPATCH_PROS = 9` to stay within Firestore's 20-unique-read batch rule limit.

---

## 4. Local Security & Emulator Testing
**Prerequisites** (note: Java JRE 11+ is required for the Firestore Emulator and is not pre-installed in lightweight cloud containers):
1. Install **Java JRE 11+** (e.g. `sudo apt install default-jre` on Debian/Ubuntu, or `brew install openjdk@17` on macOS).
2. Install the emulator test runner package locally:
   ```bash
   npm install -D @firebase/rules-unit-testing
   ```
3. Run the automated verification scripts:
   ```bash
   # Pure Node checks (state machine parity, privacy gate, race invariant, taxonomy, i18n)
   npm run test:core

   # Build + Render production server smoke test
   npm run build
   npm run test:prod

   # Real Firebase Firestore Emulator security, concurrency & agreement tests
   npm run test:rules
   ```

---

## 5. Environment Variables
Copy `.env.example` to `.env` for local development only (`.env*` is gitignored).

| Variable | Scope | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Server | Prod: `production` | Enables production CSP, strict static serving from `dist/`, and disables Vite dev middleware |
| `PORT` | Server | Yes (Render sets automatically) | HTTP port (`3000` locally) |
| `GEMINI_API_KEY` | **Server only** | Yes (for live AI) | Google Gemini API key used strictly by `POST /api/ai/classify` |
| `APP_URL` | Server | Recommended | Canonical production HTTPS URL (automatically added to CORS allowlist) |
| `CORS_ALLOWED_ORIGINS` | Server | Optional | Comma-separated extra origins permitted to call `/api/*` (never `*`) |
| `CLOUDINARY_CLOUD_NAME` | Server | Optional | Enables server-side `SHA-256` authenticated upload signature + pinned `uploadUrl` on `/api/media/upload-signature` (`mode: SIGNATURE_READY`) |
| `CLOUDINARY_API_KEY` | Server | Optional | Cloudinary API key (returned for signed upload form; secret stays server-side) |
| `CLOUDINARY_API_SECRET` | Server | Optional | Cloudinary secret (**never** prefix with `VITE_` or return to clients) |
| `CLOUDINARY_UPLOAD_PRESET` | Server | Optional | Upload preset name (default `durusto_evidence`) |
| `VITE_MAPPLS_STATIC_KEY` | **Public Browser** | Optional (for Mappls JS map) | Domain-restricted Mappls Static Key for Web Map JS SDK v3.0 (falls back to Leaflet + OpenStreetMap when unset) |
| `VITE_MAPPLS_SDK_VERSION` | Public Browser | Optional | Mappls Web Map JS SDK version (default `3.0`) |
| `MAPPLS_AUTH_MODE` | Server | Optional | `auto` (default), `oauth2`, or `static_key` |
| `MAPPLS_CLIENT_ID` | **Server only** | Optional (OAuth2) | Mappls OAuth 2.0 Client ID (**never** prefix with `VITE_`) |
| `MAPPLS_CLIENT_SECRET` | **Server only** | Optional (OAuth2) | Mappls OAuth 2.0 Client Secret (**never** prefix with `VITE_`) |
| `MAPPLS_REST_KEY` | **Server only** | Optional (Static REST) | Mappls server-side REST key for `access_token` APIs (**never** prefix with `VITE_`) |
| `FIRESTORE_DATABASE_ID` | Server | Prod recommended | Named Firestore DB (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`) for backend Admin SDK reads |
| `ALLOW_DEMO_OTP` | Server | Prod: `"false"` | Dev-only isolation switch — server refuses to boot if `"true"` in production |
| `OTP_HMAC_SECRET` | **Server only** | **Prod required** | HMAC-SHA256 + HKDF AES-256-GCM secret (≥16 chars) for **in-app 6-digit Start/Completion codes** (`503 VERIFICATION_SECRET_MISSING` in prod if unset) and OTP digests |
| `SMS_PROVIDER` / `SMS_API_KEY` / `SMS_SENDER_ID` / `SMS_DLT_ENTITY_ID` / `SMS_DLT_TEMPLATE_ID` | **Server only** | Live SMS OTP | TRAI DLT SMS OTP credentials (`503 SMS_PROVIDER_NOT_CONFIGURED` / `503 SMS_ADAPTER_NOT_IMPLEMENTED` until concrete `SmsProviderAdapter` is registered) |

> **Frontend Safety Rule**: Never put `GEMINI_API_KEY`, `CLOUDINARY_API_SECRET`, `MAPPLS_CLIENT_ID`, `MAPPLS_CLIENT_SECRET`, `MAPPLS_REST_KEY`, `OTP_HMAC_SECRET`, `SMS_API_KEY`, or any private key in `VITE_*` variables or frontend source files.
> **Current Unconfigured Integrations**: Concrete TRAI DLT SMS OTP adapter (`NOT-IMPLEMENTED`; `503` in prod, demo OTP blocked in prod), transactional email (`NOT-IMPLEMENTED`), Cloudinary live credentials (`CONFIGURATION-PENDING`; direct browser upload is implemented and fails closed with `503 CLOUDINARY_NOT_CONFIGURED` in prod until keys + SHA-256 signing are configured), Email/Password Auth (not pre-enabled in Firebase Console), Firebase App Check (`CONFIGURATION-PENDING`), backend ADC IAM (`roles/datastore.viewer` required for authoritative Firestore reads), and live Mappls API credentials (Leaflet + OpenStreetMap and explicit Haversine aerial fallback remain active until keys are configured).

---

## 6. Gemini API Configuration
- Endpoint: `POST /api/ai/classify`
- SDK: `@google/genai` Interactions API (`model: 'gemini-helium'`, `store: false`, JSON schema output)
- Validation: Zod schema restricts `problemText` length (`3–2000`), language code, up to 6 follow-up answers, and optional image payload (`jpeg`/`png`/`webp`).
- Fallback honesty: If `GEMINI_API_KEY` is missing on the server, `/api/ai/classify` returns HTTP `503` (`GEMINI_NOT_CONFIGURED`) and the UI explicitly labels any fallback classification as `DEMO_FALLBACK`.

### 6.1 Mappls (MapmyIndia) Location Services Configuration
- **Backend Proxy**: `/api/mappls/*` (`server/mappls.ts`) with Zod validation, `8000ms` timeouts, `60 req / 15 min` rate limiting, bounded LRU cache (`250` entries), and zero secret/token logging.
- **Auth Modes**:
  - **OAuth 2.0 (`MAPPLS_CLIENT_ID` + `MAPPLS_CLIENT_SECRET`)**: Token fetched from `outpost.mappls.com/api/security/oauth/token` and cached until `expires_in - 60s`.
  - **Static REST Key (`MAPPLS_REST_KEY`)**: Sent server-side only via `access_token` query param to supported Mappls hosts.
  - **Browser Map SDK (`VITE_MAPPLS_STATIC_KEY`)**: Used strictly to render Web Map JS SDK v3.0. In the **Mappls Console**, restrict this key by **HTTP referrer / allowed domains** (`https://<your-service>.onrender.com/*`, custom domains, `http://localhost:3000/*`) and limit enabled APIs to Map JS SDK only.
- **Graceful Fallback**: When unconfigured, server endpoints return HTTP `503 MAPPLS_NOT_CONFIGURED` (except `/api/mappls/aerial-distance`, which returns `HAVERSINE_FALLBACK` clearly marked as straight-line aerial distance, never driving ETA). The frontend renders Leaflet + OpenStreetMap inside `MapplsMapCanvas.tsx` with proper attribution.
- **Licensing & Attribution**: Preserve Mappls logo/attribution whenever rendering Mappls maps or data, and review your Mappls plan's commercial quota, caching, and storage terms before enabling production traffic.
- **Note for Render**: Because `VITE_MAPPLS_STATIC_KEY` is compiled into the frontend bundle at build time, set it in **Render Dashboard → Environment** *before* triggering a build/deploy.

---

## 7. Render Deployment Setup
You can deploy using the included `render.yaml` Blueprint **or** create the service manually:

1. Push the clean repository to GitHub (verify `.env`, `server.js`, and `*.log` are NOT tracked via `git status`).
2. Log into **Render Dashboard → New → Web Service** (or **Blueprint** to auto-import `render.yaml`).
3. Connect the GitHub repository (`prakashp1106/DURUSTO`) and select branch `main`.
4. Configure the exact service settings:
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
5. Add Environment Variables in **Render Dashboard → Environment**:
   - **Startup / Core**: `NODE_ENV=production`, `APP_URL=https://<your-service>.onrender.com`, `CORS_ALLOWED_ORIGINS=https://<your-service>.onrender.com` *(add custom domain comma-separated if applicable; Render injects `PORT` automatically)*
   - **Gemini AI (server-only)**: `GEMINI_API_KEY=<your-key>`
   - **Mappls Browser SDK (public, set *before* build)**: `VITE_MAPPLS_STATIC_KEY=<domain-restricted-static-key>`, `VITE_MAPPLS_SDK_VERSION=3.0`
   - **Mappls Backend REST (server-only)**: `MAPPLS_AUTH_MODE=auto` (`auto` | `oauth2` | `static_key`), `MAPPLS_CLIENT_ID`, `MAPPLS_CLIENT_SECRET`, and/or `MAPPLS_REST_KEY` *(optional endpoint overrides match `.env.example`)*
   - **Cloudinary (optional, server-only signature)**: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_PRESET`
6. Click **Create Web Service** and monitor deploy logs until `DURUSTO server listening on http://localhost:<PORT> (production)`.
7. Add the assigned `*.onrender.com` domain (and custom domain if configured) to **Firebase Console → Authentication → Settings → Authorized domains**, and restrict browser keys in **Google Cloud Console** and **Mappls Console**.
8. Deploy Firestore rules manually to the named database:
   `firebase login && firebase deploy --only firestore:ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9 --project wise-leaf-ljp90`

### Responsibility Split
- **Completed in repository code**: Express + Vite production build (`server.js` `230.1kb`, `index-CnWKyxAp.js` `499.54kB` via `npm run build` / `index-B4wFZCEv.js` `304.01kB` via `compile_applet`, `MAPS=0`), Helmet CSP/COOP, strict CORS (`GET,POST,PATCH,DELETE,OPTIONS`, without `X-Consent-AI`), pre-parse IP rate limiting + independent route limiters (`api`, `ai`, `media`, `otp`, `mappls`, `compliance`, `sec_admin`), Zod request + AI output validation, server-authoritative consent (`server/consent.ts`), account/eligibility/booking ownership checks (`server/authority.ts`), in-app 6-digit Start/Completion verification codes (`server/verificationCodes.ts`), 10-state Complaint Management (`server/complaints.ts`, IDOR-hardened booking resolution & legal hold on `ORPHAN_CLEANUP`), official support contacts (`HelpSupportPanel.tsx`), server HMAC OTP engine + formal `SmsProviderAdapter` contract (`server/otp.ts`), Gemini 20s timeout + structured output validation, Mappls OAuth2/Static-Key proxy, Leaflet fallback, Cloudinary private media lifecycle (`server/media.ts`), hardened Firestore Security Rules (null-safe `.get()` + verification timestamp allowlist), JDK 21 + Bun CI workflow (`.github/workflows/firestore-rules-ci.yml`, matching `bun.lock`, run pending on GitHub), backup validation script (`scripts/backup-firestore.sh`), and automated test suites (`PASS [1]`–`[17]`, `npm run test:trust` incl. 5 master-closure regression tests).
- **One-time external account configuration**: Distinct Render production IAM identity with `roles/datastore.user` (needed for server-side verification-code/complaint transactions) on `wise-leaf-ljp90`, `OTP_HMAC_SECRET` (≥16 chars), Mappls Console keys & HTTP referrer restrictions, Google Cloud Firebase Web API key referrer restrictions, Firebase Authorized Domains, named-database Firestore rules deployment, Gemini API key, TRAI DLT SMS adapter & credentials, Cloudinary credentials + SHA-256 signing, CERT-In 180-day India log sink, and `asia-south1` backups. *(Note: repo uses `bun.lock`; `render.yaml` currently specifies `npm install && npm run build`, which works without a lockfile error in Node runtime but is non-lockfile-pinned unless switched to `bun install --frozen-lockfile` or accompanied by a committed `package-lock.json`.)*
- **Manual deployment actions**: Push to GitHub, run CI workflow on GitHub Actions, create Render Web Service, enter env vars, click Deploy, verify `/api/health`, and run live smoke tests.
- **Pending / unimplemented live integrations**: Concrete TRAI DLT SMS gateway adapter (`NOT-IMPLEMENTED`; `503` in prod), transactional email (`NOT-IMPLEMENTED_MAILTO_ONLY`), Cloudinary live credentials (`CONFIGURATION-PENDING`), Email/Password Auth, and Firebase App Check enforcement.

---

## 8. Production Verification Checklist
Run after Render reports the service is **Live**:
- [ ] `GET https://<domain>/api/health` returns minimal HTTP `200` with `{ ok: true, timestamp }` and zero secret values or integration inventory. Check detailed posture on admin-only `GET /api/security/status` instead.
- [ ] `GET https://<domain>/api/does-not-exist` returns HTTP `404` JSON (not `index.html`).
- [ ] `GET https://<domain>/` loads the Entry Screen (`How would you like to use DURUSTO?`) with zero console errors.
- [ ] Security headers present: `Content-Security-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, no `X-Powered-By`.
- [ ] Google Sign-In popup succeeds on the production HTTPS domain for:
  - 1 `USER` account (returning login + refresh persistence verified)
  - 2 `SERVICE_PROFESSIONAL` accounts (both default to `isEligible: false` until Admin approves)
  - 1 verified `ADMIN` account (`rinapathak470@gmail.com` or `/admins/{uid}`)
- [ ] Real concurrent acceptance test: dispatch 1 request to 2 eligible pros, click Accept simultaneously in 2 separate browsers → exactly 1 wins, 1 receives rejection, 1 `v1` agreement exists.
- [ ] Mutual agreement test: confirm v1, edit terms to v2 (prior confirmation invalidated), confirm v2 from both sides → status becomes `CONFIRMED` and exact address unlocks ONLY for the assigned pro.
- [ ] Repair Card persists across page refresh, logout, and re-login.
- [ ] AI classification returns live `GEMINI_BACKEND` response.
- [ ] Live Mappls check (if configured): Map JS SDK v3.0 tiles render, Autosuggest/Reverse Geocode work, Distance Matrix/Route ETA return real durations, and POI Along Route returns results post-`CONFIRMED`.
- [ ] Confirm Demo Sandbox controls, simulated OTPs, and local video previews remain explicitly labeled as demo/preview.

---

## 9. Rollback Instructions
1. **Application Rollback (Render)**: Open **Render Dashboard → Service → Events/Deploys**, locate the previous healthy deploy, and click **Rollback to this deploy**.
2. **Firestore Rules Rollback**:
   - Check out the previous known-good commit of `firestore.rules` locally (or open **Firebase Console → Firestore Database → Rules → History**) and republish the prior rule version.
3. **Emergency Disablement**: If an API credential is exposed, rotate `GEMINI_API_KEY` (or Cloudinary credentials) immediately in Google AI Studio / Cloud Console and update the secret in Render Environment settings (triggers automatic restart).
4. **Incident Note**: Firestore rules history and app rollback never delete customer Repair Cards or audit logs.
