/**
 * DURUSTO — Centralized Policy Documents Registry (M3.3.1 Draft)
 *
 * IMPORTANT:
 * - Every document below is a clearly marked DRAFT for product transparency and
 *   engineering review. It is NOT final legal advice and has NOT been signed off
 *   by legal counsel.
 * - Do NOT fabricate legal entity names, registered office addresses, named
 *   Grievance Officers, statutory certifications, or SLAs beyond configured values.
 */
import {
  DATA_PURPOSE_REGISTRY,
  GRIEVANCE_DISCLOSURE,
  PLATFORM_AGE_POLICY,
  PRIVACY_NOTICE_VERSION,
} from './complianceRegistry';
import { SUPPORT_DISCLAIMERS, SUPPORT_EMAIL, SUPPORT_LINKEDIN_URL } from './supportContacts';

export type PolicyDocId =
  | 'terms'
  | 'privacy'
  | 'cookies'
  | 'safety'
  | 'grievance'
  | 'data-rights';

/**
 * Explicit Terms of Service version identifier.
 * Increment ONLY when a material change requires renewed affirmative acknowledgement
 * from existing users (never for minor typo or formatting edits).
 */
export const TERMS_VERSION = '2026-12-v1';

export { PRIVACY_NOTICE_VERSION };

export interface PolicyUpdateNote {
  version: string;
  effectiveLabel: string;
  isMaterialChange: boolean;
  summaryPoints: string[];
}

export const TERMS_UPDATE_NOTES: PolicyUpdateNote[] = [
  {
    version: TERMS_VERSION,
    effectiveLabel: 'Pre-launch edition · December 2026',
    isMaterialChange: true,
    summaryPoints: [
      'Clarifies that Google sign-in creates or accesses your account without silently accepting Terms or optional processing.',
      'Separates mandatory Terms acceptance from optional problem-description assistance (off by default).',
      'Explains Demo sessions are strictly simulated locally and separated from live service records.',
      'Outlines provisional acceptance, mutual agreement, exact-address protection, and in-app complaint tracking.',
    ],
  },
];

export interface PolicySection {
  heading: string;
  body: string[];
}

export interface PolicyDocument {
  id: PolicyDocId;
  shortLabel: string;
  title: string;
  version: string;
  statusLabel: string;
  lastUpdatedLabel: string;
  summary: string;
  requiresLegalReview: string[];
  sections: PolicySection[];
}

