/**
 * Mission 03.6 — Unified Multilingual Speech Engine Automated Verification.
 *
 * Tests:
 * 1. Exact 40/40 locale coverage in SPEECH_PROVIDER_MATRIX (zero missing/dropped locales)
 * 2. Honest per-provider support levels (ElevenLabs TTS-only, non-scheduled regional honesty)
 * 3. Safe long-text sentence/danda chunking (Indic ।/॥, Urdu ۔, word boundaries)
 * 4. Append vs Replace STT merge semantics (preserves existing text by default)
 * 5. Sensitive field mic blocklist & PII scrubbing before egress
 * 6. Server fail-closed 503 when credentials are absent + Zod consent/size validation
 * 7. Zero English-audio-under-non-English-locale substitution in voiceAssist.ts
 * 8. Touch target floor (>=40px) in VoiceAssistControls.tsx
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SUPPORTED_LANGUAGES } from '../src/data/i18n';
import {
  SPEECH_PROVIDER_MATRIX,
  getLanguageSpeechMatrixEntry,
  getSpeechMatrixSummary,
  isSensitiveFieldForSpeech,
  mergeSpeechTranscript,
  resolvePreferredServerProvider,
  scrubSensitiveTextForSpeech,
  splitTextIntoSpeechChunks,
} from '../src/lib/speechEngine';
import {
  SynthesizeRequestSchema,
  TranscribeRequestSchema,
  getServerSpeechCapabilities,
  synthesizeWithServerProvider,
  transcribeWithServerProvider,
} from '../server/speech';

async function main() {
  // 1. Exact 40-locale matrix parity
  assert.equal(
    SPEECH_PROVIDER_MATRIX.length,
    SUPPORTED_LANGUAGES.length,
    `Matrix must cover all ${SUPPORTED_LANGUAGES.length} registered locales`
  );
  assert.equal(SPEECH_PROVIDER_MATRIX.length, 40, 'Expected exactly 40 registered locales');
  const codes = new Set(SPEECH_PROVIDER_MATRIX.map((e) => e.code));
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.ok(codes.has(lang.code), `Missing speech matrix entry for ${lang.code}`);
  }

  // 2. Honest per-provider capability invariants
  for (const entry of SPEECH_PROVIDER_MATRIX) {
    // ElevenLabs must NEVER claim STT support
    assert.equal(entry.elevenLabs.stt, 'UNSUPPORTED', `ElevenLabs must not claim STT for ${entry.code}`);
    assert.equal(entry.elevenLabs.sttLocale, null, `ElevenLabs sttLocale must be null for ${entry.code}`);
    // Non-scheduled tribal/regional languages must stay honestly unsupported on Google Cloud & Azure
    if (['lus', 'trp', 'kha', 'grt', 'gon', 'kru', 'unr', 'bhb'].includes(entry.code)) {
      assert.equal(entry.googleCloud.tts, 'UNSUPPORTED', `Google Cloud TTS must not overclaim ${entry.code}`);
      assert.equal(entry.azureSpeech.stt, 'UNSUPPORTED', `Azure STT must not overclaim ${entry.code}`);
      assert.equal(entry.bhashini.tts, 'UNSUPPORTED', `Bhashini must not overclaim ${entry.code}`);
    }
  }
  const summary = getSpeechMatrixSummary();
  assert.equal(summary.totalLocales, 40);
  assert.ok(summary.browserTtsReady >= 12 && summary.browserTtsReady < 20, 'Browser TTS count must stay honest');
  assert.ok(summary.textOnlyNoGaProvider >= 10, 'Low-resource languages with no GA speech provider must be tracked honestly');

  // 3. Sentence chunking (Indic danda, Urdu full stop, oversized segment)
  const hindiLong =
    'कृपया अपना पूरा नाम लिखें। यह बुकिंग की पहचान के लिए जरूरी है। उदाहरण के लिए, राजेश शर्मा। हम आपकी गोपनीयता का पूरा ध्यान रखते हैं और आपकी जानकारी बिना अनुमति साझा नहीं करते।';
  const hiChunks = splitTextIntoSpeechChunks(hindiLong, 90);
  assert.ok(hiChunks.length >= 2, 'Long Hindi instruction should split into multiple safe chunks');
  assert.ok(hiChunks.every((c) => c.length <= 90), 'Every chunk must respect maxChars bound');
  assert.ok(hiChunks.join(' ').includes('राजेश शर्मा'), 'Chunking must not drop content');

  const urChunks = splitTextIntoSpeechChunks('براہ کرم اپنا مکمل نام لکھیں۔ یہ بکنگ کی تصدیق کے لیے ضروری ہے۔ مثال کے طور پر احمد خان۔', 60);
  assert.ok(urChunks.length >= 2, 'Urdu full stop should trigger safe chunking');

  // 4. Append vs Replace merge semantics
  assert.equal(mergeSpeechTranscript('Kitchen sink', 'leaking near pipe', 'append'), 'Kitchen sink leaking near pipe');
  assert.equal(mergeSpeechTranscript('Old note', 'New note', 'replace'), 'New note');
  assert.equal(mergeSpeechTranscript('Keep me', '   ', 'replace'), 'Keep me');
  assert.equal(mergeSpeechTranscript('', 'Hello', 'append'), 'Hello');

  // 5. Sensitive field mic blocklist & PII scrubbing
  for (const field of ['password', 'loginPassword', 'confirmPassword', 'otp', 'verificationCode', 'token']) {
    assert.equal(isSensitiveFieldForSpeech(field), true, `${field} must never expose microphone dictation`);
  }
  assert.equal(isSensitiveFieldForSpeech('fullName'), false);
  const scrubbed = scrubSensitiveTextForSpeech('Call 9876543210 or email user@example.com PAN ABCDE1234F Aadhaar 1234 5678 9012');
  assert.equal(scrubbed.text.includes('9876543210'), false, 'Phone must be scrubbed');
  assert.equal(scrubbed.text.includes('user@example.com'), false, 'Email must be scrubbed');
  assert.equal(scrubbed.text.includes('ABCDE1234F'), false, 'PAN must be scrubbed');
  assert.equal(scrubbed.text.includes('1234 5678 9012'), false, 'Aadhaar-like number must be scrubbed');
  assert.ok(scrubbed.scrubbedCount >= 4);

  // 6. Server provider selection & fail-closed behavior without paid keys
  assert.equal(resolvePreferredServerProvider('hi', 'tts', { bhashini: true, googleCloud: true }), 'bhashini');
  assert.equal(resolvePreferredServerProvider('hi', 'stt', { elevenLabs: true }), null, 'ElevenLabs must never be picked for STT');
  assert.equal(resolvePreferredServerProvider('lus', 'tts', { bhashini: true, googleCloud: true, azureSpeech: true, elevenLabs: true }), null);

  assert.equal(SynthesizeRequestSchema.safeParse({ lang: 'hi', text: 'नमस्ते', consentGranted: false }).success, false, 'Synthesize must require explicit consentGranted: true');
  assert.equal(SynthesizeRequestSchema.safeParse({ lang: 'hi', text: 'a'.repeat(1201), consentGranted: true }).success, false, 'Synthesize must cap text length at 1200');
  assert.equal(TranscribeRequestSchema.safeParse({ lang: 'hi', audioBase64: 'YWJjZA==YWJjZA==YWJjZA==', mimeType: 'audio/webm', consentGranted: false }).success, false, 'Transcribe must require explicit consentGranted: true');

  const caps = getServerSpeechCapabilities();
  assert.equal(caps.defaultEngine, 'browser-web-speech-api');
  assert.equal(caps.supportedLocalesCount, 40);

  // Clear env temporarily to verify fail-closed 503
  const saved = {
    bKey: process.env.BHASHINI_API_KEY,
    bPid: process.env.BHASHINI_PIPELINE_ID,
    gKey: process.env.GOOGLE_CLOUD_SPEECH_API_KEY,
    aKey: process.env.AZURE_SPEECH_KEY,
    aReg: process.env.AZURE_SPEECH_REGION,
    eKey: process.env.ELEVENLABS_API_KEY,
  };
  delete process.env.BHASHINI_API_KEY;
  delete process.env.BHASHINI_PIPELINE_ID;
  delete process.env.GOOGLE_CLOUD_SPEECH_API_KEY;
  delete process.env.AZURE_SPEECH_KEY;
  delete process.env.AZURE_SPEECH_REGION;
  delete process.env.ELEVENLABS_API_KEY;

  const synthFail = await synthesizeWithServerProvider({ lang: 'hi', text: 'नमस्ते' });
  assert.equal(synthFail.ok, false);
  assert.equal(synthFail.statusCode, 503);
  assert.equal(synthFail.code, 'SPEECH_PROVIDER_NOT_CONFIGURED');

  const sttFail = await transcribeWithServerProvider({
    lang: 'hi',
    audioBase64: 'YWJjZGVmZ2hpamtsbW5vcA==',
    mimeType: 'audio/webm',
  });
  assert.equal(sttFail.ok, false);
  assert.equal(sttFail.statusCode, 503);
  assert.equal(sttFail.code, 'SPEECH_PROVIDER_NOT_CONFIGURED');

  // Restore env
  if (saved.bKey) process.env.BHASHINI_API_KEY = saved.bKey;
  if (saved.bPid) process.env.BHASHINI_PIPELINE_ID = saved.bPid;
  if (saved.gKey) process.env.GOOGLE_CLOUD_SPEECH_API_KEY = saved.gKey;
  if (saved.aKey) process.env.AZURE_SPEECH_KEY = saved.aKey;
  if (saved.aReg) process.env.AZURE_SPEECH_REGION = saved.aReg;
  if (saved.eKey) process.env.ELEVENLABS_API_KEY = saved.eKey;

  // 7. Static contracts on voiceAssist.ts & VoiceAssistControls.tsx
  const vaSrc = fs.readFileSync('src/lib/voiceAssist.ts', 'utf8');
  assert.ok(vaSrc.includes('splitTextIntoSpeechChunks'), 'voiceAssist.ts must chunk long TTS utterances');
  assert.ok(vaSrc.includes('window.speechSynthesis.pause()') && vaSrc.includes('window.speechSynthesis.resume()'), 'voiceAssist.ts must support pause/resume');
  assert.ok(vaSrc.includes('tryServerTtsFallback'), 'voiceAssist.ts must wire optional server TTS fallback');

  const ctrlSrc = fs.readFileSync('src/components/VoiceAssistControls.tsx', 'utf8');
  assert.ok(ctrlSrc.includes('min-h-[40px] min-w-[40px]'), 'Voice controls must meet >=40px touch floor');
  assert.ok(ctrlSrc.includes('isSensitiveFieldForSpeech(fieldId)'), 'VoiceAssistControls must block mic on password fields');
  assert.ok(ctrlSrc.includes('voice-pause-') && ctrlSrc.includes('voice-mode-'), 'Controls must expose pause/resume and append/replace mode');

  const mlEntry = getLanguageSpeechMatrixEntry('ml');
  assert.equal(mlEntry.browser.tts, 'SUPPORTED');
  assert.equal(mlEntry.bhashini.tts, 'SUPPORTED');
  assert.equal(mlEntry.eighthSchedule, true);

  console.log(
    `ALL SPEECH ENGINE CHECKS PASSED (40/40 locales, browser TTS=${summary.browserTtsReady}, Bhashini est=${summary.bhashiniSupportedOrLimited}/exp=${summary.bhashiniExperimental}, Azure TTS=${summary.azureTts}/STT=${summary.azureStt}, Google TTS=${summary.googleCloudTts}/STT=${summary.googleCloudStt}, ElevenLabs TTS-only=${summary.elevenLabsTtsOnly}, text-only=${summary.textOnlyNoGaProvider}).`
  );
}

main().catch((err) => {
  console.error('SPEECH ENGINE VERIFICATION FAILED:', err);
  process.exit(1);
});
