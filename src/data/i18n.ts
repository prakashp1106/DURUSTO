import {
  INDIAN_LANGUAGE_REGISTRY,
  filterLanguages,
  type LanguageCoverageStatus,
  type LanguageOption,
  type TextDirection,
} from './languageRegistry';
import { EN_DICT, type TranslationKey } from './i18n/en';
import { HI_DICT } from './i18n/hi';
import { GU_DICT } from './i18n/gu';
import { MR_DICT } from './i18n/mr';
import {
  getLoadedLanguagePack,
  getLoadedPackTranslation,
  loadLanguagePack,
} from '../lib/languagePackManager';

export type { LanguageCoverageStatus, LanguageOption, TextDirection, TranslationKey };
export { INDIAN_LANGUAGE_REGISTRY, filterLanguages };

/**
 * Primary registry exported across DURUSTO (39 Indian languages + en-IN variant = 40 options).
 */
export const SUPPORTED_LANGUAGES: LanguageOption[] = INDIAN_LANGUAGE_REGISTRY;

/**
 * Lazily loads, validates integrity, and caches the individual downloadable
 * language resource pack for the given locale code.
 */
export async function loadLocaleBundle(code: string): Promise<void> {
  await loadLanguagePack(code);
}

export function getLanguageMeta(code: string): LanguageOption {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}

export function isRtlLanguage(code: string): boolean {
  return getLanguageMeta(code).dir === 'rtl';
}

export function getLanguageCoverageStats(code: string): {
  code: string;
  totalKeys: number;
  translatedKeys: number;
  missingKeys: number;
  percent: number;
  coverage: LanguageCoverageStatus;
} {
  const meta = getLanguageMeta(code);
  const totalKeys = Object.keys(EN_DICT).length;
  const loaded = getLoadedLanguagePack(meta.code);
  if (!loaded) {
    return {
      code: meta.code,
      totalKeys,
      translatedKeys: 0,
      missingKeys: totalKeys,
      percent: 0,
      coverage: meta.coverage,
    };
  }
  return {
    code: meta.code,
    totalKeys: loaded.manifest.totalCanonicalKeys,
    translatedKeys: loaded.manifest.translatedKeyCount,
    missingKeys: loaded.manifest.missingKeyCount,
    percent: loaded.manifest.percentComplete,
    coverage: loaded.manifest.derivedCoverage,
  };
}

/**
 * Translate a key for the given language code using the active loaded pack.
 * Falls back honestly to English only when a key is not yet translated in that locale.
 */
export function tr(lang: string, key: TranslationKey): string {
  const packVal = getLoadedPackTranslation(lang, key);
  if (packVal) return packVal;
  return EN_DICT[key];
}

/**
 * Translate with simple `{token}` interpolation.
 */
export function tf(
  lang: string,
  key: TranslationKey,
  vars: Record<string, string | number>
): string {
  let out = tr(lang, key);
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}

/**
 * Suggests a supported language from the browser locale without overriding
 * an explicitly chosen saved preference.
 */
export function detectSuggestedLanguage(): string {
  if (typeof navigator === 'undefined') return 'en';
  const raw = (navigator.language || '').trim().toLowerCase();
  if (!raw) return 'en';
  const exact = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === raw);
  if (exact) return exact.code;
  const base = raw.split('-')[0];
  const baseMatch = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === base);
  return baseMatch ? baseMatch.code : 'en';
}

export function formatLocalizedCurrencyINR(amount: number, lang: string): string {
  const locale = getLanguageMeta(lang).locale || 'en-IN';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `₹${Math.round(amount).toLocaleString('en-IN')}`;
  }
}

export function formatLocalizedNumber(value: number, lang: string): string {
  const locale = getLanguageMeta(lang).locale || 'en-IN';
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return value.toLocaleString('en-IN');
  }
}

export function formatLocalizedDate(
  date: Date | string | number,
  lang: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }
): string {
  const locale = getLanguageMeta(lang).locale || 'en-IN';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, options).format(d);
  } catch {
    return d.toLocaleDateString('en-IN');
  }
}

export function formatPlural(
  lang: string,
  count: number,
  forms: { one: string; other: string }
): string {
  const locale = getLanguageMeta(lang).locale || 'en-IN';
  try {
    const rule = new Intl.PluralRules(locale).select(count);
    return rule === 'one' ? forms.one : forms.other;
  } catch {
    return count === 1 ? forms.one : forms.other;
  }
}

/**
 * Expose complete dictionary keys for automated coverage verification.
 */
export const ALL_TRANSLATION_KEYS = Object.keys(EN_DICT) as TranslationKey[];
export const CORE_LOADED_DICTS = { EN_DICT, HI_DICT, GU_DICT, MR_DICT };
