/**
 * DURUSTO — Help Centre FAQ & Knowledge Registry (M3.3.2)
 *
 * Truthfulness rules:
 * - Zero fabricated phone numbers, street addresses, named officers, warranties,
 *   statutory certifications, or guaranteed response SLAs.
 * - Reuses verified channels from `supportContacts.ts` and draft policies from
 *   `policyContent.ts`.
 * - Clearly separates official trackable in-app complaints from general
 *   Product Feedback.
 */
import type { PolicyDocId } from './policyContent';

export type HelpCategoryId =
  | 'getting-started'
  | 'bookings'
  | 'pricing'
  | 'safety'
  | 'privacy-ai'
  | 'demo-mode'
  | 'complaints';

export interface HelpCategoryMeta {
  id: HelpCategoryId;
  label: string;
}

export interface HelpFaqItem {
  id: string;
  category: HelpCategoryId;
  question: string;
  answer: string[];
  keywords: string[];
  relatedPolicy?: PolicyDocId;
  action?: 'OPEN_PRIVACY_PREFS' | 'OPEN_FEEDBACK' | 'OPEN_SUPPORT';
}

export const HELP_CATEGORIES: HelpCategoryMeta[] = [
  { id: 'getting-started', label: 'Getting Started' },
  { id: 'bookings', label: 'Bookings & Agreements' },
  { id: 'pricing', label: 'Pricing & Payments' },
  { id: 'safety', label: 'Verification & Safety' },
  { id: 'privacy-ai', label: 'Privacy & AI Controls' },
  { id: 'demo-mode', label: 'Demo Mode' },
  { id: 'complaints', label: 'Complaints & Appeals' },
];

