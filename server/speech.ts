/**
 * Server-Side Multilingual Speech Provider Adapters (Fail-Closed).
 *
 * Supported providers (configured strictly via server-side environment variables):
 * - Digital India Bhashini / AI4Bharat (ULCA Inference API — ASR + TTS)
 * - Google Cloud Text-to-Speech & Speech-to-Text REST API
 * - Microsoft Azure AI Speech REST API (Neural TTS + Short Audio STT)
 * - ElevenLabs Multilingual TTS REST API (TTS only)
 *
 * Security invariants:
 * - Never exposes API keys to the browser or in error/log messages.
 * - Requires explicit `consentGranted: true` from authenticated caller.
 * - Scrubs emails, phones, Aadhaar/PAN, tokens, and API keys before egress.
 * - Enforces bounded text/audio payloads, strict MIME allowlist, and HTTPS fixed endpoints.
 * - Fails closed with HTTP `503 SPEECH_PROVIDER_NOT_CONFIGURED` when keys are absent.
 */
import { z } from 'zod';
import {
  getAllLanguageSpeechMatrixEntries,
  getLanguageSpeechMatrixEntry,
  getSpeechMatrixSummary,
  resolvePreferredServerProvider,
  scrubSensitiveTextForSpeech,
  type SpeechProviderId,
} from '../src/lib/speechEngine';
import { logSecurityEvent } from './security';

const SPEECH_TIMEOUT_MS = 10_000;
const MAX_TTS_CHARS = 1_200;
const MAX_AUDIO_BASE64_LEN = 2_800_000; // ~2 MB raw audio

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/mp4',
]);

export const SynthesizeRequestSchema = z
  .object({
    lang: z.string().trim().min(2).max(16).regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/),
    text: z.string().trim().min(1).max(MAX_TTS_CHARS),
    provider: z.enum(['auto', 'bhashini', 'googleCloud', 'azureSpeech', 'elevenLabs']).default('auto'),
    consentGranted: z.literal(true),
  })
  .strict();

export const TranscribeRequestSchema = z
  .object({
    lang: z.string().trim().min(2).max(16).regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/),
    audioBase64: z.string().trim().min(16).max(MAX_AUDIO_BASE64_LEN),
    mimeType: z.string().trim().min(5).max(40),
    provider: z.enum(['auto', 'bhashini', 'googleCloud', 'azureSpeech']).default('auto'),
    consentGranted: z.literal(true),
  })
  .strict();

export function getSpeechProviderConfiguredMap(): Record<Exclude<SpeechProviderId, 'browser'>, boolean> {
  return {
    bhashini: Boolean(
      process.env.BHASHINI_API_KEY?.trim() && process.env.BHASHINI_PIPELINE_ID?.trim()
    ),
    googleCloud: Boolean(process.env.GOOGLE_CLOUD_SPEECH_API_KEY?.trim()),
    azureSpeech: Boolean(
      process.env.AZURE_SPEECH_KEY?.trim() && process.env.AZURE_SPEECH_REGION?.trim()
    ),
    elevenLabs: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
  };
}

export function getServerSpeechCapabilities() {
  const configured = getSpeechProviderConfiguredMap();
  const anyServerProvider =
    configured.bhashini ||
    configured.googleCloud ||
    configured.azureSpeech ||
    configured.elevenLabs;

  return {
    defaultEngine: 'browser-web-speech-api',
    serverTtsAvailable: anyServerProvider,
    serverSttAvailable: configured.bhashini || configured.googleCloud || configured.azureSpeech,
    paidProvidersActive:
      configured.googleCloud || configured.azureSpeech || configured.elevenLabs,
    privacyRule:
      'Passwords, OTPs, bearer tokens, Aadhaar/PAN, phone numbers, emails, and private addresses must never be sent to external speech providers.',
    limits: {
      maxTtsChars: MAX_TTS_CHARS,
      maxAudioBytesApprox: 2_000_000,
      allowedMimeTypes: Array.from(ALLOWED_AUDIO_MIME_TYPES),
      timeoutMs: SPEECH_TIMEOUT_MS,
    },
    providers: {
      bhashini: {
        configured: configured.bhashini,
        role: 'ASR + TTS (22 Eighth Schedule Indian languages)',
        envVars: ['BHASHINI_API_KEY', 'BHASHINI_PIPELINE_ID'],
      },
      googleCloud: {
        configured: configured.googleCloud,
        role: 'STT + TTS (major scheduled Indian languages)',
        envVars: ['GOOGLE_CLOUD_SPEECH_API_KEY'],
      },
      azureSpeech: {
        configured: configured.azureSpeech,
        role: 'Neural STT + TTS (major scheduled Indian languages)',
        envVars: ['AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION'],
      },
      elevenLabs: {
        configured: configured.elevenLabs,
        role: 'Multilingual TTS only (paid character credits)',
        envVars: ['ELEVENLABS_API_KEY'],
      },
    },
    matrixSummary: getSpeechMatrixSummary(),
    supportedLocalesCount: getAllLanguageSpeechMatrixEntries().length,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeAzureRegion(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  return /^[a-z0-9-]{3,32}$/.test(clean) ? clean : null;
}

function isSafeBhashiniEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'dhruva-api.bhashini.gov.in' ||
      host.endsWith('.bhashini.gov.in') ||
      host.endsWith('.ai4bharat.org')
    );
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: 'error' });
  } finally {
    clearTimeout(timer);
  }
}

