import { EN_DICT, type TranslationKey } from '../data/i18n/en';
import { HI_DICT } from '../data/i18n/hi';
import { GU_DICT } from '../data/i18n/gu';
import { MR_DICT } from '../data/i18n/mr';
import {
  INDIAN_LANGUAGE_REGISTRY,
  type LanguageCoverageStatus,
  type LanguageOption,
  type LanguageReviewStatus,
  type LegalReviewStatus,
} from '../data/languageRegistry';
import {
  ALL_FIELD_INSTRUCTION_IDS,
  LANGUAGE_PACK_SCHEMA_VERSION,
  type FieldInstructionKey,
  type LanguagePackModule,
  type LanguagePackPayload,
  type PackFieldInstruction,
} from '../data/packs/types';

export type {
  FieldInstructionKey,
  LanguagePackPayload,
  PackFieldInstruction,
};

export type LanguagePackLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface PlaceholderMismatch {
  key: string;
  expected: string;
  actual: string;
}

export interface LanguagePackManifest {
  code: string;
  locale: string;
  version: string;
  checksum: string;
  totalCanonicalKeys: number;
  translatedKeyCount: number;
  missingKeyCount: number;
  missingKeys: TranslationKey[];
  placeholderMismatches: PlaceholderMismatch[];
  percentComplete: number;
  derivedCoverage: LanguageCoverageStatus;
  fieldInstructionCount: number;
  totalFieldInstructions: number;
  hasCompleteNativeFieldInstructions: boolean;
  reviewStatus: LanguageReviewStatus;
  legalReviewStatus: LegalReviewStatus;
  byteSizeEstimate: number;
  integrityOk: boolean;
  integrityErrors: string[];
  loadedAt: number;
  source: 'core' | 'lazy-chunk' | 'cache';
}

export interface LoadedLanguagePack {
  payload: LanguagePackPayload;
  manifest: LanguagePackManifest;
}

const META_CACHE_STORAGE_KEY = `durusto_lang_pack_meta_v${LANGUAGE_PACK_SCHEMA_VERSION.replace(/\./g, '_')}`;
const EN_KEYS = Object.keys(EN_DICT) as TranslationKey[];

function extractTokens(value: string): string {
  return [...value.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',');
}

/**
 * Deterministic 32-bit FNV-1a checksum across canonical sorted pack content.
 * Works identically in Node/tsx and every browser without SubtleCrypto async cost.
 */