export const HELP_FAQ_ITEMS: HelpFaqItem[] = [
  {
    id: 'gs-account',
    category: 'getting-started',
    question: 'Does signing in with Google verify my identity or accept Terms automatically?',
    answer: [
      'No. Signing in with Google only authenticates your account email. Customer identity checks and service professional eligibility reviews happen separately.',
      'Signing in never silently accepts Terms of Service or enables optional automated problem assistance. You always review and confirm those explicitly.',
    ],
    keywords: ['google', 'sign in', 'login', 'terms', 'account', 'verify'],
    relatedPolicy: 'terms',
  },
  {
    id: 'gs-categories',
    category: 'getting-started',
    question: 'Can I browse and pick a service category without using automated assistance?',
    answer: [
      'Yes. Manual category browsing is always available on both the Discover and Categories screens. Automated problem assistance is completely optional and turned off by default.',
    ],
    keywords: ['manual', 'browse', 'category', 'ai', 'without'],
  },
  {
    id: 'gs-roles',
    category: 'getting-started',
    question: 'How do customer and service professional accounts differ?',
    answer: [
      'Customers describe issues, compare eligible professionals, confirm mutual agreements, and keep permanent Repair Cards.',
      'Service professionals complete onboarding and submit verification records before becoming eligible to receive incoming requests.',
    ],
    keywords: ['customer', 'professional', 'provider', 'role', 'onboarding'],
  },
  {
    id: 'bk-provisional',
    category: 'bookings',
    question: 'Does accepting a request immediately confirm a booking?',
    answer: [
      'No. Initial acceptance is provisional. Both the customer and the professional must mutually agree on visit charge, scope terms, and a one-hour appointment slot before the server locks the booking.',
    ],
    keywords: ['accept', 'provisional', 'confirm', 'slot', 'appointment', 'booking'],
    relatedPolicy: 'terms',
  },
  {
    id: 'bk-address',
    category: 'bookings',
    question: 'When is my exact street address shared with a service professional?',
    answer: [
      'Your exact address stays protected while browsing, sending requests, and negotiating terms. Only approximate locality is shown until both parties confirm the mutual agreement and appointment slot.',
    ],
    keywords: ['address', 'exact', 'privacy', 'location', 'landmark', 'hidden'],
    relatedPolicy: 'privacy',
  },
  {
    id: 'bk-repair-card',
    category: 'bookings',
    question: 'What is a Repair Card?',
    answer: [
      'A Repair Card is a permanent job record linking the agreed terms, verification snapshot, start and completion confirmation codes, evidence metadata, final reported amount, and customer resolution outcome.',
    ],
    keywords: ['repair card', 'history', 'record', 'receipt', 'evidence', 'otp'],
  },
  {
    id: 'pr-charges',
    category: 'pricing',
    question: 'How are visit charges and additional work handled?',
    answer: [
      'Visit charges and initial estimates are proposed inside versioned mutual agreements. Modifying terms creates a new version and clears earlier confirmations so both sides must re-confirm.',
      'Any additional work discovered on site must be submitted for customer approval before proceeding.',
    ],
    keywords: ['price', 'visit charge', 'estimate', 'additional work', 'extra', 'agreement'],
    relatedPolicy: 'terms',
  },
  {
    id: 'pr-discrepancy',
    category: 'pricing',
    question: 'What if the amount I paid differs from the final reported price?',
    answer: [
      'When confirming resolution, enter the actual amount you paid. If it differs from the final reported price, DURUSTO flags the price discrepancy on the Repair Card so you can raise a trackable complaint if needed.',
    ],
    keywords: ['paid', 'discrepancy', 'overcharge', 'bill', 'complaint'],
    action: 'OPEN_SUPPORT',
  },
  {
    id: 'sf-verification',
    category: 'safety',
    question: 'What do professional verification badges mean?',
    answer: [
      'Verification badges reflect only the checks actually reviewed and recorded for that professional. New applicants start as Registration Incomplete or Verification Pending and are held ineligible for dispatch until reviewed.',
    ],
    keywords: ['verified', 'badge', 'background', 'police', 'eligible', 'safety'],
    relatedPolicy: 'safety',
  },
  {
    id: 'sf-emergency',
    category: 'safety',
    question: 'What should I do in an immediate safety emergency?',
    answer: [
      'DURUSTO is not an emergency response service. If you face immediate physical danger, fire, gas leak, or urgent medical risk, contact local emergency authorities immediately before filing an in-app report.',
    ],
    keywords: ['emergency', 'danger', 'urgent', 'police', 'fire', 'gas'],
    relatedPolicy: 'safety',
  },
  {
    id: 'pa-ai-consent',
    category: 'privacy-ai',
    question: 'How does optional automated problem assistance work and how do I turn it off?',
    answer: [
      'When you explicitly opt in, your problem description, follow-up answers, and optional photo are sent through our server to Google Gemini solely to suggest a service category.',
      'You can withdraw permission anytime inside Privacy Preferences or Privacy & Rights. Withdrawal takes effect for future requests immediately and never blocks manual category browsing.',
    ],
    keywords: ['ai', 'gemini', 'consent', 'withdraw', 'opt out', 'photo', 'privacy'],
    relatedPolicy: 'privacy',
    action: 'OPEN_PRIVACY_PREFS',
  },
  {
    id: 'pa-cookies',
    category: 'privacy-ai',
    question: 'Do my pre-login privacy choices carry over automatically when I sign in?',
    answer: [
      'No. Choices saved in the banner before signing in apply to this browser only. They never silently accept Terms of Service or grant live cloud consent on your account.',
    ],
    keywords: ['banner', 'cookies', 'storage', 'pre-login', 'browser', 'consent'],
    relatedPolicy: 'cookies',
    action: 'OPEN_PRIVACY_PREFS',
  },
  {
    id: 'pa-data-rights',
    category: 'privacy-ai',
    question: 'How can I request access, correction, or deletion of my data?',
    answer: [
      'Signed-in users can submit formal data rights requests from Privacy & Rights inside their portal. Review our Data Rights policy for scope and retention exceptions.',
    ],
    keywords: ['delete', 'export', 'access', 'correction', 'dpdp', 'data rights'],
    relatedPolicy: 'data-rights',
  },
  {
    id: 'dm-isolation',
    category: 'demo-mode',
    question: 'Are Demo Experience bookings, consents, and feedback real?',
    answer: [
      'No. Demo profiles, bookings, consent history, and feedback stay strictly inside your browser storage and are completely isolated from live account records.',
      'You can clear local demo data anytime from the reset option inside your portal.',
    ],
    keywords: ['demo', 'sample', 'local', 'reset', 'isolated'],
  },
  {
    id: 'cm-vs-feedback',
    category: 'complaints',
    question: 'What is the difference between an Official Complaint and Product Feedback?',
    answer: [
      'Official Complaints (available in Support / Support & Appeals inside your dashboard) create a trackable record linked to bookings, Repair Cards, or account appeals.',
      'Product Feedback is only for general suggestions, interface bugs, or accessibility ideas — it does not open a booking dispute, appeal, or emergency report.',
    ],
    keywords: ['complaint', 'dispute', 'appeal', 'feedback', 'bug', 'difference'],
    action: 'OPEN_FEEDBACK',
  },
  {
    id: 'cm-email',
    category: 'complaints',
    question: 'Does emailing DURUSTO replace an in-app complaint?',
    answer: [
      'No. Email and LinkedIn are additional contact channels only. Always use the in-app complaint form inside your portal for a trackable dispute or appeal record, and avoid sending IDs, passwords, or verification codes by email.',
    ],
    keywords: ['email', 'linkedin', 'contact', 'support', 'complaint', 'track'],
    relatedPolicy: 'grievance',
    action: 'OPEN_SUPPORT',
  },
];
