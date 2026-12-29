/**
 * Unified Multilingual Speech Engine — 40-Locale Provider Matrix & Safety Helpers.
 *
 * Design principles:
 * - Honest capability reporting for EVERY locale registered in `src/data/languageRegistry.ts`.
 * - Zero English audio substituted under non-English locale tags.
 * - Hard privacy guardrails: passwords, OTPs, tokens, Aadhaar/PAN, phones, and emails
 *   must never be sent to external speech providers.
 * - Pure TypeScript (no DOM or Node APIs) so both frontend (`src/lib/voiceAssist.ts`),
 *   Express backend (`server/speech.ts`), and automated verification scripts share the
 *   exact same contract.
 */
import { SUPPORTED_LANGUAGES } from '../data/i18n';

export type SpeechProviderId =
  | 'browser'
  | 'bhashini'
  | 'googleCloud'
  | 'azureSpeech'
  | 'elevenLabs';

export type ProviderSupportLevel =
  | 'SUPPORTED'
  | 'LIMITED'
  | 'EXPERIMENTAL'
  | 'TTS_ONLY'
  | 'UNSUPPORTED';

export type SpeechInsertMode = 'append' | 'replace';

export interface ProviderLocaleCapability {
  provider: SpeechProviderId;
  tts: ProviderSupportLevel;
  stt: ProviderSupportLevel;
  ttsLocale: string | null;
  sttLocale: string | null;
  notes: string;
}

export interface LanguageSpeechMatrixEntry {
  code: string;
  englishLabel: string;
  nativeLabel: string;
  locale: string;
  script: string;
  dir: 'ltr' | 'rtl';
  group: 'primary' | 'scheduled' | 'regional';
  eighthSchedule: boolean;
  browser: ProviderLocaleCapability;
  bhashini: ProviderLocaleCapability;
  googleCloud: ProviderLocaleCapability;
  azureSpeech: ProviderLocaleCapability;
  elevenLabs: ProviderLocaleCapability;
  recommendedFallback: SpeechProviderId[];
  honestSummary: string;
}

// 22 Eighth Schedule languages of the Constitution of India (plus `en`/`en-IN`)
const EIGHTH_SCHEDULE_CODES = new Set([
  'as', 'bn', 'brx', 'doi', 'gu', 'hi', 'kn', 'ks', 'kok', 'mai', 'ml',
  'mni', 'mr', 'ne', 'or', 'pa', 'sa', 'sat', 'sd', 'ta', 'te', 'ur',
]);

// Bhashini / AI4Bharat verified pipeline codes (ISO-639-1 / 639-3 as used by ULCA)
// Distinguishes established production ASR/TTS from emerging/limited regional pipelines.
const BHASHINI_MATRIX: Record<
  string,
  { tts: ProviderSupportLevel; stt: ProviderSupportLevel; code: string; notes: string }
