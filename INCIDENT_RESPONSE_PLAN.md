# DURUSTO — Incident Response Plan (CERT-In 2022 & DPDP Rule 7 Dual-Track)

> **Important:** Automated regulatory notifications are **deliberately disabled**. Every external filing to CERT-In, the Data Protection Board of India, or affected individuals requires an **authorized human decision**.

## 1. Strictly Separate Statutory Clocks
| Framework | Trigger | Statutory Deadline | Status |
|---|---|---|---|
| **CERT-In Directions, 2022 (u/s 70B(6) IT Act)** | Any of the 20 Annexure-I cyber incident categories (e.g., targeted scanning, compromise, unauthorized access, data breach, DoS, malicious code, identity theft) | **Within 6 hours of noticing** (even if forensic investigation is ongoing) | **ACTIVE NOW** |
| **DPDP Act s.8(6) & DPDP Rules, 2025 Rule 7** | Personal data breach (unauthorized processing, disclosure, alteration, loss, or compromised confidentiality/integrity/availability) | **Initial intimation without delay + detailed report within 72 hours** to Data Protection Board & affected Data Principals | **Commences 13 May 2027** (prepare workflow now) |

Use `POST /api/compliance/dual-deadline` (admin-only) or Admin **Compliance → Incident Register** to compute both deadlines separately in UTC and IST (`+05:30`).

## 2. Severity Classification
- **CRITICAL (P1):** Confirmed exfiltration of PII/exact addresses/ID verification docs, compromised admin credential, active unauthorized production rule/API bypass. Escalate immediately (target internal triage < 15 min).
- **HIGH (P2):** Suspected unauthorized access, repeated App Check/auth bypass attempts, CERT-In Annexure-I service disruption, compromised third-party API key.
- **MEDIUM (P3):** Elevated OTP/AI abuse blocked by rate limits, transient log-sink delivery failure, minor misconfiguration caught pre-exploit.
- **LOW (P4):** Benign scanner traffic, isolated invalid request spikes, false-positive alert.

## 3. Step-by-Step Response Workflow
1. **Detect & Record Timestamps:** Record `detectedAt` (first alert) and `awarenessAt` (when human/team noticed) in UTC + IST inside admin-only `incidentRegisters`.
2. **Preserve Forensic Evidence (Before Cleanup):** Snapshot affected logs, request correlation IDs (`X-Request-Id`), Firestore audit entries, and exact code/rule versions. Do **not** paste raw PII, OTPs, or secrets into the incident register.
3. **Contain:** Rotate impacted keys in Render/AI Studio/Mappls/Cloudinary consoles; disable compromised accounts in Firebase Auth; flip `FIREBASE_APP_CHECK_ENFORCED` or rate-limit flags if safe; preserve affected database state without destructive wipes.
4. **Assess Dual Applicability:**
   - Does it match a CERT-In Annexure-I category? → Start **6-hour CERT-In filing checklist**.
   - Does it involve personal data? → Start **DPDP Rule 7 preparation** (mandatory post-13 May 2027).
5. **Human Approval & External Notification:** Designated **CERT-In Point of Contact** (`CERTIN_POC_EMAIL` — *currently UNCONFIGURED*) approves and submits via official CERT-In channels.
6. **Post-Incident Review:** Document root cause, affected systems/data categories, remediation PR, regression test added, and timeline accuracy.

## 4. Logging, Clock Sync & 180-Day Retention Status
- Structured JSON logs include both `tsUtc` and `tsIst` (`+05:30`), `requestId`, `code`, and redacted metadata (`server/security.ts`).
- **Redaction covers:** API keys, secrets, Bearer tokens, passwords, cookies, OTPs & in-app verification codes (`entered`/`enteredCode`/`expected`/`expectedOtp`/`verificationCode`/`startCode`/`completionCode`/`encryptedCode`/`codeHmac`), `phoneHash`, `challengeId`, `problemText`, `signature`, `imageBase64`, Aadhaar/PAN patterns, emails, Indian mobile numbers, addresses, and lat/lng.
- **Delivery & alerting:** `deliverLogBatchToSink` performs 1 transient retry (5xx/timeout) and emits a non-recursive `CERTIN_LOG_SINK_DELIVERY_FAILED` stderr alert on failure.
- **Current live status:** **`CERTIN_LOG_SINK_URL` is NOT CONFIGURED.** Render console/stdout logs do **not** satisfy CERT-In's 180-day Indian-jurisdiction retention requirement or guarantee NIC/NPL-traceable NTP clock sync.
- **Test tool:** Verified admins can probe live sink delivery via `POST /api/security/log-sink-test` or Admin **Compliance → Security Posture → Test CERT-In log sink delivery**.
- **Schema, trust audit & backup guardrails:** Admin-only `incidentRegisters` rules bound `category`, `detectedAt`, and all deadline/status timestamp fields (`firestore.rules`, `STATICALLY-VERIFIED` via ESLint; JDK 21 workflow `.github/workflows/firestore-rules-ci.yml` ready, run pending on GitHub). All 17 trust/complaint audit event types (`START_CODE_*`, `COMPLETION_CODE_*`, `CODE_*`, `COMPLAINT_*`) emit zero plaintext codes (`npm run test:trust`). `scripts/backup-firestore.sh` emits structured JSON `BACKUP_SCRIPT_FAILED` on `EXIT` trap (`--alert-webhook-url` validates HTTPS-only; outbound webhook HTTP delivery is not yet wired).