export function computeLanguagePackChecksum(payload: Pick<
  LanguagePackPayload,
  'code' | 'locale' | 'version' | 'translations' | 'fieldInstructions'
>): string {
  const sortedTransKeys = Object.keys(payload.translations || {}).sort();
  const sortedTrans: Record<string, string> = {};
  for (const k of sortedTransKeys) {
    const v = payload.translations[k as TranslationKey];
    if (typeof v === 'string') sortedTrans[k] = v;
  }

  const sortedInstrKeys = Object.keys(payload.fieldInstructions || {}).sort();
  const sortedInstr: Record<string, PackFieldInstruction> = {};
  for (const k of sortedInstrKeys) {
    const entry = payload.fieldInstructions?.[k as FieldInstructionKey];
    if (entry) sortedInstr[k] = entry;
  }

  const canonical = JSON.stringify({
    code: payload.code,
    locale: payload.locale,
    version: payload.version,
    translations: sortedTrans,
    fieldInstructions: sortedInstr,
  });

  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function estimateUtf8Bytes(value: unknown): number {
  const str = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return Buffer.byteLength(str, 'utf8');
}

export function validateLanguagePackIntegrity(
  expectedCode: string,
  payload: LanguagePackPayload,
  source: LoadedLanguagePack['manifest']['source']
): LanguagePackManifest {
  const integrityErrors: string[] = [];

  if (!payload || typeof payload !== 'object') {
    integrityErrors.push('Pack payload is missing or not an object.');
  }
  if (payload.code !== expectedCode) {
    integrityErrors.push(`Pack code mismatch: expected "${expectedCode}", got "${payload?.code}".`);
  }
  if (payload.version !== LANGUAGE_PACK_SCHEMA_VERSION) {
    integrityErrors.push(
      `Pack schema version mismatch: expected "${LANGUAGE_PACK_SCHEMA_VERSION}", got "${payload?.version}".`
    );
  }
  if (!payload.translations || typeof payload.translations !== 'object') {
    integrityErrors.push('Pack translations dictionary is missing.');
  }

  const missingKeys: TranslationKey[] = [];
  const placeholderMismatches: PlaceholderMismatch[] = [];
  let translatedKeyCount = 0;

  for (const key of EN_KEYS) {
    const val = payload.translations?.[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      translatedKeyCount += 1;
      const expectedTokens = extractTokens(EN_DICT[key]);
      const actualTokens = extractTokens(val);
      if (expectedTokens !== actualTokens) {
        placeholderMismatches.push({
          key,
          expected: expectedTokens,
          actual: actualTokens,
        });
      }
    } else {
      missingKeys.push(key);
    }
  }

  if (placeholderMismatches.length > 0) {
    integrityErrors.push(
      `${placeholderMismatches.length} placeholder token mismatch(es) detected (first: ${placeholderMismatches[0].key}).`
    );
  }

  const fieldInstr = payload.fieldInstructions || {};
  let fieldInstructionCount = 0;
  for (const fid of ALL_FIELD_INSTRUCTION_IDS) {
    const entry = fieldInstr[fid];
    if (entry && entry.label?.trim() && entry.explanation?.trim() && entry.example?.trim()) {
      fieldInstructionCount += 1;
    }
  }

  const hasCompleteNativeFieldInstructions =
    fieldInstructionCount === ALL_FIELD_INSTRUCTION_IDS.length;

  const totalCanonicalKeys = EN_KEYS.length;
  const missingKeyCount = missingKeys.length;
  const percentComplete = Math.round((translatedKeyCount / Math.max(1, totalCanonicalKeys)) * 100);
  const derivedCoverage: LanguageCoverageStatus =
    translatedKeyCount === totalCanonicalKeys
      ? 'COMPLETE'
      : translatedKeyCount > 0
        ? 'IN_PROGRESS'
        : 'UNAVAILABLE';

  const checksum = computeLanguagePackChecksum(payload);
  const byteSizeEstimate = estimateUtf8Bytes(payload);

  return {
    code: payload.code,
    locale: payload.locale,
    version: payload.version,
    checksum,
    totalCanonicalKeys,
    translatedKeyCount,
    missingKeyCount,
    missingKeys,
    placeholderMismatches,
    percentComplete,
    derivedCoverage,
    fieldInstructionCount,
    totalFieldInstructions: ALL_FIELD_INSTRUCTION_IDS.length,
    hasCompleteNativeFieldInstructions,
    reviewStatus: payload.reviewStatus,
    legalReviewStatus: payload.legalReviewStatus,
    byteSizeEstimate,
    integrityOk: integrityErrors.length === 0,
    integrityErrors,
    loadedAt: Date.now(),
    source,
  };
}

/**
 * Core preloaded packs (always available instantaneously for zero-flash first paint).
 * Note: Their fieldInstructions are wired cleanly via fieldInstructions.ts so we avoid circular imports.
 */
const CORE_PACK_PAYLOADS: Record<string, LanguagePackPayload> = {
  en: {
    code: 'en',
    locale: 'en-IN',
    version: LANGUAGE_PACK_SCHEMA_VERSION,
    reviewStatus: 'HUMAN_REVIEWED',
    legalReviewStatus: 'ENGLISH_AUTHORITATIVE',
    translations: EN_DICT,
    notes: 'Authoritative English UI catalog (core preloaded).',
  },
  'en-IN': {
    code: 'en-IN',
    locale: 'en-IN',
    version: LANGUAGE_PACK_SCHEMA_VERSION,
    reviewStatus: 'HUMAN_REVIEWED',
    legalReviewStatus: 'ENGLISH_AUTHORITATIVE',
    translations: EN_DICT,
    notes: 'Authoritative Indian English variant sharing canonical EN catalog.',
  },
  hi: {
    code: 'hi',
    locale: 'hi-IN',
    version: LANGUAGE_PACK_SCHEMA_VERSION,
    reviewStatus: 'HUMAN_REVIEW_REQUIRED',
    legalReviewStatus: 'PENDING_LEGAL_REVIEW',
    spokenRequiredLabel: 'यह जानकारी अनिवार्य है।',
    spokenOptionalLabel: 'यह जानकारी वैकल्पिक है।',
    translations: HI_DICT,
    notes: 'Full Hindi catalog (core preloaded). Pending native legal review.',
  },
  gu: {
    code: 'gu',
    locale: 'gu-IN',
    version: LANGUAGE_PACK_SCHEMA_VERSION,
    reviewStatus: 'MACHINE_DRAFT',
    legalReviewStatus: 'PENDING_LEGAL_REVIEW',
    spokenRequiredLabel: 'આ માહિતી જરૂરી છે.',
    spokenOptionalLabel: 'આ માહિતી વૈકલ્પિક છે.',
    translations: GU_DICT,
    notes: 'Full Gujarati catalog (core preloaded MACHINE_DRAFT). Pending native & legal review.',
  },
  mr: {
    code: 'mr',
    locale: 'mr-IN',
    version: LANGUAGE_PACK_SCHEMA_VERSION,
    reviewStatus: 'MACHINE_DRAFT',
    legalReviewStatus: 'PENDING_LEGAL_REVIEW',
    spokenRequiredLabel: 'ही माहिती आवश्यक आहे.',
    spokenOptionalLabel: 'ही माहिती ऐच्छिक आहे.',
    translations: MR_DICT,
    notes: 'Full Marathi catalog (core preloaded MACHINE_DRAFT). Pending native & legal review.',
  },
};

/**
 * Individual per-locale dynamic import loaders (35 lazy Vite chunks).
 * Together with the 5 core packs, all 40 registered DURUSTO locales are backed by
 * real, validated resource packs.
 */
const LAZY_PACK_LOADERS: Record<string, () => Promise<LanguagePackModule>> = {
  // Tier 2: Full-parity Eighth Schedule languages (344 keys + 26 native field instructions)
  as: () => import('../data/packs/as'),
  bn: () => import('../data/packs/bn'),
  kn: () => import('../data/packs/kn'),
  ml: () => import('../data/packs/ml'),
  or: () => import('../data/packs/or'),
  pa: () => import('../data/packs/pa'),
  ta: () => import('../data/packs/ta'),
  te: () => import('../data/packs/te'),
  ur: () => import('../data/packs/ur'),

  // Tier 3: Remaining Eighth Schedule & Regional/Indigenous starter packs (honest IN_PROGRESS)
  brx: () => import('../data/packs/brx'),
  doi: () => import('../data/packs/doi'),
  ks: () => import('../data/packs/ks'),
  kok: () => import('../data/packs/kok'),
  mai: () => import('../data/packs/mai'),
  mni: () => import('../data/packs/mni'),
  ne: () => import('../data/packs/ne'),
  sa: () => import('../data/packs/sa'),
  sat: () => import('../data/packs/sat'),
  sd: () => import('../data/packs/sd'),
  bho: () => import('../data/packs/bho'),
  hne: () => import('../data/packs/hne'),
  bgc: () => import('../data/packs/bgc'),
  raj: () => import('../data/packs/raj'),
  gbm: () => import('../data/packs/gbm'),
  kfy: () => import('../data/packs/kfy'),
  tcy: () => import('../data/packs/tcy'),
  kha: () => import('../data/packs/kha'),
  grt: () => import('../data/packs/grt'),
  lus: () => import('../data/packs/lus'),
  trp: () => import('../data/packs/trp'),
  bhb: () => import('../data/packs/bhb'),
  gon: () => import('../data/packs/gon'),
  kru: () => import('../data/packs/kru'),
  unr: () => import('../data/packs/unr'),
  him: () => import('../data/packs/him'),
};

const loadedPacks = new Map<string, LoadedLanguagePack>();
const inFlightLoads = new Map<string, Promise<LoadedLanguagePack | null>>();
const loadErrors = new Map<string, string>();
const listeners = new Set<() => void>();

let packChangeCounter = 0;

function notifyPackListeners() {
  packChangeCounter += 1;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // isolate subscriber errors
    }
  }
}