> = {
  en: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'en', notes: 'AI4Bharat/Bhashini Indian-English pipeline (ASR+TTS).' },
  'en-IN': { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'en', notes: 'AI4Bharat/Bhashini Indian-English pipeline (ASR+TTS).' },
  hi: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'hi', notes: 'Production IndicConformer ASR + IndicTTS voice.' },
  as: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'as', notes: 'Eighth Schedule Assamese ASR + TTS available in Bhashini pipelines.' },
  bn: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'bn', notes: 'Production Bengali ASR + TTS.' },
  brx: { tts: 'LIMITED', stt: 'EXPERIMENTAL', code: 'brx', notes: 'Bodo covered via IndicTTS/AI4Bharat models; verify active pipeline ID before prod.' },
  doi: { tts: 'EXPERIMENTAL', stt: 'EXPERIMENTAL', code: 'doi', notes: 'Dogri research/emerging pipeline; verify active ULCA service availability.' },
  gu: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'gu', notes: 'Production Gujarati ASR + TTS.' },
  kn: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'kn', notes: 'Production Kannada ASR + TTS.' },
  ks: { tts: 'EXPERIMENTAL', stt: 'EXPERIMENTAL', code: 'ks', notes: 'Kashmiri (Perso-Arabic) limited model availability; verify active ULCA node.' },
  kok: { tts: 'LIMITED', stt: 'EXPERIMENTAL', code: 'kok', notes: 'Konkani emerging ASR/TTS pipeline in Bhashini.' },
  mai: { tts: 'LIMITED', stt: 'EXPERIMENTAL', code: 'mai', notes: 'Maithili emerging IndicASR/IndicTTS coverage.' },
  ml: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'ml', notes: 'Production Malayalam ASR + TTS.' },
  mni: { tts: 'LIMITED', stt: 'EXPERIMENTAL', code: 'mni', notes: 'Manipuri (Meetei Mayek) limited script/voice coverage; check active pipeline.' },
  mr: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'mr', notes: 'Production Marathi ASR + TTS.' },
  ne: { tts: 'LIMITED', stt: 'LIMITED', code: 'ne', notes: 'Nepali supported across select AI4Bharat/Bhashini pipelines.' },
  or: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'or', notes: 'Production Odia ASR + TTS.' },
  pa: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'pa', notes: 'Production Punjabi (Gurmukhi) ASR + TTS.' },
  sa: { tts: 'EXPERIMENTAL', stt: 'EXPERIMENTAL', code: 'sa', notes: 'Sanskrit limited TTS/ASR coverage; test pipeline accuracy before enabling.' },
  sat: { tts: 'EXPERIMENTAL', stt: 'EXPERIMENTAL', code: 'sat', notes: 'Santali (Ol Chiki) emerging support; verify script normalization in ULCA.' },
  sd: { tts: 'EXPERIMENTAL', stt: 'EXPERIMENTAL', code: 'sd', notes: 'Sindhi (Perso-Arabic) limited pipeline availability.' },
  ta: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'ta', notes: 'Production Tamil ASR + TTS.' },
  te: { tts: 'SUPPORTED', stt: 'SUPPORTED', code: 'te', notes: 'Production Telugu ASR + TTS.' },
  ur: { tts: 'SUPPORTED', stt: 'LIMITED', code: 'ur', notes: 'Urdu TTS strong; verify regional ASR pipeline uptime before production.' },
};

// Google Cloud Speech-to-Text & Cloud TTS honest coverage (major Indian locales only).
const GOOGLE_CLOUD_MATRIX: Record<
  string,
  { tts: ProviderSupportLevel; stt: ProviderSupportLevel; ttsLocale: string | null; sttLocale: string | null; notes: string }
> = {
  en: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'en-IN', sttLocale: 'en-IN', notes: 'WaveNet/Neural2/Chirp Indian English.' },
  'en-IN': { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'en-IN', sttLocale: 'en-IN', notes: 'WaveNet/Neural2/Chirp Indian English.' },
  hi: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'hi-IN', sttLocale: 'hi-IN', notes: 'Standard/WaveNet/Neural2 Hindi TTS & STT.' },
  bn: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'bn-IN', sttLocale: 'bn-IN', notes: 'Standard/WaveNet Bengali TTS & STT.' },
  gu: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'gu-IN', sttLocale: 'gu-IN', notes: 'Standard/WaveNet Gujarati TTS & STT.' },
  kn: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'kn-IN', sttLocale: 'kn-IN', notes: 'Standard/WaveNet Kannada TTS & STT.' },
  ml: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ml-IN', sttLocale: 'ml-IN', notes: 'Standard/WaveNet Malayalam TTS & STT.' },
  mr: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'mr-IN', sttLocale: 'mr-IN', notes: 'Standard/WaveNet Marathi TTS & STT.' },
  pa: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'pa-IN', sttLocale: 'pa-Guru-IN', notes: 'Punjabi (Gurmukhi) TTS & STT.' },
  ta: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ta-IN', sttLocale: 'ta-IN', notes: 'Standard/WaveNet Tamil TTS & STT.' },
  te: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'te-IN', sttLocale: 'te-IN', notes: 'Standard/WaveNet Telugu TTS & STT.' },
  ur: { tts: 'LIMITED', stt: 'SUPPORTED', ttsLocale: null, sttLocale: 'ur-IN', notes: 'STT ur-IN supported; check active Google Cloud TTS voice list for ur-IN before enabling.' },
  ne: { tts: 'UNSUPPORTED', stt: 'SUPPORTED', ttsLocale: null, sttLocale: 'ne-NP', notes: 'STT ne-NP supported; no native GA Cloud TTS voice.' },
};

