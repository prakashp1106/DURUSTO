export type GlossaryDomain =
  | 'brand'
  | 'roles'
  | 'services'
  | 'booking'
  | 'pricing'
  | 'trust_verification'
  | 'complaints_support'
  | 'privacy_consent'
  | 'location_accessibility';

export interface GlossaryEntry {
  id: string;
  domain: GlossaryDomain;
  en: string;
  hi: string;
  usageNote: string;
  avoid?: string;
}

/**
 * Canonical DURUSTO Terminology Glossary across all product domains.
 * Keeps wording respectful, plain-language, consistent, and free of technical jargon.
 */
export const DURUSTO_GLOSSARY: GlossaryEntry[] = [
  {
    id: 'brand_name',
    domain: 'brand',
    en: 'DURUSTO',
    hi: 'DURUSTO',
    usageNote: 'Always rendered in uppercase Latin brand spelling across all languages.',
  },
  {
    id: 'brand_tagline',
    domain: 'brand',
    en: 'Every Problem Deserves a Helping Hand.',
    hi: 'हर समस्या को एक मददगार हाथ मिलना चाहिए।',
    usageNote: 'Primary tagline shown on splash, entry, and brand headers.',
  },
  {
    id: 'role_customer',
    domain: 'roles',
    en: 'Customer / User',
    hi: 'ग्राहक (User)',
    usageNote: 'Person requesting a service. Avoid "client" or "consumer" in casual UI.',
  },
  {
    id: 'role_pro',
    domain: 'roles',
    en: 'Service Professional',
    hi: 'सेवा पेशेवर',
    usageNote: 'Skilled worker providing services. Use respectful phrasing consistently.',
  },
  {
    id: 'service_visit_charge',
    domain: 'pricing',
    en: 'Visit charge',
    hi: 'विज़िट शुल्क',
    usageNote: 'Standard inspection/arrival fee disclosed before booking confirmation.',
  },
  {
    id: 'service_estimate',
    domain: 'pricing',
    en: 'Estimate',
    hi: 'अनुमानित खर्च',
    usageNote: 'Proposed repair cost before work starts; requires customer approval.',
  },
  {
    id: 'booking_slot',
    domain: 'booking',
    en: 'Appointment slot',
    hi: 'अपॉइंटमेंट समय',
    usageNote: 'Mutually agreed 1-hour service arrival window.',
  },
  {
    id: 'booking_confirmed',
    domain: 'booking',
    en: 'Confirmed booking',
    hi: 'पुष्ट बुकिंग',
    usageNote: 'Booking reached after mutual slot and terms confirmation; only then is exact address shared.',
  },
  {
    id: 'trust_repair_card',
    domain: 'trust_verification',
    en: 'Repair Card',
    hi: 'रिपेअर कार्ड',
    usageNote: 'Structured long-term record of a completed service, charges, evidence, and outcome.',
  },
  {
    id: 'trust_verification_pending',
    domain: 'trust_verification',
    en: 'Verification Pending',
    hi: 'सत्यापन लंबित',
    usageNote: 'Honest status for newly submitted professional applications awaiting review.',
    avoid: 'Never imply "Verified" or "Approved" until review finishes.',
  },
  {
    id: 'trust_demo_mode',
    domain: 'trust_verification',
    en: 'Demo Experience (Browser Only)',
    hi: 'डेमो अनुभव (केवल ब्राउज़र में)',
    usageNote: 'Sample data stored only in the browser. Always strictly separated from live accounts.',
  },
  {
    id: 'support_complaint',
    domain: 'complaints_support',
    en: 'Official Complaint',
    hi: 'आधिकारिक शिकायत',
    usageNote: 'Trackable booking dispute or safety concern; strictly distinct from Product Feedback.',
  },
  {
    id: 'support_feedback',
    domain: 'complaints_support',
    en: 'Product Feedback',
    hi: 'उत्पाद सुझाव',
    usageNote: 'Optional UI bug reports, ideas, or accessibility suggestions.',
  },
  {
    id: 'privacy_terms',
    domain: 'privacy_consent',
    en: 'Terms of Service',
    hi: 'सेवा की शर्तें',
    usageNote: 'Mandatory contract accepted affirmatively; never bundled with optional AI consent.',
  },
  {
    id: 'privacy_ai_consent',
    domain: 'privacy_consent',
    en: 'Optional AI Assistance',
    hi: 'वैकल्पिक AI सहायता',
    usageNote: 'Strictly OFF by default; requires explicit opt-in and can be withdrawn anytime.',
  },
  {
    id: 'loc_locality',
    domain: 'location_accessibility',
    en: 'Locality / Area',
    hi: 'इलाका / क्षेत्र',
    usageNote: 'Approximate public service area — never exposes exact house/flat address publicly.',
  },
  {
    id: 'acc_voice_guidance',
    domain: 'location_accessibility',
    en: 'Listen to instructions',
    hi: 'निर्देश सुनें',
    usageNote: 'Speaker button that reads purpose, format, example, and privacy guidance aloud.',
  },
  {
    id: 'acc_voice_input',
    domain: 'location_accessibility',
    en: 'Speak to type',
    hi: 'बोलकर लिखें',
    usageNote: 'Microphone button inserting editable text without auto-submitting forms.',
  },
];
