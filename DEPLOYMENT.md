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
- `firebase.json` — Named Firestore database rules mapping (`ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9` array form) & Emulator Suite configuration (`firestore:8080`, `auth:9099`, `ui:4000`)
- `firestore.rules` — Hardened default-deny Firestore security rules with server timestamps, role escalation guards, 24-state booking enforcement, atomic acceptance checks, historical agreement locking, and exact-address isolation
- `firestore.rules.test.ts` — Automated Firebase Emulator security, concurrency (`Promise.allSettled`), and mutual agreement versioning test suite
- `scripts/verify-core-logic.ts` — Pure Node verification of 24-state booking transitions, exact parity with `firestore.rules`, address gating, race-guard invariants, agreement version invalidation, 4 phases / 16 categories, and 14 languages
- `scripts/verify-production-server.ts` — Self-terminating production smoke test for `server.js`
- `render.yaml` — Render Web Service Blueprint
- `src/lib/firestoreService.ts` — Typed Firestore CRUD, atomic transactions, and scoped real-time listeners for all 14 collections/subcollections
- `src/context/DurustoContext.tsx` — Role-aware app state strictly separating live Firestore accounts from `localStorage` Sandbox Mode

---

## 3. Firebase Project & Configuration
- **Project ID**: `wise-leaf-ljp90`
- **Firestore Database ID**: `ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9`
- **Client Config**: `firebase-applet-config.json` (contains public web client config only — never private admin credentials)
- **Bootstrapped Admin Email**: `rinapathak470@gmail.com` (must have `email_verified: true`)
- **Additional Admins**: Add documents manually in Firebase Console under `/admins/{uid}` (client writes to `/admins` are permanently denied by security rules).
- **Admin Email & Repository Visibility**: The bootstrap admin email in `src/lib/firebase.ts`, `firestore.rules`, `firestore.rules.test.ts`, and this guide is an authorization identifier, **not** a secret credential. Keep the GitHub repository **private** by default to limit unnecessary email exposure, and remember that removing the email string alone does not make admin access secure — authorization is enforced by Firebase Auth (`email_verified: true`), server-side `firestore.rules`, and locked `/admins/{uid}` documents.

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
  firebase use wise-leaf-ljp90
  firebase deploy --only firestore:ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9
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
| `CLOUDINARY_CLOUD_NAME` | Server | Optional | Enables server-side HMAC-SHA1 upload signature on `/api/media/upload-signature` (`mode: SIGNATURE_READY`) |
| `CLOUDINARY_API_KEY` | Server | Optional | Cloudinary API key (returned for signed upload form; secret stays server-side) |
| `CLOUDINARY_API_SECRET` | Server | Optional | Cloudinary secret (**never** prefix with `VITE_` or return to clients) |
| `CLOUDINARY_UPLOAD_PRESET` | Server | Optional | Upload preset name (default `durusto_evidence`) |

> **Frontend Safety Rule**: Never put `GEMINI_API_KEY`, `CLOUDINARY_API_SECRET`, or any private key in `VITE_*` variables or frontend source files.
> **Current Unconfigured Integrations**: SMS OTP delivery (`otpDelivery: "DEMO_LOCAL_OTP"`), transactional email (`emailNotifications: "NOT_CONFIGURED"`), direct browser-to-Cloudinary file upload (`LOCAL_PREVIEW_ONLY`), Email/Password Auth (not pre-enabled in Firebase Console), and Firebase App Check (`recaptchaSiteKey: ""`).

---

## 6. Gemini API Configuration
- Endpoint: `POST /api/ai/classify`
- SDK: `@google/genai` Interactions API (`model: 'gemini-helium'`, `store: false`, JSON schema output)
- Validation: Zod schema restricts `problemText` length (`3–2000`), language code, up to 6 follow-up answers, and optional image payload (`jpeg`/`png`/`webp`).
- Fallback honesty: If `GEMINI_API_KEY` is missing on the server, `/api/ai/classify` returns HTTP `503` (`GEMINI_NOT_CONFIGURED`) and the UI explicitly labels any fallback classification as `DEMO_FALLBACK`.

---

## 7. Render Deployment Setup
You can deploy using the included `render.yaml` Blueprint **or** create the service manually:

1. Push the clean repository to GitHub (verify `.env` is NOT tracked via `git status`).
2. Log into **Render Dashboard → New → Web Service** (or **Blueprint** to auto-import `render.yaml`).
3. Connect the GitHub repository and branch.
4. Configure the exact service settings:
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
5. Add Environment Variables in **Render Dashboard → Environment**:
   - `NODE_ENV=production`
   - `GEMINI_API_KEY=<your-key>`
   - `APP_URL=https://<your-service>.onrender.com`
   - `CORS_ALLOWED_ORIGINS=https://<your-service>.onrender.com` (add custom domain comma-separated if applicable)
   - Optional: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_PRESET`
6. Click **Create Web Service** and monitor deploy logs until `DURUSTO server listening on http://localhost:<PORT> (production)`.
7. Add the assigned `*.onrender.com` domain (and custom domain if configured) to **Firebase Console → Authentication → Settings → Authorized domains**.

---

## 8. Production Verification Checklist
Run after Render reports the service is **Live**:
- [ ] `GET https://<domain>/api/health` returns HTTP `200` with `{"ok":true,"environment":"production","integrations":{"geminiConfigured":true,...}}` and contains no secret values.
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
- [ ] Confirm Demo Sandbox controls, simulated OTPs, and local video previews remain explicitly labeled as demo/preview.

---

## 9. Rollback Instructions
1. **Application Rollback (Render)**: Open **Render Dashboard → Service → Events/Deploys**, locate the previous healthy deploy, and click **Rollback to this deploy**.
2. **Firestore Rules Rollback**:
   - Check out the previous known-good commit of `firestore.rules` locally (or open **Firebase Console → Firestore Database → Rules → History**) and republish the prior rule version.
3. **Emergency Disablement**: If an API credential is exposed, rotate `GEMINI_API_KEY` (or Cloudinary credentials) immediately in Google AI Studio / Cloud Console and update the secret in Render Environment settings (triggers automatic restart).
4. **Incident Note**: Firestore rules history and app rollback never delete customer Repair Cards or audit logs.