// Microsoft Azure AI Speech honest neural voice & STT coverage.
const AZURE_MATRIX: Record<
  string,
  { tts: ProviderSupportLevel; stt: ProviderSupportLevel; ttsLocale: string | null; sttLocale: string | null; notes: string }
> = {
  en: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'en-IN', sttLocale: 'en-IN', notes: 'Neural Indian-English voices & STT.' },
  'en-IN': { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'en-IN', sttLocale: 'en-IN', notes: 'Neural Indian-English voices & STT.' },
  hi: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'hi-IN', sttLocale: 'hi-IN', notes: 'Neural Hindi voices & STT.' },
  as: { tts: 'SUPPORTED', stt: 'LIMITED', ttsLocale: 'as-IN', sttLocale: 'as-IN', notes: 'Neural Assamese TTS (Yashica/Priyom); verify regional STT accuracy.' },
  bn: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'bn-IN', sttLocale: 'bn-IN', notes: 'Neural Bengali (India) TTS & STT.' },
  gu: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'gu-IN', sttLocale: 'gu-IN', notes: 'Neural Gujarati TTS & STT.' },
  kn: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'kn-IN', sttLocale: 'kn-IN', notes: 'Neural Kannada TTS & STT.' },
  ml: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ml-IN', sttLocale: 'ml-IN', notes: 'Neural Malayalam TTS & STT.' },
  mr: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'mr-IN', sttLocale: 'mr-IN', notes: 'Neural Marathi TTS & STT.' },
  ne: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ne-NP', sttLocale: 'ne-NP', notes: 'Neural Nepali TTS & STT.' },
  or: { tts: 'SUPPORTED', stt: 'LIMITED', ttsLocale: 'or-IN', sttLocale: null, notes: 'Neural Odia TTS (Subhasini/Sukant); STT not GA in Azure.' },
  pa: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'pa-IN', sttLocale: 'pa-IN', notes: 'Neural Punjabi (India) TTS & STT.' },
  ta: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ta-IN', sttLocale: 'ta-IN', notes: 'Neural Tamil (India) TTS & STT.' },
  te: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'te-IN', sttLocale: 'te-IN', notes: 'Neural Telugu TTS & STT.' },
  ur: { tts: 'SUPPORTED', stt: 'SUPPORTED', ttsLocale: 'ur-IN', sttLocale: 'ur-IN', notes: 'Neural Urdu (India) TTS & STT.' },
};

// ElevenLabs (TTS ONLY — multilingual v2 / Flash v2.5; NOT suitable for regional Indian STT).
const ELEVENLABS_TTS_CODES = new Set([
  'en', 'en-IN', 'hi', 'ta', 'bn', 'mr', 'gu', 'ml', 'te', 'kn', 'pa', 'ur',
]);

function isSupportedOrLimited(level: ProviderSupportLevel): boolean {
  return level === 'SUPPORTED' || level === 'LIMITED' || level === 'TTS_ONLY';
}

