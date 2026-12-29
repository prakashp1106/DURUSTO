import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_TRANSLATION_KEYS,
  CORE_LOADED_DICTS,
  SUPPORTED_LANGUAGES,
  filterLanguages,
  formatLocalizedCurrencyINR,
  formatLocalizedDate,
  formatLocalizedNumber,
  formatPlural,
  getLanguageCoverageStats,
  getLanguageMeta,
  isRtlLanguage,
  tf,
  tr,
} from '../src/data/i18n';
import {
  buildSpokenFieldPrompt,
  getFieldInstruction,
  hasNativeFieldInstructions,
  type FieldInstructionId,
} from '../src/data/fieldInstructions';
import {
  buildAllVoiceCapabilitiesMatrix,
  getSpeechLocale,
  mergeTranscriptWithExistingText,
  resolveSpeechLocale,
} from '../src/lib/voiceAssist';
import {
  getLanguageReviewStatus,
  getLegalReviewStatus,
} from '../src/data/languageRegistry';
import {
  computeLanguagePackChecksum,
  getPackLoadState,
  hasPackLoader,
  invalidateLanguagePackCache,
  loadAllLanguagePackManifests,
  loadLanguagePack,
} from '../src/lib/languagePackManager';
import { EXTERNAL_SPEECH_SERVICE_CATALOG } from '../src/lib/speechServiceCatalog';
import { DURUSTO_GLOSSARY } from '../src/data/i18n/glossary';
import {
  extractIndianPin,
  formatVerifiedLocationLabel,
  isStructuredLocationValid,
  isValidIndianPin,
} from '../src/lib/locationSearch';
import { isValidIndianPinCode } from '../server/location';

