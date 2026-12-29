export interface SpeechServiceOption {
  id: string;
  name: string;
  type: 'browser-native' | 'govt-open' | 'cloud-paid';
  enabledByDefault: boolean;
  indianLanguageCoverage: string;
  pricingSummary: string;
  configRequired: string;
  privacyNote: string;
  latencyAndLimits: string;
  licensingNote: string;
}

/**
 * Honest architectural comparison of browser-native and external speech services.
 * DURUSTO keeps Browser Web Speech API as the sole active default — zero paid
 * cloud speech APIs are called or billed without explicit operator opt-in and
 * server-side proxy configuration.
 */
export const EXTERNAL_SPEECH_SERVICE_CATALOG: SpeechServiceOption[] = [
  {
    id: 'web-speech-api',
    name: 'Browser Web Speech API (Active Default)',
    type: 'browser-native',
    enabledByDefault: true,
    indianLanguageCoverage:
      'Varies strictly by browser/OS voice packs. Common STT on Chromium/Android: en-IN, hi-IN, bn-IN, gu-IN, kn-IN, ml-IN, mr-IN, pa-Guru-IN, ta-IN, te-IN, ur-IN, as-IN, or-IN, ne-NP. Most regional/indigenous languages unsupported.',
    pricingSummary: '₹0 (free, built into compatible browsers and OS engines).',
    configRequired: 'None. Works immediately in supported browsers over HTTPS.',
    privacyNote:
      'No passwords or unnecessary form contents are sent. Note that Chromium SpeechRecognition may route audio through Google servers; TTS plays locally if OS voices exist.',
    latencyAndLimits:
      'Low latency with installed local voices; zero audio if OS pack is missing (headless Linux has 0 voices).',
    licensingNote: 'Standard W3C browser API; subject to device OS terms.',
  },
  {
    id: 'bhashini',
    name: 'Digital India Bhashini / AI4Bharat (Recommended Future Option)',
    type: 'govt-open',
    enabledByDefault: false,
    indianLanguageCoverage:
      'Designed specifically for all 22 Eighth Schedule Indian languages (ASR, TTS, NMT) with growing regional coverage.',
    pricingSummary:
      'Free/low-cost institutional quotas via MeitY registration; subject to updated rate limits.',
    configRequired:
      'Operator Bhashini ULCA account, API key, pipeline ID, and server-side proxy route (never exposed to browser).',
    privacyNote:
      'Requires sending spoken audio or text prompts to Bhashini endpoints; never transmit passwords, OTPs, Aadhaar/PAN, or raw private addresses.',
    latencyAndLimits:
      'Network-dependent (~300–1200 ms); subject to quota and service uptime SLAs.',
    licensingNote: 'Government of India Bhashini Terms & AI4Bharat model terms.',
  },
  {
    id: 'google-cloud-speech',
    name: 'Google Cloud TTS & Speech-to-Text',
    type: 'cloud-paid',
    enabledByDefault: false,
    indianLanguageCoverage:
      'Strong coverage for major Indian scheduled languages (Standard/WaveNet/Chirp); limited for low-resource indigenous languages.',
    pricingSummary:
      'Paid per character (TTS, free tier ~1M–4M chars/mo depending on voice tier) and per minute (STT, free tier ~60 mins/mo). Requires billing account.',
    configRequired:
      'GCP project, enabled APIs, billing, IAM service account, and authenticated server-side proxy with rate limiting.',
    privacyNote:
      'Audio/text crosses to cloud API; enable data-logging opt-out and strictly exclude PII/passwords.',
    latencyAndLimits: 'Reliable low-to-medium latency; strict per-minute quotas.',
    licensingNote: 'Google Cloud Terms of Service & Data Processing Addendum.',
  },
  {
    id: 'azure-ai-speech',
    name: 'Microsoft Azure AI Speech',
    type: 'cloud-paid',
    enabledByDefault: false,
    indianLanguageCoverage:
      'Broad neural Indian voices (including hi, bn, gu, kn, ml, mr, pa, ta, te, ur, as, or) with regional accents.',
    pricingSummary:
      'Paid pay-as-you-go (limited F0 free tier ~0.5M neural chars/mo TTS, 5 audio hrs/mo STT).',
    configRequired:
      'Azure subscription, Speech resource key/region, server-side short-lived token or proxy endpoint.',
    privacyNote:
      'Cloud processing; configure private endpoint/no-retention where available and exclude sensitive PII.',
    latencyAndLimits: 'Fast streaming neural synthesis; bounded by TPS quotas.',
    licensingNote: 'Microsoft Online Services Terms.',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs Multilingual TTS',
    type: 'cloud-paid',
    enabledByDefault: false,
    indianLanguageCoverage:
      'High-naturalness Hindi, Tamil, Bengali, Marathi, Gujarati, etc. (TTS only; not specialized for low-resource Scheduled/Tribal STT).',
    pricingSummary:
      'Paid monthly subscription / character credits; expensive at high free-tier public platform scale.',
    configRequired: 'API key in server secret manager and strict per-user quota proxy.',
    privacyNote:
      'Third-party US/EU audio generation; never send customer PII, phone numbers, or addresses.',
    latencyAndLimits: 'Variable (~400–1500 ms); character-credit cap per billing cycle.',
    licensingNote: 'ElevenLabs Commercial Terms; voice cloning requires explicit consent.',
  },
];
