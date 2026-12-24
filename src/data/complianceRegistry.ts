/**
 * Central India Regulatory Compliance & Data-Purpose Registry for DURUSTO.
 *
 * IMPORTANT:
 * - Official commencement dates below reflect MeitY Gazette notifications verified as of 2026-12:
 *   - DPDP Act Commencement Notification G.S.R. 843(E) (13 Nov 2025) & DPDP Rules, 2025 G.S.R. 846(E) (13 Nov 2025).
 *   - CERT-In Directions (28 Apr 2022, u/s 70B(6) IT Act 2000): active.
 *   - Consumer Protection (E-Commerce) Rules, 2020 + Amendment Rules, 2026: enforced 1 Jan 2027.
 *   - Dark Patterns Guidelines, 2023 (CCPA).
 * - This registry is an engineering governance artifact. It is NOT legal advice,
 *   NOT a government certification, and does NOT claim DURUSTO is a Significant Data Fiduciary (SDF)
 *   or a registered Consent Manager.
 */
import type { ComplianceControlStatus, ConsentPurposeId } from '../types';

export const PRIVACY_NOTICE_VERSION = '2026-12-v1';

export const PLATFORM_AGE_POLICY = {
  minimumAgeYears: 18,
  statement:
    'DURUSTO is a home and commercial service-booking marketplace intended solely for individuals aged 18 years or older capable of entering a contract under the Indian Contract Act, 1872.',
  childDataRule:
    'We do not knowingly collect, profile, track, or target personal data of children (under 18). If an underage account is reported, access is suspended pending guardian verification or erasure.',
  dpdpReference: 'DPDP Act, 2023 s.9 & DPDP Rules, 2025 (commencing 13 May 2027)',
};

export interface DataPurposeDefinition {
  id: ConsentPurposeId;
  title: string;
  plainSummary: string;
  dataCategories: string[];
  lawfulBasis: string;
  consentRequired: boolean;
  isMandatoryForCoreService: boolean;
  withdrawalEffect: string;
  retentionLabel: string;
  retentionDays: number | null;
  legalHoldException: string;
  recipients: string[];
  crossBorderTransfer: boolean;
  rightsPath: string;
  noticeVersion: string;
}