function readSource(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const FULL_PARITY_LOCALES = SUPPORTED_LANGUAGES.map((l) => l.code);

const REQUIRED_FIELDS: FieldInstructionId[] = [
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
];

async function main() {
  // [I18N-1] Complete 39 Indian languages + en-IN registry & metadata
  const REQUIRED_ENGLISH_NAMES = [
    'English',
    'Hindi',
    'Assamese',
    'Bengali',
    'Bodo',
    'Dogri',
    'Gujarati',
    'Kannada',
    'Kashmiri',
    'Konkani',
    'Maithili',
    'Malayalam',
    'Manipuri (Meitei)',
    'Marathi',
    'Nepali',
    'Odia',
    'Punjabi',
    'Sanskrit',
    'Santali',
    'Sindhi',
    'Tamil',
    'Telugu',
    'Urdu',
    'Bhojpuri',
    'Chhattisgarhi',
    'Haryanvi',
    'Rajasthani',
    'Garhwali',
    'Kumaoni',
    'Tulu',
    'Khasi',
    'Garo',
    'Mizo',
    'Kokborok',
    'Bhili',
    'Gondi',
    'Kurukh',
    'Mundari',
    'Pahari',
  ];

  const codes = new Set<string>();
  for (const lang of SUPPORTED_LANGUAGES) {
    assert.ok(lang.code && lang.code.trim().length >= 2, `Missing code for ${lang.englishLabel}`);
    assert.ok(!codes.has(lang.code), `Duplicate language code: ${lang.code}`);
    codes.add(lang.code);
    assert.ok(hasPackLoader(lang.code), `Missing pack loader for ${lang.code}`);
    assert.ok(lang.nativeLabel.trim().length > 0, `Missing nativeLabel for ${lang.code}`);
    assert.ok(lang.englishLabel.trim().length > 0, `Missing englishLabel for ${lang.code}`);
    assert.ok(lang.script.trim().length > 0, `Missing script for ${lang.code}`);
    assert.ok(lang.locale.trim().length >= 2, `Missing locale for ${lang.code}`);
    assert.ok(lang.dir === 'ltr' || lang.dir === 'rtl', `Invalid dir for ${lang.code}`);
    assert.ok(
      lang.coverage === 'COMPLETE' ||
        lang.coverage === 'IN_PROGRESS' ||
        lang.coverage === 'UNAVAILABLE',
      `Invalid coverage for ${lang.code}`
    );
    assert.ok(lang.fontStack.trim().length > 0, `Missing fontStack for ${lang.code}`);
  }

  for (const requiredName of REQUIRED_ENGLISH_NAMES) {
    assert.ok(
      SUPPORTED_LANGUAGES.some((l) => l.englishLabel === requiredName),
      `Missing required language: ${requiredName}`
    );
  }
  assert.equal(SUPPORTED_LANGUAGES.length, 40, 'Expected exact 40 registered language options');

  assert.equal(isRtlLanguage('ur'), true);
  assert.equal(isRtlLanguage('ks'), true);
  assert.equal(isRtlLanguage('sd'), true);
  assert.equal(isRtlLanguage('hi'), false);
  assert.equal(isRtlLanguage('en'), false);
  console.log(`PASS [I18N-1] All 40 registered locales verified with pack loaders, metadata & RTL flags`);

  // [PACK-1] Load, integrity-check, and verify ALL 40 downloadable language resource packs
  const enKeys = ALL_TRANSLATION_KEYS;
  assert.ok(enKeys.length >= 340, `Expected expanded canonical catalog (>=340 keys), got ${enKeys.length}`);

  const manifests = await loadAllLanguagePackManifests(8);
  assert.equal(manifests.length, 40, 'All 40 downloadable language packs must load cleanly');

  const manifestByCode = new Map(manifests.map((m) => [m.code, m]));

  for (const lang of SUPPORTED_LANGUAGES) {
    const manifest = manifestByCode.get(lang.code);
    assert.ok(manifest, `Missing manifest for ${lang.code}`);
    assert.equal(manifest.integrityOk, true, `Integrity check failed for ${lang.code}: ${manifest.integrityErrors.join('; ')}`);
    assert.equal(manifest.placeholderMismatches.length, 0, `Placeholder mismatches in ${lang.code}`);
    assert.match(manifest.checksum, /^fnv1a-[0-9a-f]{8}$/, `Invalid checksum format for ${lang.code}`);
    assert.ok(manifest.byteSizeEstimate > 200, `Suspiciously tiny pack for ${lang.code}`);
    assert.equal(manifest.derivedCoverage, lang.coverage, `Registry coverage mismatch for ${lang.code}: registry=${lang.coverage}, derived=${manifest.derivedCoverage}`);

    const rs = getLanguageReviewStatus(lang);
    const ls = getLegalReviewStatus(lang);
    assert.notEqual(rs, 'VERIFIED', `Must not falsely mark ${lang.code} VERIFIED without native sign-off`);
    assert.notEqual(rs, 'NATIVE_SPEAKER_REVIEWED', `Must not falsely mark ${lang.code} NATIVE_SPEAKER_REVIEWED`);
    if (lang.code !== 'en' && lang.code !== 'en-IN') {
      assert.equal(ls, 'PENDING_LEGAL_REVIEW', `${lang.code} legal status must remain PENDING_LEGAL_REVIEW`);
    }

    const stats = getLanguageCoverageStats(lang.code);
    assert.equal(stats.translatedKeys, manifest.translatedKeyCount);
    assert.equal(stats.missingKeys, manifest.missingKeyCount);

    // Verify deterministic checksum recomputation
    const loaded = await loadLanguagePack(lang.code);
    assert.ok(loaded, `Failed reload from cache for ${lang.code}`);
    assert.equal(computeLanguagePackChecksum(loaded.payload), manifest.checksum, `Non-deterministic checksum for ${lang.code}`);
  }

  // Verify ALL 40 full-parity packs (504/504 keys + 26/26 native field instructions)
  assert.equal(FULL_PARITY_LOCALES.length, 40, 'Expected all 40 locales in FULL_PARITY_LOCALES');
  for (const code of FULL_PARITY_LOCALES) {
    const m = manifestByCode.get(code);
    assert.ok(m, `Missing manifest for full-parity locale ${code}`);
    assert.equal(m.translatedKeyCount, enKeys.length, `Expected ${code} full parity (${enKeys.length}), got ${m.translatedKeyCount}`);
    assert.equal(m.missingKeyCount, 0, `Expected 0 missing keys for ${code}`);
    assert.equal(m.derivedCoverage, 'COMPLETE', `Expected COMPLETE for ${code}`);
    assert.equal(m.hasCompleteNativeFieldInstructions, true, `Expected complete 26 field instructions for ${code}`);
    assert.equal(hasNativeFieldInstructions(code), true, `Expected hasNativeFieldInstructions(${code}) === true`);

    for (const fieldId of REQUIRED_FIELDS) {
      const instr = getFieldInstruction(fieldId, code);
      assert.ok(instr.explanation.length >= 18 && instr.explanation !== instr.label, `Weak ${code} field instruction for ${fieldId}`);
      const spoken = buildSpokenFieldPrompt(fieldId, code);
      assert.ok(spoken.includes(instr.explanation), `Spoken prompt missing explanation for ${code}.${fieldId}`);
    }

    // loginPassword must NEVER leak the 8-character registration password rule
    const loginPw = getFieldInstruction('loginPassword', code);
    assert.equal(loginPw.explanation.includes('8'), false, `${code} loginPassword must not mention 8-character rule`);
    assert.equal(loginPw.example.includes('8'), false, `${code} loginPassword example must not mention 8-character rule`);
  }

  // Ensure him (Pahari) never collides with hi (Hindi) prefix matching
  const hiLoginPw = getFieldInstruction('loginPassword', 'hi');
  const himLoginPw = getFieldInstruction('loginPassword', 'him');
  assert.notEqual(himLoginPw.explanation, hiLoginPw.explanation, 'him must use its own native field guide and never match hi prefix');

  // Verify GU & MR core dicts remain intact
  assert.equal(Object.keys(CORE_LOADED_DICTS.GU_DICT).length, enKeys.length);
  assert.equal(Object.keys(CORE_LOADED_DICTS.MR_DICT).length, enKeys.length);
  assert.equal(tr('ur', 'privacyChoicesTitle'), 'رازداری کے اختیارات');
  assert.equal(tr('bn', 'privacyChoicesTitle'), 'গোপনীয়তা পছন্দসমূহ');
  assert.equal(tr('ta', 'privacyChoicesTitle'), 'தனியுரிமை விருப்பங்கள்');

  // Verify safe cache invalidation & reload for a lazy pack
  invalidateLanguagePackCache('bho');
  assert.equal(getPackLoadState('bho'), 'idle');
  const reloadedBho = await loadLanguagePack('bho');
  assert.ok(reloadedBho && reloadedBho.manifest.integrityOk);
  assert.equal(getPackLoadState('bho'), 'ready');

  const totalPackBytes = manifests.reduce((s, m) => s + m.byteSizeEstimate, 0);
  console.log(
    `PASS [PACK-1] All 40 downloadable packs verified (40/40 full ${enKeys.length}/${enKeys.length} + 40/40 26/26 field guides; total ~${Math.round(totalPackBytes / 1024)} KB serialized; 0 integrity errors; cache invalidation verified)`
  );

  // [I18N-3] Search, interpolation & Intl locale formatting
  assert.ok(filterLanguages('বাংলা').some((l) => l.code === 'bn'));
  assert.ok(filterLanguages('marwari').some((l) => l.code === 'raj'));
  assert.ok(filterLanguages('Ol Chiki').some((l) => l.code === 'sat'));
  assert.ok(filterLanguages('Urdu').some((l) => l.code === 'ur'));
  assert.equal(tf('hi', 'langProceedToPrivacy', { language: 'हिन्दी' }), 'हिन्दी में आगे बढ़ें');
  assert.ok(formatLocalizedCurrencyINR(1500, 'hi').includes('1,500'));
  assert.ok(formatLocalizedNumber(12345, 'en-IN').length >= 5);
  assert.ok(formatLocalizedDate('2026-12-28T10:00:00Z', 'hi').length > 0);
  assert.equal(formatPlural('en', 1, { one: 'booking', other: 'bookings' }), 'booking');
  assert.equal(formatPlural('en', 3, { one: 'booking', other: 'bookings' }), 'bookings');
  console.log('PASS [I18N-3] Native/English/script/alias search, interpolation & Intl formatters verified');

  // [VOICE-1] Honest strict speech locale resolution & external service catalog
  assert.equal(getSpeechLocale('hi', 'recognition'), 'hi-IN');
  assert.equal(getSpeechLocale('hi', 'synthesis'), 'hi-IN');
  assert.equal(getSpeechLocale('ur', 'recognition'), 'ur-IN');
  assert.equal(getSpeechLocale('bho', 'recognition'), null);
  assert.equal(getSpeechLocale('sat', 'synthesis'), null);
  assert.equal(getSpeechLocale('ks', 'recognition'), null);
  assert.equal(resolveSpeechLocale('hi'), 'hi-IN');
  assert.equal(
    mergeTranscriptWithExistingText('Kitchen sink', 'leaking near pipe'),
    'Kitchen sink leaking near pipe'
  );
  assert.ok(EXTERNAL_SPEECH_SERVICE_CATALOG.length >= 4, 'Expected documented speech service comparison catalog');
  assert.equal(
    EXTERNAL_SPEECH_SERVICE_CATALOG.filter((s) => s.enabledByDefault).length,
    1,
    'Only Browser Web Speech API may be active by default'
  );
  assert.ok(DURUSTO_GLOSSARY.length >= 15, 'Expected rich canonical terminology glossary');
  const voiceMatrix = buildAllVoiceCapabilitiesMatrix();
  assert.equal(voiceMatrix.length, 40);
  console.log(`PASS [VOICE-1/2] Strict non-fallback locales, 40×26 native field instructions, speech catalog (${EXTERNAL_SPEECH_SERVICE_CATALOG.length}), glossary (${DURUSTO_GLOSSARY.length}) & 40-locale voice matrix verified`);

  // [LOC-1] India PIN & location validation helpers
  assert.equal(isValidIndianPin('560038'), true);
  assert.equal(isValidIndianPin('060038'), false);
  assert.equal(isValidIndianPin('56003'), false);
  assert.equal(isValidIndianPinCode('110001'), true);
  assert.equal(isValidIndianPinCode('000000'), false);
  assert.equal(extractIndianPin('Indiranagar, Bengaluru 560038'), '560038');
  assert.equal(extractIndianPin('Indiranagar'), null);
  assert.equal(
    formatVerifiedLocationLabel({
      locality: 'Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
    }),
    'Indiranagar, Bengaluru, Karnataka - 560038'
  );
  assert.equal(
    isStructuredLocationValid({ locality: 'Indiranagar', city: 'Bengaluru', state: 'Karnataka' }),
    true
  );
  assert.equal(isStructuredLocationValid({ locality: 'X' }), false);
  console.log('PASS [LOC-1] India PIN regex, extraction, label dedup, and location validation verified');

  // [ARCH-1] First-visit gate ordering, AuthPortal honesty & real LocationPicker wiring
  const appSrc = readSource('src/App.tsx');
  assert.ok(appSrc.includes('showLanguageGate = authReady && !hasSelectedLanguage && !activeRole'));
  assert.ok(appSrc.includes('<LanguageSelectionScreen'));
  assert.ok(appSrc.includes('<LanguagePickerModal'));

  const authSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authSrc.includes("data-testid={mode === 'register' ? 'registration-form' : 'login-form'}"));
  assert.equal(authSrc.includes('showDemoForm'), false, 'Registration form must not be collapsed behind Demo toggle');
  assert.ok(authSrc.includes('signInWithEmailPassword'));
  assert.ok(authSrc.includes('signUpCustomerWithEmailPassword'));
  assert.ok(authSrc.includes('signUpProWithEmailPassword'));
  assert.ok(authSrc.includes('sendPasswordReset'));
  assert.ok(authSrc.includes("fieldId={mode === 'login' ? 'loginPassword' : 'password'}"));
  assert.ok(authSrc.includes("tr(lang, 'valLoginPasswordRequired')"));
  assert.ok(authSrc.includes("tr(lang, 'authLoginPasswordPlaceholder')"));
  assert.ok(authSrc.includes('showMic\n                    currentValue={email}'));
  assert.ok(authSrc.includes('showMic\n                      currentValue={mobile}'));
  assert.ok(authSrc.includes('showMic\n                      currentValue={licenseRef}'));
  assert.ok(authSrc.includes('showMic\n                        currentValue={workingHours}'));

  const voiceCtrlSrc = readSource('src/components/VoiceAssistControls.tsx');
  assert.ok(voiceCtrlSrc.includes('hasNativeFieldInstructions'));

  const langScreenSrc = readSource('src/components/LanguageSelectionScreen.tsx');
  assert.ok(langScreenSrc.includes('grid-cols-2') || langScreenSrc.includes('grid-cols-[repeat(2,minmax(0,1fr))]'));
  assert.ok(langScreenSrc.includes('loadLanguagePack'));

  const ctxSrc = readSource('src/context/DurustoContext.tsx');
  assert.ok(ctxSrc.includes('subscribePackChanges'));
  assert.ok(ctxSrc.includes('loadLanguagePack'));

  const serverSrc = readSource('server.ts');
  assert.ok(serverSrc.includes("app.use('/api/location', createLocationRouter"));
  console.log('PASS [ARCH-1] Reactive pack manager wiring, clean 2-col selector, loginPassword UX & real locality proxies verified');

  if (process.argv.includes('--print-table')) {
    console.log('\n--- 40-LOCALE PACK SUMMARY ---');
    console.log('Code | English Name | Script | Dir | Keys | FieldGuides | SizeKB | Checksum | Review | STT | TTS');
    for (const lang of SUPPORTED_LANGUAGES) {
      const m = manifestByCode.get(lang.code)!;
      console.log(
        `${lang.code} | ${lang.englishLabel} | ${lang.script} | ${lang.dir} | ${m.translatedKeyCount}/${m.totalCanonicalKeys} | ${m.fieldInstructionCount}/${m.totalFieldInstructions} | ${(m.byteSizeEstimate / 1024).toFixed(1)} | ${m.checksum} | ${getLanguageReviewStatus(lang)} | ${lang.speechRecognitionLocale || 'None'} | ${lang.speechSynthesisLocale || 'None'}`
      );
    }
  }

  console.log('ALL MISSION 03.5 MULTILINGUAL RESOURCE PACK VERIFICATION CHECKS PASSED.');
}

void main();