function buildEntry(meta: (typeof SUPPORTED_LANGUAGES)[number]): LanguageSpeechMatrixEntry {
  const browserStt = meta.speechRecognitionLocale;
  const browserTts = meta.speechSynthesisLocale;
  const browser: ProviderLocaleCapability = {
    provider: 'browser',
    tts: browserTts ? 'SUPPORTED' : 'UNSUPPORTED',
    stt: browserStt ? 'SUPPORTED' : 'UNSUPPORTED',
    ttsLocale: browserTts,
    sttLocale: browserStt,
    notes: browserTts && browserStt
      ? 'Uses OS/browser voice packs (free ₹0); verify installed voices on device.'
      : browserStt
        ? 'Browser STT locale registered; no standard browser TTS voice tag.'
        : 'No native browser Web Speech API support for this language.',
  };

  const bh = BHASHINI_MATRIX[meta.code];
  const bhashini: ProviderLocaleCapability = bh
    ? {
        provider: 'bhashini',
        tts: bh.tts,
        stt: bh.stt,
        ttsLocale: bh.code,
        sttLocale: bh.code,
        notes: bh.notes,
      }
    : {
        provider: 'bhashini',
        tts: 'UNSUPPORTED',
        stt: 'UNSUPPORTED',
        ttsLocale: null,
        sttLocale: null,
        notes: 'Outside current 22 Eighth Schedule Bhashini baseline; typing remains fully supported.',
      };

  const gc = GOOGLE_CLOUD_MATRIX[meta.code];
  const googleCloud: ProviderLocaleCapability = gc
    ? {
        provider: 'googleCloud',
        tts: gc.tts,
        stt: gc.stt,
        ttsLocale: gc.ttsLocale,
        sttLocale: gc.sttLocale,
        notes: gc.notes,
      }
    : {
        provider: 'googleCloud',
        tts: 'UNSUPPORTED',
        stt: 'UNSUPPORTED',
        ttsLocale: null,
        sttLocale: null,
        notes: 'Not currently listed in Google Cloud GA Indian-language TTS/STT locales.',
      };

  const az = AZURE_MATRIX[meta.code];
  const azureSpeech: ProviderLocaleCapability = az
    ? {
        provider: 'azureSpeech',
        tts: az.tts,
        stt: az.stt,
        ttsLocale: az.ttsLocale,
        sttLocale: az.sttLocale,
        notes: az.notes,
      }
    : {
        provider: 'azureSpeech',
        tts: 'UNSUPPORTED',
        stt: 'UNSUPPORTED',
        ttsLocale: null,
        sttLocale: null,
        notes: 'Not currently listed in Microsoft Azure AI Speech GA Indian locales.',
      };

  const elevenSupported = ELEVENLABS_TTS_CODES.has(meta.code);
  const elevenLabs: ProviderLocaleCapability = {
    provider: 'elevenLabs',
    tts: elevenSupported ? 'TTS_ONLY' : 'UNSUPPORTED',
    stt: 'UNSUPPORTED',
    ttsLocale: elevenSupported ? meta.code.split('-')[0] : null,
    sttLocale: null,
    notes: elevenSupported
      ? 'High-naturalness multilingual TTS only (paid credits; no STT).'
      : 'Not recommended / unsupported for this locale (TTS-only provider).',
  };

  const fallbackOrder: SpeechProviderId[] = [];
  if (isSupportedOrLimited(bhashini.tts) || isSupportedOrLimited(bhashini.stt)) {
    fallbackOrder.push('bhashini');
  }
  if (isSupportedOrLimited(azureSpeech.tts) || isSupportedOrLimited(azureSpeech.stt)) {
    fallbackOrder.push('azureSpeech');
  }
  if (isSupportedOrLimited(googleCloud.tts) || isSupportedOrLimited(googleCloud.stt)) {
    fallbackOrder.push('googleCloud');
  }
  if (elevenSupported) fallbackOrder.push('elevenLabs');

  const eighthSchedule = EIGHTH_SCHEDULE_CODES.has(meta.code);
  let honestSummary: string;
  if (browserTts && browserStt) {
    honestSummary = `Browser voice APIs active (${browserTts}). Server fallback options: ${fallbackOrder.join(', ') || 'none'}.`;
  } else if (fallbackOrder.length > 0) {
    honestSummary = `No standard browser voice pack. Server-side opt-in possible via: ${fallbackOrder.join(', ')}.`;
  } else {
    honestSummary = `Low-resource language — neither browser nor major cloud speech APIs currently provide GA support. Full native-script UI & keyboard input remain active.`;
  }

  return {
    code: meta.code,
    englishLabel: meta.englishLabel,
    nativeLabel: meta.nativeLabel,
    locale: meta.locale,
    script: meta.script,
    dir: meta.dir,
    group: meta.group,
    eighthSchedule,
    browser,
    bhashini,
    googleCloud,
    azureSpeech,
    elevenLabs,
    recommendedFallback: fallbackOrder,
    honestSummary,
  };
}