export const POLICY_DOCUMENTS: PolicyDocument[] = [
  {
    id: 'terms',
    shortLabel: 'Terms of Service',
    title: 'Terms of Service',
    version: TERMS_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'Rules for using DURUSTO to discover home and commercial services, negotiate transparent agreements, and keep permanent Repair Cards.',
    requiresLegalReview: [
      'Final legal entity name, corporate registration number, and registered office address.',
      'Binding governing law, jurisdiction, arbitration/court venue, and liability limitation wording.',
      'Formal cancellation fee schedule, warranty responsibilities, and independent contractor agreement terms.',
    ],
    sections: [
      {
        heading: '1. Platform Purpose & Eligibility',
        body: [
          PLATFORM_AGE_POLICY.statement,
          'DURUSTO connects customers seeking home, vehicle, technical, or commercial services with independent service professionals who undergo platform review before becoming eligible for requests.',
          'Creating an account does not by itself verify a customer’s identity or approve a service professional for dispatch.',
        ],
      },
      {
        heading: '2. Bookings, Provisional Acceptance & Mutual Agreement',
        body: [
          'When you send a service request to eligible professionals, the first eligible acceptance creates a provisional reservation only.',
          'A booking is confirmed only after both the customer and the service professional confirm the same appointment window and agreement terms (visit charge, inspection terms, and initial estimate).',
          'Exact service address details stay hidden until both sides confirm the same agreement version.',
        ],
      },
      {
        heading: '3. Pricing & Additional Work',
        body: [
          'DURUSTO does not currently process or hold customer payments inside the application. Any amounts recorded in a booking or Repair Card reflect agreed or reported values.',
          'Professionals must request explicit customer approval before carrying out additional work beyond the agreed scope.',
        ],
      },
      {
        heading: '4. Separate Demo Experiences',
        body: [
          'Customer Demo and Service Professional Demo modes use simulated sample data stored locally in your browser for exploration and product testing.',
          'Demo actions never create real bookings, contact real professionals, send messages, process payments, or file real complaints.',
        ],
      },
      {
        heading: '5. Optional Features',
        body: [
          'Automated problem classification is completely optional and is never bundled into accepting these Terms. You can always browse all service categories manually.',
        ],
      },
      {
        heading: '6. Changes to These Terms',
        body: [
          'When we make minor editorial or formatting edits, we do not interrupt your login. When a material change affects your rights or obligations, we ask returning users to review what changed and affirmatively acknowledge the updated version.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    shortLabel: 'Privacy Policy',
    title: 'Privacy Policy',
    version: PRIVACY_NOTICE_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'Plain-language overview of what information DURUSTO collects, why it is collected, which external processors may receive it, and how you control optional uses.',
    requiresLegalReview: [
      'Final legal review and translations for applicable Indian languages under DPDP Act, 2023.',
      'Executed Data Processing Agreements (DPAs) and confirmed hosting regions for all active processors.',
      'Confirmed statutory retention durations (for example, 6 vs 8 years) reviewed by a Chartered Accountant and legal counsel.',
    ],
    sections: [
      {
        heading: '1. Core vs Optional Processing',
        body: [
          'DURUSTO separates essential account/booking processing from optional features such as automated problem classification and product update emails.',
          'Optional consents are OFF by default and can be granted or withdrawn at any time inside Privacy & Rights.',
        ],
      },
      {
        heading: '2. Data Collected by Purpose',
        body: DATA_PURPOSE_REGISTRY.map(
          (p) =>
            `${p.title} (${p.isMandatoryForCoreService ? 'Core service' : 'Optional'}): ${p.plainSummary} Retention: ${p.retentionLabel}.`
        ),
      },
      {
        heading: '3. External Service Providers',
        body: [
          'Depending on enabled features, limited data may be processed by our cloud sign-in and record storage provider, Google Gemini (only for optional problem classification after explicit consent), Mappls / MapmyIndia (location search and route estimates when requested), and hosting infrastructure.',
          'Phone numbers, email addresses, and common ID patterns are minimized before optional problem classification is processed.',
        ],
      },
      {
        heading: '4. Children’s Privacy',
        body: [PLATFORM_AGE_POLICY.childDataRule],
      },
    ],
  },
  {
    id: 'cookies',
    shortLabel: 'Cookies & Storage',
    title: 'Cookies & Browser Storage',
    version: PRIVACY_NOTICE_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'How DURUSTO uses browser storage for sign-in sessions, language/theme preferences, and isolated Demo mode.',
    requiresLegalReview: [
      'Confirm whether third-party analytics, advertising, or error-tracking cookies will ever be introduced prior to launch.',
    ],
    sections: [
      {
        heading: '1. Essential Functional Storage',
        body: [
          'Authentication session storage keeps you signed in safely across refreshes.',
          'UI preferences store your chosen display theme (light/dark) and preferred language code.',
        ],
      },
      {
        heading: '2. Non-Authoritative Consent Display Cache',
        body: [
          'For live accounts, consent decisions are always read from and enforced by the backend database. Local browser storage is never treated as legal proof of consent.',
        ],
      },
      {
        heading: '3. Isolated Demo Storage',
        body: [
          'When you choose Customer Demo or Service Professional Demo, simulated records and Demo consent preferences are saved separately in local browser storage so they never mix with real accounts.',
        ],
      },
      {
        heading: '4. Advertising & Tracking Cookies',
        body: [
          'DURUSTO does not run third-party advertising trackers or cross-site marketing cookies in this version.',
        ],
      },
    ],
  },
  {
    id: 'safety',
    shortLabel: 'Safety Guidelines',
    title: 'Community & Safety Guidelines',
    version: TERMS_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'Shared safety and conduct expectations for customers and service professionals before, during, and after a visit.',
    requiresLegalReview: [
      'Confirm emergency escalation procedures and local regulatory/safety notice obligations per operating state.',
    ],
    sections: [
      {
        heading: '1. Protect Private Information',
        body: [
          'Never share passwords, one-time verification codes, payment PINs, or identity document numbers in chat, email, or social media messages.',
          'Exact home or office addresses are shared only after both sides confirm the agreement terms.',
        ],
      },
      {
        heading: '2. Respectful & Safe Conduct',
        body: [
          'Both customers and service professionals are expected to communicate respectfully, arrive on agreed schedules, and decline work that appears electrically, structurally, or personally unsafe.',
          'When recording before/after evidence is unsafe or impractical, log an exception instead of putting anyone at risk.',
        ],
      },
      {
        heading: '3. Emergency Situations',
        body: [
          'DURUSTO is not an emergency response service. For immediate physical danger, fire, gas leak, or medical emergencies, contact local emergency services right away.',
        ],
      },
    ],
  },
  {
    id: 'grievance',
    shortLabel: 'Complaints & Grievance',
    title: 'Complaints & Grievance Process',
    version: PRIVACY_NOTICE_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'How to submit a trackable complaint, what evidence-based review looks like, and official support contact channels.',
    requiresLegalReview: [
      'Appoint and publish the named Grievance Officer and official grievance desk email prior to public launch.',
      'Complete National Consumer Helpline (NCH) convergence registration where required under applicable e-commerce rules.',
    ],
    sections: [
      {
        heading: '1. Official In-App Tracking',
        body: [
          'The in-app Help & Support complaint tracker is the official, trackable record for booking disputes, misconduct reports, billing disagreements, and safety concerns.',
          'Complaints are reviewed using submitted evidence and participant responses — no professional is automatically penalized without fair review.',
        ],
      },
      {
        heading: '2. Response Targets',
        body: [
          `Target acknowledgement window: within ${GRIEVANCE_DISCLOSURE.acknowledgementSlaHours} hours. Target resolution window: within ${GRIEVANCE_DISCLOSURE.resolutionSlaDays} days.`,
          'Parties who disagree with a resolution or rejection may submit an appeal for secondary review.',
        ],
      },
      {
        heading: '3. Additional Support Channels (Not Replacing In-App Records)',
        body: [
          `Support Email: ${SUPPORT_EMAIL}`,
          `Official LinkedIn: ${SUPPORT_LINKEDIN_URL}`,
          SUPPORT_DISCLAIMERS.additionalChannelOnly,
          SUPPORT_DISCLAIMERS.emailBoundary,
          SUPPORT_DISCLAIMERS.noSlaGuarantee,
        ],
      },
    ],
  },
  {
    id: 'data-rights',
    shortLabel: 'Data Rights',
    title: 'Data Export & Account Deletion',
    version: PRIVACY_NOTICE_VERSION,
    statusLabel: 'Pre-launch edition',
    lastUpdatedLabel: 'December 2026',
    summary:
      'Your rights to review, export, correct, withdraw consent, or request deletion of your account information.',
    requiresLegalReview: [
      'Confirm final automated erasure workflows, cloud backup purge timelines, and statutory dispute/tax retention holds.',
    ],
    sections: [
      {
        heading: '1. Access & Data Export',
        body: [
          'In Privacy & Rights, signed-in users can currently download a summary of their own profile, bookings, Repair Cards, complaints (excluding internal review notes), and consent history directly in the browser.',
          'Automated account archive downloads are planned as a subsequent platform update.',
        ],
      },
      {
        heading: '2. Account & Data Deletion Requests',
        body: [
          'You can check erasure eligibility and submit an account deletion request inside Privacy & Rights.',
          'Active bookings, open complaints or appeals, and historical Repair Cards subject to statutory warranty or financial recordkeeping may prevent immediate hard deletion. In those cases, restricted retention or anonymization applies.',
          'Requests are currently logged for manual review rather than instant automated cloud deletion.',
        ],
      },
      {
        heading: '3. Withdrawing Consent',
        body: [
          'You can withdraw optional permissions (such as automated problem classification or optional updates) at any time from Privacy & Rights. Revocation stops future optional processing immediately.',
        ],
      },
    ],
  },
];

export const POLICY_MAP: Record<PolicyDocId, PolicyDocument> = POLICY_DOCUMENTS.reduce(
  (acc, doc) => {
    acc[doc.id] = doc;
    return acc;
  },
  {} as Record<PolicyDocId, PolicyDocument>
);

export function getPolicyDocument(id: PolicyDocId): PolicyDocument {
  return POLICY_MAP[id] || POLICY_DOCUMENTS[0];
}
