import type { TranslationKey } from '../i18n/en';
import type {
  LanguageReviewStatus,
  LegalReviewStatus,
  TextDirection,
} from '../languageRegistry';

export const LANGUAGE_PACK_SCHEMA_VERSION = '3.6.0';

export const ALL_FIELD_INSTRUCTION_IDS = [
  'fullName',
  'legalName',
  'email',
  'mobile',
  'loginPassword',
  'password',
  'confirmPassword',
  'preferredLanguage',
  'preferredLocality',
  'operatingLocality',
  'residentialAddress',
  'primaryCategory',
  'subcategories',
  'skills',
  'yearsExperience',
  'visitCharge',
  'workingDays',
  'workingHours',
  'proDescription',
  'locationSearch',
  'problemDescription',
  'feedbackMessage',
  'complaintDescription',
  'licenseRef',
  'termsAcceptance',
  'aiConsent',
] as const;

export type FieldInstructionKey = (typeof ALL_FIELD_INSTRUCTION_IDS)[number];

export interface PackFieldInstruction {
  required: boolean;
  label: string;
  explanation: string;
  example: string;
  restriction?: string;
}

export interface LanguagePackFormatting {
  intlLocale: string;
  currency: 'INR';
  dir: TextDirection;
  fontStack: string;
  numberingSystem?: string;
}

export interface LanguagePackPayload {
  code: string;
  locale: string;
  version: string;
  reviewStatus: LanguageReviewStatus;
  legalReviewStatus: LegalReviewStatus;
  /** Partial or complete dictionary keyed against canonical TranslationKey. */
  translations: Partial<Record<TranslationKey, string>>;
  /** Optional native-script field guidance (only counted complete when all 26 fields exist). */
  fieldInstructions?: Partial<Record<FieldInstructionKey, PackFieldInstruction>>;
  /** Optional required/optional spoken prefix overrides in native language. */
  spokenRequiredLabel?: string;
  spokenOptionalLabel?: string;
  /** Optional locale formatting overrides. */
  formatting?: Partial<LanguagePackFormatting>;
  /** Honest provenance note (e.g. MACHINE_DRAFT awaiting native speaker review). */
  notes?: string;
}

export interface LanguagePackModule {
  pack: LanguagePackPayload;
}