export const SPEECH_PROVIDER_MATRIX: LanguageSpeechMatrixEntry[] =
  SUPPORTED_LANGUAGES.map(buildEntry);

const MATRIX_BY_CODE = new Map<string, LanguageSpeechMatrixEntry>(
  SPEECH_PROVIDER_MATRIX.map((entry) => [entry.code, entry])
);

export function getLanguageSpeechMatrixEntry(
  langCode: string
): LanguageSpeechMatrixEntry {
  return (
    MATRIX_BY_CODE.get(langCode) ||
    MATRIX_BY_CODE.get(langCode.split('-')[0]) ||
    SPEECH_PROVIDER_MATRIX[0]
  );
}

export function getAllLanguageSpeechMatrixEntries(): LanguageSpeechMatrixEntry[] {
  return SPEECH_PROVIDER_MATRIX;
}

export function getSpeechMatrixSummary() {
  const total = SPEECH_PROVIDER_MATRIX.length;
  return {
    totalLocales: total,
    browserTtsReady: SPEECH_PROVIDER_MATRIX.filter((e) => e.browser.tts === 'SUPPORTED').length,
    browserSttReady: SPEECH_PROVIDER_MATRIX.filter((e) => e.browser.stt === 'SUPPORTED').length,
    bhashiniSupportedOrLimited: SPEECH_PROVIDER_MATRIX.filter(
      (e) => isSupportedOrLimited(e.bhashini.tts) || isSupportedOrLimited(e.bhashini.stt)
    ).length,
    bhashiniExperimental: SPEECH_PROVIDER_MATRIX.filter(
      (e) => e.bhashini.tts === 'EXPERIMENTAL' || e.bhashini.stt === 'EXPERIMENTAL'
    ).length,
    googleCloudTts: SPEECH_PROVIDER_MATRIX.filter((e) => e.googleCloud.tts === 'SUPPORTED').length,
    googleCloudStt: SPEECH_PROVIDER_MATRIX.filter((e) => e.googleCloud.stt === 'SUPPORTED').length,
    azureTts: SPEECH_PROVIDER_MATRIX.filter((e) => e.azureSpeech.tts === 'SUPPORTED').length,
    azureStt: SPEECH_PROVIDER_MATRIX.filter((e) => e.azureSpeech.stt === 'SUPPORTED').length,
    elevenLabsTtsOnly: SPEECH_PROVIDER_MATRIX.filter((e) => e.elevenLabs.tts === 'TTS_ONLY').length,
    textOnlyNoGaProvider: SPEECH_PROVIDER_MATRIX.filter(
      (e) =>
        e.browser.tts === 'UNSUPPORTED' &&
        e.browser.stt === 'UNSUPPORTED' &&
        e.recommendedFallback.length === 0
    ).length,
  };
}

/**
 * Splits long multilingual text into safe chunks for Browser SpeechSynthesis
 * (Chrome/Edge cut off utterances longer than ~200–300 chars).
 * Respects Indic danda (।/॥), Urdu full stop (۔), ASCII punctuation, and word boundaries.
 */
