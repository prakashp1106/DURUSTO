/**
 * DURUSTO — Official Support & Escalation Contact Registry
 *
 * Central source of truth for customer, professional, and admin support links.
 * Disclaimers ensure external channels are never misrepresented as replacing the
 * official in-app trackable complaint record or emergency response services.
 */

export const SUPPORT_EMAIL = 'durusto00@gmail.com';
export const SUPPORT_LINKEDIN_URL =
  'https://www.linkedin.com/in/prakashpathak1306?utm_source=share_via&utm_content=profile&utm_medium=member_android';

export type SupportEnquiryCategory = 'GENERAL' | 'FEEDBACK' | 'COMPLAINT';

export const SUPPORT_EXPECTATION_NOTE =
  'Our support team will review your enquiry and keep you informed about the next steps.';

export const SUPPORT_STAGE_NOTE =
  'Support follows four clear stages: initial acknowledgement, human review, investigation where needed, and final resolution. We never guarantee an outcome or closure timeframe regardless of issue complexity.';

export const SUPPORT_DISCLAIMERS = {
  additionalChannelOnly:
    'Email and LinkedIn are additional contact channels only. The in-app complaint system is the official trackable record for every dispute and resolution decision.',
  emailBoundary:
    'Sending an email does not automatically create, modify, resolve, or close a complaint record in DURUSTO.',
  linkedinBoundary:
    'LinkedIn is provided for general platform inquiries and professional connection — not for emergencies or real-time dispute resolution.',
  noSlaGuarantee:
    'Do not include identity documents, passwords, verification codes, or sensitive personal data in email or LinkedIn messages.',
} as const;

export const SUPPORT_CATEGORY_LABELS: Record<SupportEnquiryCategory, string> = {
  GENERAL: 'General Enquiry',
  FEEDBACK: 'Feedback',
  COMPLAINT: 'Complaint',
};

export function buildSupportEmailDraft(options?: {
  category?: SupportEnquiryCategory;
  accountType?: 'Customer' | 'Service Professional' | 'Guest';
  bookingId?: string;
  complaintId?: string;
}): { subject: string; body: string; mailtoUrl: string } {
  const category = options?.category ?? 'GENERAL';
  const categoryLabel = SUPPORT_CATEGORY_LABELS[category];
  const subjectParts = [`DURUSTO Support — ${categoryLabel}`];
  if (options?.bookingId && options.bookingId.trim()) {
    subjectParts.push(`Booking ${options.bookingId.trim().slice(0, 64)}`);
  }
  if (options?.complaintId && options.complaintId.trim()) {
    subjectParts.push(`Ref ${options.complaintId.trim().slice(0, 64)}`);
  }
  const subject = subjectParts.join(' | ');
  const accountLabel = options?.accountType ?? '[Customer / Service Professional / Guest]';
  const bookingLine =
    options?.bookingId && options.bookingId.trim()
      ? options.bookingId.trim().slice(0, 64)
      : '[Booking ID]';

  const body = [
    'Hello DURUSTO Support Team,',
    '',
    'I am contacting you regarding:',
    '',
    '[Please describe your feedback, complaint or enquiry.]',
    '',
    `My account type: ${accountLabel}`,
    '',
    `Booking Reference, if applicable: ${bookingLine}`,
    ...(options?.complaintId && options.complaintId.trim()
      ? ['', `Complaint Reference: ${options.complaintId.trim().slice(0, 64)}`]
      : []),
    '',
    'Additional details:',
    '[Write your message here.]',
    '',
    'Thank you,',
    '[Your Name]',
  ].join('\n');

  const mailtoUrl = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return { subject, body, mailtoUrl };
}

/** Backward-compatible helper for complaint/email quick links. */
export function buildSupportMailto(options?: {
  bookingId?: string;
  complaintId?: string;
  category?: SupportEnquiryCategory;
  accountType?: 'Customer' | 'Service Professional' | 'Guest';
}): string {
  return buildSupportEmailDraft({
    category: options?.category ?? (options?.complaintId ? 'COMPLAINT' : 'GENERAL'),
    bookingId: options?.bookingId,
    complaintId: options?.complaintId,
    accountType: options?.accountType,
  }).mailtoUrl;
}

export function buildLinkedInMessage(options?: {
  purpose?: 'Feedback' | 'Complaint' | 'Partnership' | 'General Enquiry';
}): string {
  const purposeLine = options?.purpose
    ? options.purpose
    : '[Feedback / Complaint / Partnership / General Enquiry]';
  return [
    'Hello DURUSTO Team,',
    '',
    'I would like to connect regarding my experience with DURUSTO.',
    '',
    `My purpose of contact is: ${purposeLine}`,
    '',
    'Details:',
    '[Write your message here.]',
    '',
    'Thank you.',
  ].join('\n');
}

export const LINKEDIN_READY_MESSAGE = buildLinkedInMessage();