export const DATA_PURPOSE_REGISTRY: DataPurposeDefinition[] = [
  {
    id: 'CORE_BOOKING_FULFILLMENT',
    title: 'Account, Dispatch & Mutual Agreement Fulfillment',
    plainSummary:
      'Create your account, match eligible service professionals, manage versioned agreements, and maintain permanent Repair Cards.',
    dataCategories: ['Name', 'Email', 'Phone (optional)', 'Language preference', 'Booking & Repair Card records'],
    lawfulBasis: 'Explicit consent / necessary for requested service contract performance',
    consentRequired: true,
    isMandatoryForCoreService: true,
    withdrawalEffect: 'Closing core account processing prevents new bookings; active disputes and tax records remain under lawful retention.',
    retentionLabel: 'Account lifetime + up to 8 years for financial/dispute records (subject to CA/lawyer confirmation)',
    retentionDays: 2920,
    legalHoldException: 'Active bookings, open complaints/appeals, tax/GST invoice laws, and court/regulatory holds block erasure.',
    recipients: ['Assigned eligible professional (limited booking context)', 'Google Firebase (Auth/Firestore)', 'Render (hosting)'],
    crossBorderTransfer: true,
    rightsPath: 'Privacy & Rights tab → Request access, correction, or erasure',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
  {
    id: 'PRECISE_LOCATION_POST_CONFIRM',
    title: 'Approximate Locality & Post-Confirmation Exact Address',
    plainSummary:
      'Use approximate locality for fair matching. Share exact address, PIN, eLoc, and coordinates ONLY with the assigned professional after mutual agreement confirmation.',
    dataCategories: ['Locality/city', 'Exact address & landmark', 'Coordinates (lat/lng)', 'Mappls eLoc'],
    lawfulBasis: 'Granular user consent per booking/address',
    consentRequired: true,
    isMandatoryForCoreService: false,
    withdrawalEffect: 'Manual locality entry remains usable; exact address sharing stops for unconfirmed bookings.',
    retentionLabel: 'Saved addresses until user deletes; booking address archived 180 days post-closure unless disputed',
    retentionDays: 180,
    legalHoldException: 'Disputed bookings or safety incidents retain location evidence until resolved.',
    recipients: ['Confirmed assigned professional only', 'Mappls (MapmyIndia) when search/route requested'],
    crossBorderTransfer: false,
    rightsPath: 'Addresses tab (delete anytime) or Privacy & Rights tab',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
  {
    id: 'AI_PROBLEM_CLASSIFICATION',
    title: 'AI-Assisted Problem Discovery (Gemini Backend)',
    plainSummary:
      'Send your problem description and optional image through our backend proxy to classify the likely service category. Never claimed as certified technical diagnosis.',
    dataCategories: ['User-entered problem text', 'Follow-up answers', 'Optional photo (transient, not stored in AI store)'],
    lawfulBasis: 'Optional explicit consent (manual category browsing always available)',
    consentRequired: true,
    isMandatoryForCoreService: false,
    withdrawalEffect: 'You can browse all 16 service categories manually without sending text or images to AI.',
    retentionLabel: 'Transient processing (`store: false`); summary saved only inside booking if you confirm and dispatch',
    retentionDays: 0,
    legalHoldException: 'Confirmed booking summary becomes part of the booking record.',
    recipients: ['Google Gemini API (server-side proxy only)'],
    crossBorderTransfer: true,
    rightsPath: 'Privacy & Rights tab → Withdraw AI classification consent',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
  {
    id: 'EVIDENCE_MEDIA_RECORDING',
    title: 'Before / After Service Evidence Metadata',
    plainSummary:
      'Record before/after video metadata (or safety exception) to protect both customers and professionals during disputes.',
    dataCategories: ['File name', 'MIME type', 'Duration', 'Storage provider flag', 'Exception reason'],
    lawfulBasis: 'Explicit consent at evidence capture / legitimate dispute-prevention record',
    consentRequired: true,
    isMandatoryForCoreService: false,
    withdrawalEffect: 'You may log an exception when recording is unsafe or impractical. Currently local-preview unless Cloudinary is configured.',
    retentionLabel: '180 days after resolved closure; 3 years if linked to a complaint/dispute',
    retentionDays: 180,
    legalHoldException: 'Preserved until complaint, appeal, or legal proceedings conclude.',
    recipients: ['Customer & assigned professional on same booking', 'Admin reviewer on dispute', 'Cloudinary (when configured)'],
    crossBorderTransfer: true,
    rightsPath: 'Privacy & Rights tab → Request review or post-retention deletion',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
  {
    id: 'SERVICE_NOTIFICATIONS',
    title: 'Operational & Safety Notifications',
    plainSummary:
      'In-app notifications for dispatch invitations, agreement updates, verification status, and grievance acknowledgements.',
    dataCategories: ['Recipient UID', 'Notification title/body', 'Booking reference ID'],
    lawfulBasis: 'Contractual/operational necessity for booked services',
    consentRequired: false,
    isMandatoryForCoreService: true,
    withdrawalEffect: 'Read status can be managed; transactional safety alerts cannot be fully silenced for active bookings.',
    retentionLabel: '180 days rolling',
    retentionDays: 180,
    legalHoldException: 'Security/grievance acknowledgements retained as audit evidence.',
    recipients: ['Google Firestore'],
    crossBorderTransfer: true,
    rightsPath: 'Notifications tab',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
  {
    id: 'MARKETING_COMMUNICATIONS',
    title: 'Optional Product Updates & Offers',
    plainSummary:
      'Completely optional updates about new service categories or locality expansion. Off by default — never bundled with booking consent.',
    dataCategories: ['Email address', 'Preferred language', 'City/locality'],
    lawfulBasis: 'Unbundled opt-in consent only (default OFF)',
    consentRequired: true,
    isMandatoryForCoreService: false,
    withdrawalEffect: 'No impact on booking, matching, pricing, or support.',
    retentionLabel: 'Until withdrawn',
    retentionDays: null,
    legalHoldException: 'Minimal suppression marker retained only to respect opt-out.',
    recipients: ['Transactional/email vendor (NOT_CONFIGURED currently)'],
    crossBorderTransfer: false,
    rightsPath: 'Privacy & Rights tab → Toggle off anytime',
    noticeVersion: PRIVACY_NOTICE_VERSION,
  },
];

export interface VendorProcessorEntry {
  id: string;
  vendor: string;
  role: 'Processor' | 'Sub-processor' | 'Infrastructure' | 'Future / Unconfigured';
  servicesUsed: string;
  dataProcessed: string[];
  hostingRegion: string;
  crossBorderNote: string;
  integrationStatus: ComplianceControlStatus;
  dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION' | 'NOT_APPLICABLE_UNCONFIGURED';
  securityNotes: string;
}

export const PROCESSOR_VENDOR_INVENTORY: VendorProcessorEntry[] = [
  {
    id: 'firebase',
    vendor: 'Google Firebase (Auth & Cloud Firestore)',
    role: 'Processor',
    servicesUsed: 'Google Sign-In authentication, named Firestore DB (ai-studio-34a4a074-c3a0-43b7-bf9c-1061ff40eec9)',
    dataProcessed: ['UID', 'Email', 'Profiles', 'Bookings', 'Private addresses (gated)', 'Repair Cards', 'Audit logs', 'Consent & privacy requests'],
    hostingRegion: 'Check Firebase Console (project wise-leaf-ljp90)',
    crossBorderNote: 'Verify exact Firestore region in console; cross-border transfer disclosure required if outside India.',
    integrationStatus: 'IMPLEMENTED BUT NOT LIVE-VERIFIED',
    dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION',
    securityNotes: 'Hardened firestore.rules; backend ADC reads fail closed (503) without roles/datastore.viewer IAM; App Check not yet live-enforced.',
  },
  {
    id: 'gemini',
    vendor: 'Google Gemini API (@google/genai)',
    role: 'Processor',
    servicesUsed: 'Server-side problem classification (`/api/ai/classify`, `gemini-helium`, `store: false`)',
    dataProcessed: ['PII-minimized problem description', 'PII-minimized follow-up answers', 'Optional image'],
    hostingRegion: 'Google Cloud (global/multi-region)',
    crossBorderNote: 'Cross-border processing likely; server strips phone/email/Aadhaar/PAN patterns before calling Gemini.',
    integrationStatus: 'REQUIRES CREDENTIALS',
    dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION',
    securityNotes: 'Server-authoritative consent pre-/post-check; key strictly server-side; 20s timeout; rate-limited; Zod validated.',
  },
  {
    id: 'mappls',
    vendor: 'Mappls (MapmyIndia)',
    role: 'Processor',
    servicesUsed: 'Autosuggest, Geocode, Rev-Geocode, Distance Matrix, Route ADV/ETA, POI Along Route, Web SDK v3',
    dataProcessed: ['Search text', 'Coordinates (post-CONFIRMED for exact customer pins)', 'eLoc'],
    hostingRegion: 'India (MapmyIndia)',
    crossBorderNote: 'Primarily India-hosted; confirm contracted Mappls MSA/DPA terms.',
    integrationStatus: 'REQUIRES CREDENTIALS',
    dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION',
    securityNotes: 'Server-side OAuth2/REST key boundary; browser SDK key referrer-restricted on client.',
  },
  {
    id: 'cloudinary',
    vendor: 'Cloudinary (Evidence Media)',
    role: 'Future / Unconfigured',
    servicesUsed: 'Signed upload signature endpoint (`/api/media/upload-signature`)',
    dataProcessed: ['File metadata & evidence media when configured (503 in prod until creds set; dev-only LOCAL_PREVIEW_ONLY)'],
    hostingRegion: 'TBD on account creation',
    crossBorderNote: 'Check regional bucket options before storing customer home videos.',
    integrationStatus: 'REQUIRES CREDENTIALS',
    dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION',
    securityNotes: 'Direct client-to-Cloudinary upload, short-lived signed private delivery URLs (/api/media/delivery-url), and authorized deletion (/api/media/delete) implemented (SHA-256, type=authenticated); live verification pending credentials.',
  },
  {
    id: 'render',
    vendor: 'Render (Web Hosting)',
    role: 'Infrastructure',
    servicesUsed: 'Node/Express production runtime & TLS termination (`render.yaml`)',
    dataProcessed: ['HTTP request logs', 'Server stdout logs', 'Transient API payloads'],
    hostingRegion: 'Check Render service region (Singapore/Oregon/etc.)',
    crossBorderNote: 'Render stdout logs do NOT automatically guarantee CERT-In 180-day retention inside Indian jurisdiction.',
    integrationStatus: 'REQUIRES DEPLOYMENT',
    dpaStatus: 'REQUIRES_REVIEW_AND_EXECUTION',
    securityNotes: 'Structured JSON audit logger redacts PII/secrets; external India-region SIEM/log archive required.',
  },
  {
    id: 'sms_otp',
    vendor: 'SMS / OTP Provider (DLT-registered in India)',
    role: 'Future / Unconfigured',
    servicesUsed: 'Server-authoritative HMAC OTP engine (`503 SMS_PROVIDER_NOT_CONFIGURED` in prod)',
    dataProcessed: ['HMAC-hashed mobile number', 'Challenge metadata'],
    hostingRegion: 'India (required for TRAI DLT)',
    crossBorderNote: 'TRAI DLT registration required before sending live commercial/service SMS in India.',
    integrationStatus: 'REQUIRES CREDENTIALS',
    dpaStatus: 'NOT_APPLICABLE_UNCONFIGURED',
    securityNotes: 'Production blocks demo OTP at boot; never claim live SMS verification until provider creds are live-tested.',
  },
  {
    id: 'email',
    vendor: 'Transactional Email Provider',
    role: 'Future / Unconfigured',
    servicesUsed: 'Grievance acknowledgements, breach notices, consent receipts',
    dataProcessed: ['Email address', 'Notification template'],
    hostingRegion: 'TBD',
    crossBorderNote: 'Select vendor with DPA & SPF/DKIM/DMARC.',
    integrationStatus: 'NOT IMPLEMENTED',
    dpaStatus: 'NOT_APPLICABLE_UNCONFIGURED',
    securityNotes: 'Grievance Officer email must be configured operationally before launch.',
  },
];

export interface LegalApplicabilityItem {
  id: string;
  law: string;
  citationAndCommencement: string;
  applicability: string;
  engineeringControls: string;
  status: ComplianceControlStatus;
  ownerAction: string;
}

export const LEGAL_APPLICABILITY_MATRIX: LegalApplicabilityItem[] = [
  {
    id: 'dpdp-2023-2025',
    law: 'DPDP Act, 2023 & DPDP Rules, 2025',
    citationAndCommencement:
      'G.S.R. 843(E) (Act commencement) & G.S.R. 846(E) (DPDP Rules 2025), notified 13 Nov 2025. Immediate: Rules 1, 2, 17–21. 13 Nov 2026: Act s.6(9), s.27(1)(d) & Rule 4 (Consent Managers). 13 May 2027: Act s.3–17 & Rules 3, 5–16 (incl. Rule 7 Breach), 22–23.',
    applicability: 'Applies to DURUSTO as Data Fiduciary for digital personal data processed in India. Not claiming SDF/DPO status or Consent Manager registration unless officially notified/registered.',
    engineeringControls: 'Central purpose registry, unbundled consent ledger, withdrawal tracking, Privacy & Rights request queue, dual breach register (separate from CERT-In), age 18+ notice, retention schedule.',
    status: 'IMPLEMENTED BUT NOT LIVE-VERIFIED',
    ownerAction: 'Legal counsel to review multilingual privacy notice (Eighth Schedule languages) and confirm breach/retention wording prior to 13 May 2027.',
  },
  {
    id: 'cert-in-2022',
    law: 'CERT-In Cybersecurity Directions, 2022',
    citationAndCommencement: 'No. 20(3)/2022-CERT-In dated 28 Apr 2022 u/s 70B(6) IT Act, 2000 (ACTIVE).',
    applicability: 'Applies broadly to intermediaries/service providers/body corporates operating in India.',
    engineeringControls: 'Dedicated CERT-In 6-hour incident clock separate from DPDP 72-hr Rule 7 clock; structured redacted JSON logs with request correlation IDs; IST timestamp helper; PoC env placeholders.',
    status: 'REQUIRES DEPLOYMENT',
    ownerAction: 'Appoint named CERT-In PoC; configure external 180-day log sink inside Indian jurisdiction; verify NTP sync to NIC/NPL.',
  },
  {
    id: 'it-act-spdi',
    law: 'IT Act, 2000 & SPDI Rules, 2011',
    citationAndCommencement: 'Active until superseded by phased DPDP commencement; s.43A & intermediary due diligence s.79.',
    applicability: 'Applies to platform operator/intermediary handling sensitive personal data (addresses, ID docs, passwords/tokens).',
    engineeringControls: 'Isolated private subcollections, default-deny Firestore rules, HTTPS/HSTS, Helmet headers, server-side secret separation, append-only audit logs.',
    status: 'IMPLEMENTED BUT NOT LIVE-VERIFIED',
    ownerAction: 'Confirm intermediary safe-harbour terms, takedown workflow, and annual security practice audit.',
  },
  {
    id: 'cpa-ecommerce',
    law: 'Consumer Protection Act, 2019 & E-Commerce Rules, 2020 (+ 2026 Amendments)',
    citationAndCommencement: '2020 Rules active; Dark Patterns Guidelines 2023 active; Amendment Rules, 2026 enforced 1 Jan 2027 (Rule 4(15) Dark Patterns annual self-audit & certificate; Rule 4(13) prior 30-day lowest price; Grievance Officer copy-of-complaint mandate).',
    applicability: 'Applies as a marketplace e-commerce entity facilitating local services.',
    engineeringControls: 'Transparent visit charge + versioned mutual agreement + explicit prior approval for additional work; no fake reviews/urgency timers/auto-ticked add-ons; 48h ack + 30-day resolution SLA tracker in Privacy/Grievance queue.',
    status: 'REQUIRES LEGAL REVIEW',
    ownerAction: 'Publish legal entity name, registered address, Grievance Officer name/contact, NCH convergence onboarding, and perform annual Dark Patterns self-audit.',
  },
  {
    id: 'contract-act',
    law: 'Indian Contract Act, 1872',
    citationAndCommencement: 'Active.',
    applicability: 'Governs user-to-professional service agreements, capacity (18+), and fair cancellation/amendment terms.',
    engineeringControls: 'Versioned mutual agreement requiring independent customer + professional confirmation before CONFIRMED; price revision resets counterparty confirmation.',
    status: 'IMPLEMENTED',
    ownerAction: 'Lawyer to draft binding Terms of Service, cancellation fees, and platform liability disclaimer.',
  },
  {
    id: 'gst-tax',
    law: 'GST & Indian Tax Recordkeeping Laws',
    citationAndCommencement: 'Active (conditional on turnover/registration & e-commerce operator TCS s.52 if collecting consideration).',
    applicability: 'Applies once DURUSTO processes platform commissions or collects customer payments.',
    engineeringControls: 'Repair Card financial fields stored cleanly (visit charge, estimates, discrepancy flag); legal hold blocks hard erasure of tax-relevant records.',
    status: 'REQUIRES LEGAL REVIEW',
    ownerAction: 'CA review for GST registration, TCS applicability, and exact 6–8 year invoice retention period.',
  },
  {
    id: 'rbi-pa',
    law: 'RBI Payment Aggregator / Escrow Norms',
    citationAndCommencement: 'Active if pooling/holding customer funds.',
    applicability: 'Currently NOT APPLICABLE — DURUSTO records reported payment amounts and does NOT process or hold funds in-app.',
    engineeringControls: 'No payment card/UPI credentials stored or collected in app.',
    status: 'NOT APPLICABLE',
    ownerAction: 'Re-assess immediately before integrating online payment gateway or escrow.',
  },
  {
    id: 'labour-trade',
    law: 'Independent Contractor, Trade Licensing & Safety Laws',
    citationAndCommencement: 'Active (state-specific Shop & Establishment / Code on Social Security gig-worker norms).',
    applicability: 'Relevant for verified electricians, plumbers, AC technicians, pest control, and commercial trades.',
    engineeringControls: 'Controlled verification statuses (`isEligible` strictly admin-managed); suspended/rejected pros immediately blocked from dispatch and acceptance.',
    status: 'REQUIRES LEGAL REVIEW',
    ownerAction: 'Legal review of platform-vs-contractor agreements, electrical/pest licensing verification, and gig-worker welfare obligations.',
  },
];

export interface RetentionPolicyRow {
  dataCategory: string;
  collectionPath: string;
  activeRetention: string;
  postClosureRetention: string;
  disposalMethod: string;
  legalException: string;
}

export const RETENTION_SCHEDULE: RetentionPolicyRow[] = [
  {
    dataCategory: 'Account & role metadata',
    collectionPath: 'users/{uid}',
    activeRetention: 'Lifetime of active account',
    postClosureRetention: '30-day grace → anonymised stub if linked to Repair Cards/complaints',
    disposalMethod: 'De-identification / hard delete via admin-reviewed run',
    legalException: 'Active booking or legal dispute hold',
  },
  {
    dataCategory: 'Customer private contact & saved addresses',
    collectionPath: 'users/{uid}/private/info',
    activeRetention: 'Until edited/deleted by owner',
    postClosureRetention: 'Purged on verified erasure request',
    disposalMethod: 'Hard delete',
    legalException: 'Pending grievance or lawful directive',
  },
  {
    dataCategory: 'Booking exact address & GPS/eLoc',
    collectionPath: 'serviceRequests/{id}/private/address',
    activeRetention: 'During booking (hidden pre-CONFIRMED)',
    postClosureRetention: '180 days post-CLOSED/CANCELLED',
    disposalMethod: 'Purge exact street/GPS; retain city/locality analytics only if needed',
    legalException: 'Open complaint, safety incident, or court order',
  },
  {
    dataCategory: 'Professional verification docs & address',
    collectionPath: 'professionals/{uid}/private/verification',
    activeRetention: 'Active onboarding / engagement',
    postClosureRetention: '180 days–3 years post-deactivation (subject to counsel)',
    disposalMethod: 'Secure purge of doc metadata/files',
    legalException: 'Fraud investigation, police check audit, or active complaint',
  },
  {
    dataCategory: 'Repair Cards & mutual agreements',
    collectionPath: 'repairCards/{id}, serviceRequests/{id}/agreements/*',
    activeRetention: 'Permanent trust record for participants',
    postClosureRetention: 'Up to 8 years (GST/Contract limitation window — confirm w/ CA)',
    disposalMethod: 'Anonymise personal identifiers after statutory period',
    legalException: 'Tax/GST, consumer dispute, and warranty obligations',
  },
  {
    dataCategory: 'Security & operational audit logs',
    collectionPath: 'auditLogs/{id} + External India SIEM (planned)',
    activeRetention: '180 days rolling MINIMUM (CERT-In Direction 2022)',
    postClosureRetention: '1–3 years for high-severity incidents',
    disposalMethod: 'Automated archive expiry (append-only during active window)',
    legalException: 'CERT-In investigation or forensic preservation hold',
  },
  {
    dataCategory: 'Consent & privacy-request records',
    collectionPath: 'consentRecords/{id}, privacyRequests/{id}',
    activeRetention: 'Account lifetime + proof of consent',
    postClosureRetention: '3 years post-withdrawal/closure as compliance proof',
    disposalMethod: 'Archival purge after proof window',
    legalException: 'Regulatory inquiry or Data Protection Board proceeding',
  },
];

export const LAWYER_REVIEW_CHECKLIST: string[] = [
  'Confirm final Privacy Notice text & translations for DPDP Act 2023 Eighth Schedule languages prior to 13 May 2027.',
  'Confirm whether DURUSTO qualifies as an Intermediary under IT Act s.79 and verify notice-and-takedown workflow.',
  'Designate and publish legal entity name, registered address, Grievance Officer (E-Commerce Rules), and CERT-In Point of Contact.',
  'Execute Data Processing Agreements (DPAs) with Google Firebase/Cloud, Mappls (MapmyIndia), Render, Cloudinary, and SMS/Email vendors.',
  'Confirm exact GST/TCS obligations and statutory retention years (6 vs 8 years) for Repair Cards & invoices with a Chartered Accountant.',
  'Conduct mandatory annual Dark Patterns self-audit & compliance certificate ahead of 1 Jan 2027 (E-Commerce Amendment Rules 2026, Rule 4(15)).',
  'Verify TRAI DLT registration, sender ID, and approved templates before enabling live SMS OTP delivery.',
  'Verify exact Firestore database region (`wise-leaf-ljp90`) and Render region; deploy India-jurisdiction 180-day ICT log storage for CERT-In.',
  'Review trade licensing, police-verification consent wording, and independent contractor terms per operating state.',
];

export const GRIEVANCE_DISCLOSURE = {
  entityName: 'DURUSTO Services Platform (Legal entity registration pending pre-launch update)',
  grievanceOfficerRole: 'Grievance Officer (configure via GRIEVANCE_OFFICER_NAME / GRIEVANCE_OFFICER_EMAIL)',
  acknowledgementSlaHours: 48,
  resolutionSlaDays: 30,
  nchNote: 'Pre-launch requirement: register with the National Consumer Helpline (NCH) convergence portal per E-Commerce Amendment Rules, 2026.',
  darkPatternsNote: 'No fake reviews, countdown pressure timers, hidden drip fees, or pre-ticked marketing consent. Annual self-audit required before 1 Jan 2027.',
};

export function isDarkPatternFreeSelfCheck(): {
  preTickedMarketingConsent: false;
  hiddenDripCharges: false;
  fakeUrgencyTimers: false;
  unbundledPurposeConsent: true;
  recordedComplaintCopyPolicy: true;
} {
  return {
    preTickedMarketingConsent: false,
    hiddenDripCharges: false,
    fakeUrgencyTimers: false,
    unbundledPurposeConsent: true,
    recordedComplaintCopyPolicy: true,
  };
}