export function splitTextIntoSpeechChunks(rawText: string, maxChars = 200): string[] {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const limit = Math.max(40, Math.min(400, maxChars));
  if (clean.length <= limit) return [clean];

  const sentenceParts = clean
    .split(/(?<=[.!?।॥۔;:])\s+/u)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const pushOversized = (segment: string) => {
    const words = segment.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const word of words) {
      if (!buf) {
        buf = word;
      } else if (buf.length + 1 + word.length <= limit) {
        buf = `${buf} ${word}`;
      } else {
        chunks.push(buf);
        buf = word;
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const part of sentenceParts) {
    if (part.length > limit) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushOversized(part);
      continue;
    }
    if (!current) {
      current = part;
    } else if (current.length + 1 + part.length <= limit) {
      current = `${current} ${part}`;
    } else {
      chunks.push(current);
      current = part;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Combines recognized speech text with an existing input value.
 * - `append`: preserves existing text and inserts a single space separator.
 * - `replace`: replaces the field content with the new transcript (returns existing if blank).
 */
export function mergeSpeechTranscript(
  existing: string,
  incoming: string,
  mode: SpeechInsertMode = 'append'
): string {
  const cleanIncoming = incoming.trim();
  if (!cleanIncoming) return existing;
  if (mode === 'replace') return cleanIncoming;
  const trimmedExisting = existing.trimEnd();
  if (!trimmedExisting) return cleanIncoming;
  return `${trimmedExisting} ${cleanIncoming}`;
}

/**
 * Fields that must NEVER expose microphone dictation or send content to speech providers.
 */
const SENSITIVE_SPEECH_FIELDS = new Set([
  'password',
  'loginPassword',
  'confirmPassword',
  'otp',
  'verificationCode',
  'startCode',
  'completionCode',
  'apiKey',
  'token',
]);

export function isSensitiveFieldForSpeech(fieldId?: string): boolean {
  if (!fieldId) return false;
  return SENSITIVE_SPEECH_FIELDS.has(fieldId);
}

/**
 * Redacts high-risk PII and credentials before sending text to any external speech provider.
 */
export function scrubSensitiveTextForSpeech(raw: string): { text: string; scrubbedCount: number } {
  let scrubbedCount = 0;
  const sub = (input: string, re: RegExp, label: string) =>
    input.replace(re, () => {
      scrubbedCount += 1;
      return label;
    });

  let text = raw;
  text = sub(text, /AIza[0-9A-Za-z\-_]{20,}/g, '');
  text = sub(text, /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '');
  text = sub(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  text = sub(text, /\b[A-Z]{5}\d{4}[A-Z]\b/g, '[id]');
  text = sub(text, /\b\d{4}[\s\-]?\d{4}[\s\-]?\d{4}\b/g, '[number]');
  text = sub(text, /(?:\+?91[\s\-]?)?[6-9]\d{9}\b/g, '[phone]');
  return { text: text.replace(/\s+/g, ' ').trim(), scrubbedCount };
}

export function resolvePreferredServerProvider(
  langCode: string,
  mode: 'tts' | 'stt',
  configured: Partial<Record<Exclude<SpeechProviderId, 'browser'>, boolean>>
): Exclude<SpeechProviderId, 'browser'> | null {
  const entry = getLanguageSpeechMatrixEntry(langCode);
  const candidates: Array<Exclude<SpeechProviderId, 'browser'>> = [
    'bhashini',
    'azureSpeech',
    'googleCloud',
    ...(mode === 'tts' ? (['elevenLabs'] as const) : []),
  ];
  for (const id of candidates) {
    if (!configured[id]) continue;
    const cap = entry[id];
    const level = mode === 'tts' ? cap.tts : cap.stt;
    if (isSupportedOrLimited(level)) {
      return id;
    }
  }
  return null;
}