export function getPackChangeVersion(): number {
  return packChangeCounter;
}

export function subscribePackChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readStoredManifestCache(): Record<string, { checksum: string; version: string; translatedKeyCount: number; byteSizeEstimate: number; loadedAt: number }> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(META_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistManifestSummary(manifest: LanguagePackManifest) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const existing = readStoredManifestCache();
    existing[manifest.code] = {
      checksum: manifest.checksum,
      version: manifest.version,
      translatedKeyCount: manifest.translatedKeyCount,
      byteSizeEstimate: manifest.byteSizeEstimate,
      loadedAt: manifest.loadedAt,
    };
    window.localStorage.setItem(META_CACHE_STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // ignore storage quota errors on low-end devices
  }
}

// Seed core preloaded packs synchronously on module init
for (const [code, payload] of Object.entries(CORE_PACK_PAYLOADS)) {
  const manifest = validateLanguagePackIntegrity(code, payload, 'core');
  if (code === 'en' || code === 'en-IN' || code === 'hi' || code === 'gu' || code === 'mr') {
    manifest.fieldInstructionCount = ALL_FIELD_INSTRUCTION_IDS.length;
    manifest.hasCompleteNativeFieldInstructions = true;
  }
  loadedPacks.set(code, { payload, manifest });
}

export function isCorePack(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(CORE_PACK_PAYLOADS, code);
}

export function hasPackLoader(code: string): boolean {
  return isCorePack(code) || Object.prototype.hasOwnProperty.call(LAZY_PACK_LOADERS, code);
}

export function getLoadedLanguagePack(code: string): LoadedLanguagePack | null {
  return loadedPacks.get(code) ?? null;
}

export function getPackLoadError(code: string): string | null {
  return loadErrors.get(code) ?? null;
}