export interface SpeechSynthResult {
  ok: boolean;
  statusCode: number;
  code: string;
  provider?: SpeechProviderId;
  locale?: string;
  mimeType?: string;
  audioBase64?: string;
  scrubbedCount?: number;
  error?: string;
}

export async function synthesizeWithServerProvider(input: {
  lang: string;
  text: string;
  provider?: 'auto' | 'bhashini' | 'googleCloud' | 'azureSpeech' | 'elevenLabs';
  requestId?: string;
}): Promise<SpeechSynthResult> {
  const configured = getSpeechProviderConfiguredMap();
  const entry = getLanguageSpeechMatrixEntry(input.lang);

  const selectedProvider =
    input.provider && input.provider !== 'auto'
      ? configured[input.provider]
        ? input.provider
        : null
      : resolvePreferredServerProvider(input.lang, 'tts', configured);

  if (!selectedProvider) {
    const anyConfigured = Object.values(configured).some(Boolean);
    return {
      ok: false,
      statusCode: 503,
      code: anyConfigured ? 'SPEECH_LOCALE_UNSUPPORTED_BY_CONFIGURED_PROVIDERS' : 'SPEECH_PROVIDER_NOT_CONFIGURED',
      error: anyConfigured
        ? `No configured server TTS provider supports ${entry.englishLabel} (${entry.code}).`
        : 'External TTS provider credentials are not configured on this server. Browser Web Speech API remains active at ₹0 cost.',
    };
  }

  const providerCap = entry[selectedProvider];
  if (providerCap.tts === 'UNSUPPORTED' || !providerCap.ttsLocale) {
    return {
      ok: false,
      statusCode: 422,
      code: 'SPEECH_LOCALE_UNSUPPORTED',
      provider: selectedProvider,
      error: `${selectedProvider} does not support TTS for ${entry.englishLabel} (${entry.code}).`,
    };
  }

  const { text: cleanText, scrubbedCount } = scrubSensitiveTextForSpeech(input.text);
  if (!cleanText) {
    return {
      ok: false,
      statusCode: 400,
      code: 'SPEECH_TEXT_EMPTY_AFTER_SCRUB',
      error: 'Text contained no speakable content after privacy redaction.',
    };
  }

  try {
    if (selectedProvider === 'bhashini') {
      const apiKey = process.env.BHASHINI_API_KEY!.trim();
      const pipelineId = process.env.BHASHINI_PIPELINE_ID!.trim();
      const endpoint = (
        process.env.BHASHINI_INFERENCE_URL?.trim() ||
        'https://dhruva-api.bhashini.gov.in/services/inference/pipeline'
      );
      if (!isSafeBhashiniEndpoint(endpoint)) {
        return {
          ok: false,
          statusCode: 503,
          code: 'SPEECH_ENDPOINT_INVALID',
          error: 'Configured Bhashini inference endpoint is not an allowed HTTPS domain.',
        };
      }
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: apiKey,
        },
        body: JSON.stringify({
          pipelineTasks: [
            {
              taskType: 'tts',
              config: {
                language: { sourceLanguage: providerCap.ttsLocale },
                pipelineId,
                gender: 'female',
                samplingRate: 22050,
              },
            },
          ],
          inputData: { input: [{ source: cleanText }] },
        }),
      });
      if (!res.ok) {
        logSecurityEvent({
          level: 'WARN',
          code: 'SPEECH_TTS_UPSTREAM_ERROR',
          requestId: input.requestId,
          meta: { provider: 'bhashini', status: res.status },
        });
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_UPSTREAM_ERROR',
          provider: 'bhashini',
          error: `Bhashini TTS request failed (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as {
        pipelineResponse?: Array<{ audio?: Array<{ audioContent?: string }> }>;
      };
      const audioBase64 = data.pipelineResponse?.[0]?.audio?.[0]?.audioContent;
      if (!audioBase64) {
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_EMPTY_AUDIO',
          provider: 'bhashini',
          error: 'Bhashini TTS returned no audio payload.',
        };
      }
      return {
        ok: true,
        statusCode: 200,
        code: 'OK',
        provider: 'bhashini',
        locale: providerCap.ttsLocale,
        mimeType: 'audio/wav',
        audioBase64,
        scrubbedCount,
      };
    }

    if (selectedProvider === 'googleCloud') {
      const apiKey = process.env.GOOGLE_CLOUD_SPEECH_API_KEY!.trim();
      const url = `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { text: cleanText },
          voice: { languageCode: providerCap.ttsLocale, ssmlGender: 'NEUTRAL' },
          audioConfig: { audioEncoding: 'MP3', speakingRate: 0.96 },
        }),
      });
      if (!res.ok) {
        logSecurityEvent({
          level: 'WARN',
          code: 'SPEECH_TTS_UPSTREAM_ERROR',
          requestId: input.requestId,
          meta: { provider: 'googleCloud', status: res.status },
        });
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_UPSTREAM_ERROR',
          provider: 'googleCloud',
          error: `Google Cloud TTS request failed (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as { audioContent?: string };
      if (!data.audioContent) {
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_EMPTY_AUDIO',
          provider: 'googleCloud',
          error: 'Google Cloud TTS returned no audio payload.',
        };
      }
      return {
        ok: true,
        statusCode: 200,
        code: 'OK',
        provider: 'googleCloud',
        locale: providerCap.ttsLocale,
        mimeType: 'audio/mpeg',
        audioBase64: data.audioContent,
        scrubbedCount,
      };
    }

    if (selectedProvider === 'azureSpeech') {
      const key = process.env.AZURE_SPEECH_KEY!.trim();
      const region = normalizeAzureRegion(process.env.AZURE_SPEECH_REGION || '');
      if (!region) {
        return {
          ok: false,
          statusCode: 503,
          code: 'SPEECH_ENDPOINT_INVALID',
          error: 'Configured Azure Speech region is invalid.',
        };
      }
      const ssml = `<speak version='1.0' xml:lang='${escapeXml(providerCap.ttsLocale)}'><voice xml:lang='${escapeXml(providerCap.ttsLocale)}'>${escapeXml(cleanText)}</voice></speak>`;
      const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-16khz-32kbitrate-mono-mp3',
          'User-Agent': 'durusto-speech-proxy',
        },
        body: ssml,
      });
      if (!res.ok) {
        logSecurityEvent({
          level: 'WARN',
          code: 'SPEECH_TTS_UPSTREAM_ERROR',
          requestId: input.requestId,
          meta: { provider: 'azureSpeech', status: res.status },
        });
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_UPSTREAM_ERROR',
          provider: 'azureSpeech',
          error: `Azure Speech TTS request failed (HTTP ${res.status}).`,
        };
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        ok: true,
        statusCode: 200,
        code: 'OK',
        provider: 'azureSpeech',
        locale: providerCap.ttsLocale,
        mimeType: 'audio/mpeg',
        audioBase64: buf.toString('base64'),
        scrubbedCount,
      };
    }

    // ElevenLabs (TTS-only)
    const apiKey = process.env.ELEVENLABS_API_KEY!.trim();
    const voiceId = (process.env.ELEVENLABS_VOICE_ID?.trim() || '21m00Tcm4TlvDq8ikWAM');
    if (!/^[a-zA-Z0-9]{10,40}$/.test(voiceId)) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SPEECH_VOICE_ID_INVALID',
        error: 'Configured ElevenLabs voice ID is invalid.',
      };
    }
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: 'eleven_multilingual_v2',
        language_code: providerCap.ttsLocale,
      }),
    });
    if (!res.ok) {
      logSecurityEvent({
        level: 'WARN',
        code: 'SPEECH_TTS_UPSTREAM_ERROR',
        requestId: input.requestId,
        meta: { provider: 'elevenLabs', status: res.status },
      });
      return {
        ok: false,
        statusCode: 502,
        code: 'SPEECH_UPSTREAM_ERROR',
        provider: 'elevenLabs',
        error: `ElevenLabs TTS request failed (HTTP ${res.status}).`,
      };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ok: true,
      statusCode: 200,
      code: 'OK',
      provider: 'elevenLabs',
      locale: providerCap.ttsLocale,
      mimeType: 'audio/mpeg',
      audioBase64: buf.toString('base64'),
      scrubbedCount,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      statusCode: isAbort ? 504 : 502,
      code: isAbort ? 'SPEECH_UPSTREAM_TIMEOUT' : 'SPEECH_UPSTREAM_NETWORK_ERROR',
      provider: selectedProvider,
      error: isAbort
        ? 'External TTS provider timed out.'
        : 'Could not reach external TTS provider.',
    };
  }
}

export interface SpeechTranscribeResult {
  ok: boolean;
  statusCode: number;
  code: string;
  provider?: SpeechProviderId;
  locale?: string;
  transcript?: string;
  error?: string;
}

export async function transcribeWithServerProvider(input: {
  lang: string;
  audioBase64: string;
  mimeType: string;
  provider?: 'auto' | 'bhashini' | 'googleCloud' | 'azureSpeech';
  requestId?: string;
}): Promise<SpeechTranscribeResult> {
  const baseMime = input.mimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(baseMime)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'UNSUPPORTED_AUDIO_MIME',
      error: 'Unsupported audio MIME type. Use WebM, WAV, MP3, OGG, or MP4.',
    };
  }

  const configured = getSpeechProviderConfiguredMap();
  const entry = getLanguageSpeechMatrixEntry(input.lang);

  const selectedProvider =
    input.provider && input.provider !== 'auto'
      ? configured[input.provider]
        ? input.provider
        : null
      : resolvePreferredServerProvider(input.lang, 'stt', configured);

  if (!selectedProvider || selectedProvider === 'elevenLabs') {
    const anyStt = configured.bhashini || configured.googleCloud || configured.azureSpeech;
    return {
      ok: false,
      statusCode: 503,
      code: anyStt ? 'SPEECH_LOCALE_UNSUPPORTED_BY_CONFIGURED_PROVIDERS' : 'SPEECH_PROVIDER_NOT_CONFIGURED',
      error: anyStt
        ? `No configured server STT provider supports ${entry.englishLabel} (${entry.code}).`
        : 'External STT provider credentials are not configured on this server. Browser Web Speech API remains active at ₹0 cost.',
    };
  }

  const providerCap = entry[selectedProvider];
  if (providerCap.stt === 'UNSUPPORTED' || !providerCap.sttLocale) {
    return {
      ok: false,
      statusCode: 422,
      code: 'SPEECH_LOCALE_UNSUPPORTED',
      provider: selectedProvider,
      error: `${selectedProvider} does not support STT for ${entry.englishLabel} (${entry.code}).`,
    };
  }

  try {
    if (selectedProvider === 'bhashini') {
      const apiKey = process.env.BHASHINI_API_KEY!.trim();
      const pipelineId = process.env.BHASHINI_PIPELINE_ID!.trim();
      const endpoint = (
        process.env.BHASHINI_INFERENCE_URL?.trim() ||
        'https://dhruva-api.bhashini.gov.in/services/inference/pipeline'
      );
      if (!isSafeBhashiniEndpoint(endpoint)) {
        return {
          ok: false,
          statusCode: 503,
          code: 'SPEECH_ENDPOINT_INVALID',
          error: 'Configured Bhashini inference endpoint is invalid.',
        };
      }
      const audioFormat = baseMime.includes('wav')
        ? 'wav'
        : baseMime.includes('mp3') || baseMime.includes('mpeg')
          ? 'mp3'
          : baseMime.includes('ogg')
            ? 'ogg'
            : 'webm';
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: apiKey,
        },
        body: JSON.stringify({
          pipelineTasks: [
            {
              taskType: 'asr',
              config: {
                language: { sourceLanguage: providerCap.sttLocale },
                pipelineId,
                audioFormat,
                samplingRate: 16000,
              },
            },
          ],
          inputData: { audio: [{ audioContent: input.audioBase64 }] },
        }),
      });
      if (!res.ok) {
        logSecurityEvent({
          level: 'WARN',
          code: 'SPEECH_STT_UPSTREAM_ERROR',
          requestId: input.requestId,
          meta: { provider: 'bhashini', status: res.status },
        });
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_UPSTREAM_ERROR',
          provider: 'bhashini',
          error: `Bhashini ASR request failed (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as {
        pipelineResponse?: Array<{ output?: Array<{ source?: string }> }>;
      };
      return {
        ok: true,
        statusCode: 200,
        code: 'OK',
        provider: 'bhashini',
        locale: providerCap.sttLocale,
        transcript: (data.pipelineResponse?.[0]?.output?.[0]?.source || '').trim(),
      };
    }

    if (selectedProvider === 'googleCloud') {
      const apiKey = process.env.GOOGLE_CLOUD_SPEECH_API_KEY!.trim();
      const encoding = baseMime.includes('webm')
        ? 'WEBM_OPUS'
        : baseMime.includes('ogg')
          ? 'OGG_OPUS'
          : baseMime.includes('wav')
            ? 'LINEAR16'
            : 'ENCODING_UNSPECIFIED';
      const url = `https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: {
            encoding,
            languageCode: providerCap.sttLocale,
            enableAutomaticPunctuation: true,
          },
          audio: { content: input.audioBase64 },
        }),
      });
      if (!res.ok) {
        logSecurityEvent({
          level: 'WARN',
          code: 'SPEECH_STT_UPSTREAM_ERROR',
          requestId: input.requestId,
          meta: { provider: 'googleCloud', status: res.status },
        });
        return {
          ok: false,
          statusCode: 502,
          code: 'SPEECH_UPSTREAM_ERROR',
          provider: 'googleCloud',
          error: `Google Cloud STT request failed (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as {
        results?: Array<{ alternatives?: Array<{ transcript?: string }> }>;
      };
      const transcript = (data.results || [])
        .map((r) => r.alternatives?.[0]?.transcript || '')
        .join(' ')
        .trim();
      return {
        ok: true,
        statusCode: 200,
        code: 'OK',
        provider: 'googleCloud',
        locale: providerCap.sttLocale,
        transcript,
      };
    }

    // Azure AI Speech short-audio REST API
    const key = process.env.AZURE_SPEECH_KEY!.trim();
    const region = normalizeAzureRegion(process.env.AZURE_SPEECH_REGION || '');
    if (!region) {
      return {
        ok: false,
        statusCode: 503,
        code: 'SPEECH_ENDPOINT_INVALID',
        error: 'Configured Azure Speech region is invalid.',
      };
    }
    const url = `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${encodeURIComponent(providerCap.sttLocale)}`;
    const audioBuf = Buffer.from(input.audioBase64, 'base64');
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': baseMime,
      },
      body: audioBuf,
    });
    if (!res.ok) {
      logSecurityEvent({
        level: 'WARN',
        code: 'SPEECH_STT_UPSTREAM_ERROR',
        requestId: input.requestId,
        meta: { provider: 'azureSpeech', status: res.status },
      });
      return {
        ok: false,
        statusCode: 502,
        code: 'SPEECH_UPSTREAM_ERROR',
        provider: 'azureSpeech',
        error: `Azure Speech STT request failed (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as { DisplayText?: string };
    return {
      ok: true,
      statusCode: 200,
      code: 'OK',
      provider: 'azureSpeech',
      locale: providerCap.sttLocale,
      transcript: (data.DisplayText || '').trim(),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      statusCode: isAbort ? 504 : 502,
      code: isAbort ? 'SPEECH_UPSTREAM_TIMEOUT' : 'SPEECH_UPSTREAM_NETWORK_ERROR',
      provider: selectedProvider,
      error: isAbort
        ? 'External STT provider timed out.'
        : 'Could not reach external STT provider.',
    };
  }
}
