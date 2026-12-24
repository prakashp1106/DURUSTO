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

export const SUPPORT_DISCLAIMERS = {
  additionalChannelOnly:
    'Email and LinkedIn are additional contact channels only. The in-app complaint system is the official trackable record for every dispute and resolution decision.',
  emailBoundary:
    'Sending an email does not automatically create, modify, resolve, or close a complaint record in DURUSTO.',
  linkedinBoundary:
    'LinkedIn is provided for general platform inquiries and is not an emergency-response or real-time dispute resolution channel.',
  noSlaGuarantee:
    'Do not include identity documents, passwords, verification codes, or sensitive personal data in email or LinkedIn messages.',
} as const;

export function buildSupportMailto(options?: {
  bookingId?: string;
  complaintId?: string;
}): string {
  const parts: string[] = ['DURUSTO Support'];
  if (options?.bookingId && options.bookingId.trim()) {
    parts.push(`Booking ${options.bookingId.trim().slice(0, 64)}`);
  }
  if (options?.complaintId && options.complaintId.trim()) {
    parts.push(`Complaint ${options.complaintId.trim().slice(0, 64)}`);
  }
  const subject = parts.join(' — ');
  // Deliberately omit any body content to avoid auto-attaching PII or private details.
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
}