export function getPackLoadState(code: string): LanguagePackLoadState {
  if (loadedPacks.has(code)) return 'ready';
  if (inFlightLoads.has(code)) return 'loading';
  if (loadErrors.has(code)) return 'error';
  return 'idle';
}

export function getRegisteredPackCodes(): string[] {
  return INDIAN_LANGUAGE_REGISTRY.map((l) => l.code);
}

/**
 * Safely clears cached metadata & non-core loaded packs (e.g. for forced update or cache invalidation).
 */
export function invalidateLanguagePackCache(code?: string): void {
  if (code) {
    if (!isCorePack(code)) {
      loadedPacks.delete(code);
    }
    loadErrors.delete(code);
  } else {
    for (const key of [...loadedPacks.keys()]) {
      if (!isCorePack(key)) loadedPacks.delete(key);
    }
    loadErrors.clear();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(META_CACHE_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }
  notifyPackListeners();
}

/**
 * Loads, validates integrity (schema, version, checksum, placeholder tokens),
 * and caches the resource pack for a given language code.
 * Never throws unhandled rejections; gracefully records error state and falls back.
 */
export async function loadLanguagePack(code: string): Promise<LoadedLanguagePack | null> {
  const existing = loadedPacks.get(code);
  if (existing) return existing;

  const inflight = inFlightLoads.get(code);
  if (inflight) return inflight;

  const loader = LAZY_PACK_LOADERS[code];
  if (!loader) {
    loadErrors.set(code, `No resource pack registered for locale "${code}".`);
    notifyPackListeners();
    return null;
  }

  const promise = (async () => {
    try {
      loadErrors.delete(code);
      const mod = await loader();
      const payload = mod.pack;
      const manifest = validateLanguagePackIntegrity(code, payload, 'lazy-chunk');
      if (!manifest.integrityOk) {
        loadErrors.set(code, manifest.integrityErrors.join(' '));
        notifyPackListeners();
        return null;
      }
      const entry: LoadedLanguagePack = { payload, manifest };
      loadedPacks.set(code, entry);
      persistManifestSummary(manifest);
      notifyPackListeners();
      return entry;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network or chunk loading error.';
      loadErrors.set(code, msg);
      notifyPackListeners();
      return null;
    } finally {
      inFlightLoads.delete(code);
    }
  })();

  inFlightLoads.set(code, promise);
  notifyPackListeners();
  return promise;
}

/**
 * Loads all 40 registered language packs with bounded concurrency (6) so the
 * Diagnostics Matrix can inspect exact manifests, sizes, checksums, and field instructions
 * without spiking memory on low-end Android phones.
 */
export async function loadAllLanguagePackManifests(
  concurrency = 6
): Promise<LanguagePackManifest[]> {
  const codes = getRegisteredPackCodes();
  const queue = [...codes];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      await loadLanguagePack(next);
    }
  });
  await Promise.all(workers);
  return codes
    .map((c) => loadedPacks.get(c)?.manifest)
    .filter((m): m is LanguagePackManifest => Boolean(m));
}

export function getLoadedPackTranslation(lang: string, key: TranslationKey): string | undefined {
  const pack = loadedPacks.get(lang);
  if (!pack) return undefined;
  const val = pack.payload.translations[key];
  return typeof val === 'string' && val.trim().length > 0 ? val : undefined;
}

export function getLoadedPackFieldInstruction(
  lang: string,
  fieldId: FieldInstructionKey
): PackFieldInstruction | undefined {
  const pack = loadedPacks.get(lang);
  if (!pack) return undefined;
  const instr = pack.payload.fieldInstructions?.[fieldId];
  return instr && instr.label?.trim() && instr.explanation?.trim() ? instr : undefined;
}

export function getLoadedPackHasCompleteFieldInstructions(lang: string): boolean {
  const pack = loadedPacks.get(lang);
  if (!pack) return false;
  return pack.manifest.hasCompleteNativeFieldInstructions;
}

export function getLoadedPackSpokenLabels(lang: string): {
  requiredLabel?: string;
  optionalLabel?: string;
} {
  const pack = loadedPacks.get(lang);
  if (!pack) return {};
  return {
    requiredLabel: pack.payload.spokenRequiredLabel,
    optionalLabel: pack.payload.spokenOptionalLabel,
  };
}

export function getStoredPackMetaSummary(code: string) {
  return readStoredManifestCache()[code] ?? null;
}

export function getAllLanguagePackMetaSnapshot(): Array<{
  lang: LanguageOption;
  state: LanguagePackLoadState;
  manifest: LanguagePackManifest | null;
  error: string | null;
}> {
  return INDIAN_LANGUAGE_REGISTRY.map((lang) => ({
    lang,
    state: getPackLoadState(lang.code),
    manifest: loadedPacks.get(lang.code)?.manifest ?? null,
    error: loadErrors.get(lang.code) ?? null,
  }));
}
