/**
 * Pure helpers for First-Visit Privacy Preferences (browser UI preference only).
 *
 * SECURITY & PRIVACY BOUNDARY:
 * - Browser preferences here are NEVER treated as authoritative proof of live consent.
 * - Live authenticated accounts ALWAYS enforce Firestore `consentRecords` via
 *   DurustoContext and `server/consent.ts`.
 * - Essential functional storage is always active (not optional).
 * - Mandatory Terms of Service acceptance is strictly separate from these preferences.
 */
import type { ConsentPurposeId, FirstVisitPrivacyPreferences, OptionalPrivacyPrefs } from '../types';

export const FIRST_VISIT_PREFS_KEY = 'durusto_first_visit_prefs_v1';

export const ALL_REJECTED_OPTIONAL_PREFS: OptionalPrivacyPrefs = {
  aiAssistance: false,
  locationEnhancement: false,
  evidenceMetadata: false,
  productUpdates: false,
};

export const ALL_ACCEPTED_OPTIONAL_PREFS: OptionalPrivacyPrefs = {
  aiAssistance: true,
  locationEnhancement: true,
  evidenceMetadata: true,
  productUpdates: true,
};

export const OPTIONAL_PURPOSE_MAPPINGS: Array<{
  key: keyof OptionalPrivacyPrefs;
  purposeId: ConsentPurposeId;
  title: string;
  summary: string;
}> = [
  {
    key: 'aiAssistance',
    purposeId: 'AI_PROBLEM_CLASSIFICATION',
    title: 'Optional Automated Problem Assistance',
    summary:
      'Allow text, follow-ups, and optional photos to be analyzed through our server by Google Gemini to suggest a service category. Manual category browsing always stays available.',
  },
  {
    key: 'locationEnhancement',
    purposeId: 'PRECISE_LOCATION_POST_CONFIRM',
    title: 'Location Search & Route Estimates',
    summary:
      'Use approximate locality for matching and route helpers when requested. Exact customer addresses remain hidden until both sides confirm a booking agreement.',
  },
  {
    key: 'evidenceMetadata',
    purposeId: 'EVIDENCE_MEDIA_RECORDING',
    title: 'Service Evidence Metadata',
    summary:
      'Record optional before/after media metadata for dispute prevention. You can log a safety exception instead whenever capture is impractical.',
  },
  {
    key: 'productUpdates',
    purposeId: 'MARKETING_COMMUNICATIONS',
    title: 'Optional Product Updates & Offers',
    summary:
      'Receive occasional updates about new service categories or locality expansion. Off by default and never affects booking, matching, or support.',
  },
];

export function buildFirstVisitPreferences(
  decision: FirstVisitPrivacyPreferences['decision'],
  version: string,
  optionalInput?: OptionalPrivacyPrefs,
  nowIso: string = new Date().toISOString()
): FirstVisitPrivacyPreferences {
  const optional: OptionalPrivacyPrefs =
    decision === 'ACCEPT_ALL'
      ? { ...ALL_ACCEPTED_OPTIONAL_PREFS }
      : decision === 'REJECT_ALL'
        ? { ...ALL_REJECTED_OPTIONAL_PREFS }
        : {
            aiAssistance: Boolean(optionalInput?.aiAssistance),
            locationEnhancement: Boolean(optionalInput?.locationEnhancement),
            evidenceMetadata: Boolean(optionalInput?.evidenceMetadata),
            productUpdates: Boolean(optionalInput?.productUpdates),
          };
  return {
    version,
    decision,
    optional,
    decidedAt: nowIso,
  };
}

export function parseFirstVisitPreferences(raw: string | null): FirstVisitPrivacyPreferences | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirstVisitPrivacyPreferences>;
    if (
      !parsed ||
      typeof parsed.version !== 'string' ||
      typeof parsed.decidedAt !== 'string' ||
      (parsed.decision !== 'ACCEPT_ALL' &&
        parsed.decision !== 'REJECT_ALL' &&
        parsed.decision !== 'CUSTOM') ||
      !parsed.optional ||
      typeof parsed.optional !== 'object'
    ) {
      return null;
    }
    const opt = parsed.optional as Partial<OptionalPrivacyPrefs>;
    return {
      version: parsed.version,
      decision: parsed.decision,
      decidedAt: parsed.decidedAt,
      optional: {
        aiAssistance: Boolean(opt.aiAssistance),
        locationEnhancement: Boolean(opt.locationEnhancement),
        evidenceMetadata: Boolean(opt.evidenceMetadata),
        productUpdates: Boolean(opt.productUpdates),
      },
    };
  } catch {
    return null;
  }
}

export function shouldShowFirstVisitBanner(
  saved: FirstVisitPrivacyPreferences | null,
  currentNoticeVersion: string
): boolean {
  if (!saved) return true;
  return saved.version !== currentNoticeVersion;
}
