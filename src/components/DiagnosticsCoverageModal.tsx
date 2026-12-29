import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Mic,
  RefreshCw,
  Search,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import { Dialog, Input, StatusBadge } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { ALL_TRANSLATION_KEYS, SUPPORTED_LANGUAGES } from '../data/i18n';
import {
  getLanguageReviewStatus,
  getLegalReviewStatus,
  type LanguageReviewStatus,
} from '../data/languageRegistry';
import { DURUSTO_GLOSSARY } from '../data/i18n/glossary';
import {
  getAllLanguagePackMetaSnapshot,
  invalidateLanguagePackCache,
  loadAllLanguagePackManifests,
} from '../lib/languagePackManager';
import {
  buildAllVoiceCapabilitiesMatrix,
  fetchServerSpeechCapabilities,
  type ServerSpeechCapabilities,
  type VoiceCapabilityReport,
} from '../lib/voiceAssist';
import {
  getLanguageSpeechMatrixEntry,
  getSpeechMatrixSummary,
  type ProviderSupportLevel,
} from '../lib/speechEngine';
import { EXTERNAL_SPEECH_SERVICE_CATALOG } from '../lib/speechServiceCatalog';

const REVIEW_BADGE_TONE: Record<LanguageReviewStatus, 'success' | 'info' | 'warning' | 'neutral'> = {
  VERIFIED: 'success',
  NATIVE_SPEAKER_REVIEWED: 'success',
  LINGUISTICALLY_REVIEWED: 'info',
  HUMAN_REVIEWED: 'success',
  HUMAN_REVIEW_REQUIRED: 'info',
  MACHINE_DRAFT: 'warning',
  NOT_STARTED: 'neutral',
};

function formatLevelShort(level: ProviderSupportLevel): string {
  switch (level) {
    case 'SUPPORTED':
      return 'Yes';
    case 'LIMITED':
      return 'Ltd';
    case 'EXPERIMENTAL':
      return 'Exp';
    case 'TTS_ONLY':
      return 'TTS';
    default:
      return '—';
  }
}

function levelColorClass(level: ProviderSupportLevel): string {
  switch (level) {
    case 'SUPPORTED':
      return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    case 'TTS_ONLY':
      return 'text-[var(--info-ink)] font-semibold';
    case 'LIMITED':
    case 'EXPERIMENTAL':
      return 'text-[var(--amber-ink)] font-medium';
    default:
      return 'text-[var(--muted)]';
  }
}

/**
 * Developer & Admin-facing 40-language Resource Pack, Localization & Speech Engine Matrix.
 * Shows honest pack checksum integrity, browser voice status, live `/api/speech/capabilities`
 * readiness, and per-locale provider coverage across all 40 registered languages.
 */
export const DiagnosticsCoverageModal: React.FC = () => {
  const { diagnosticsCoverageOpen, closeDiagnosticsCoverage } = useDurusto();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'languages' | 'matrix' | 'speech' | 'glossary'>('languages');
  const [loadedTick, setLoadedTick] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [voiceMatrix, setVoiceMatrix] = useState<VoiceCapabilityReport[]>([]);
  const [serverCaps, setServerCaps] = useState<ServerSpeechCapabilities | null>(null);

  useEffect(() => {
    if (!diagnosticsCoverageOpen) return;
    let mounted = true;
    setScanning(true);
    void loadAllLanguagePackManifests(6).then(() => {
      if (!mounted) return;
      setLoadedTick((n) => n + 1);
      setScanning(false);
    });
    void fetchServerSpeechCapabilities(true).then((caps) => {
      if (mounted) setServerCaps(caps);
    });
    const refreshVoices = () => {
      if (mounted) setVoiceMatrix(buildAllVoiceCapabilitiesMatrix());
    };
    refreshVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
      return () => {
        mounted = false;
        window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
      };
    }
    return () => {
      mounted = false;
    };
  }, [diagnosticsCoverageOpen]);

  const handleRefreshPacks = () => {
    setScanning(true);
    invalidateLanguagePackCache();
    void loadAllLanguagePackManifests(6).then(() => {
      setLoadedTick((n) => n + 1);
      setScanning(false);
    });
    void fetchServerSpeechCapabilities(true).then(setServerCaps);
  };

  const rows = useMemo(() => {
    const voiceByCode = new Map(voiceMatrix.map((v) => [v.code, v]));
    const snapshots = getAllLanguagePackMetaSnapshot();
    const q = query.trim().toLowerCase();
    return snapshots
      .map(({ lang, state, manifest, error }) => {
        const voice = voiceByCode.get(lang.code);
        const speechEntry = getLanguageSpeechMatrixEntry(lang.code);
        const totalKeys = manifest?.totalCanonicalKeys ?? ALL_TRANSLATION_KEYS.length;
        const translatedKeys = manifest?.translatedKeyCount ?? 0;
        const missingKeys = manifest?.missingKeyCount ?? totalKeys;
        const percent = manifest?.percentComplete ?? 0;
        const reviewStatus = getLanguageReviewStatus(lang);
        const legalStatus = getLegalReviewStatus(lang);
        return {
          lang,
          state,
          manifest,
          error,
          totalKeys,
          translatedKeys,
          missingKeys,
          percent,
          reviewStatus,
          legalStatus,
          voice,
          speechEntry,
        };
      })
      .filter(({ lang }) => {
        if (!q) return true;
        return (
          lang.code.toLowerCase().includes(q) ||
          lang.englishLabel.toLowerCase().includes(q) ||
          lang.nativeLabel.toLowerCase().includes(q) ||
          lang.script.toLowerCase().includes(q)
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, voiceMatrix, loadedTick]);

  const matrixSummary = useMemo(() => getSpeechMatrixSummary(), []);

  const summary = useMemo(() => {
    const complete = rows.filter((r) => r.manifest?.derivedCoverage === 'COMPLETE').length;
    const integrityOkCount = rows.filter((r) => r.manifest?.integrityOk).length;
    const fullFieldInstr = rows.filter((r) => r.manifest?.hasCompleteNativeFieldInstructions).length;
    const totalKb = Math.round(
      rows.reduce((sum, r) => sum + (r.manifest?.byteSizeEstimate ?? 0), 0) / 1024
    );
    const browserVoices = voiceMatrix[0]?.totalBrowserVoices ?? 0;
    const browserStt = voiceMatrix[0]?.browserSttEnginePresent ?? false;
    return {
      complete,
      integrityOkCount,
      fullFieldInstr,
      totalKb,
      browserVoices,
      browserStt,
    };
  }, [rows, voiceMatrix]);

  const filteredGlossary = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DURUSTO_GLOSSARY;
    return DURUSTO_GLOSSARY.filter(
      (g) =>
        g.en.toLowerCase().includes(q) ||
        g.hi.toLowerCase().includes(q) ||
        g.domain.toLowerCase().includes(q) ||
        g.usageNote.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <Dialog
      open={diagnosticsCoverageOpen}
      onClose={closeDiagnosticsCoverage}
      title="Language Pack & Speech Engine Matrix"
      description={`Honest status across ${SUPPORTED_LANGUAGES.length} downloadable packs (${ALL_TRANSLATION_KEYS.length} canonical keys) and 5 speech engines.`}
      maxWidthClass="max-w-6xl"
      variant="fullscreen-mobile"
      closeLabel="Close diagnostics matrix"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">Full Key Parity</p>
            <p className="font-mono-data mt-0.5 text-lg font-bold text-[var(--ink)]">
              {summary.complete}/{SUPPORTED_LANGUAGES.length}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">26 Field Guides</p>
            <p className="font-mono-data mt-0.5 text-lg font-bold text-[var(--ink)]">
              {summary.fullFieldInstr}/{SUPPORTED_LANGUAGES.length}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">Browser APIs</p>
            <p className="font-mono-data mt-0.5 text-sm font-bold text-[var(--ink)]">
              {summary.browserVoices} voices · STT {summary.browserStt ? 'API' : 'None'}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">Server Speech</p>
            <p className="font-mono-data mt-0.5 text-sm font-bold text-[var(--ink)]">
              {serverCaps
                ? serverCaps.serverTtsAvailable || serverCaps.serverSttAvailable
                  ? 'Configured'
                  : 'Unconfigured'
                : 'Probing…'}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">Integrity / Size</p>
            <p className="font-mono-data mt-0.5 text-sm font-bold text-[var(--ink)]">
              {summary.integrityOkCount} OK · ~{summary.totalKb} KB
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                view === 'glossary'
                  ? 'Filter glossary terms…'
                  : view === 'speech'
                    ? 'Filter speech providers…'
                    : 'Filter language, code, or script…'
              }
              aria-label="Filter matrix"
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshPacks}
              disabled={scanning}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{scanning ? 'Checking…' : 'Verify Packs'}</span>
            </button>
            <div className="flex flex-wrap gap-1 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-1">
              {(
                [
                  { id: 'languages', label: '40 Packs' },
                  { id: 'matrix', label: 'Speech Matrix' },
                  { id: 'speech', label: 'Providers' },
                  { id: 'glossary', label: `Glossary (${DURUSTO_GLOSSARY.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold cursor-pointer ${
                    view === tab.id
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <span>
            Browser Web Speech runs at ₹0 cost. Paid cloud speech APIs stay disabled until server-side secrets are configured and approved. Non-English locales never silently play English audio.
          </span>
        </div>

        {view === 'languages' && (
          <div className="overflow-x-auto rounded-xl border border-[var(--line)]">
            <table className="w-full min-w-[960px] border-collapse text-left text-xs">
              <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--muted)]">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Language</th>
                  <th className="px-3 py-2.5 font-semibold">Pack / Integrity</th>
                  <th className="px-3 py-2.5 font-semibold">Keys (Done / Miss)</th>
                  <th className="px-3 py-2.5 font-semibold">Field Guides</th>
                  <th className="px-3 py-2.5 font-semibold">Review Status</th>
                  <th className="px-3 py-2.5 font-semibold">Legal</th>
                  <th className="px-3 py-2.5 font-semibold">
                    <span className="inline-flex items-center gap-1"><Mic className="h-3 w-3" aria-hidden="true" />Browser STT</span>
                  </th>
                  <th className="px-3 py-2.5 font-semibold">
                    <span className="inline-flex items-center gap-1"><Volume2 className="h-3 w-3" aria-hidden="true" />Browser TTS</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)] bg-[var(--surface)]">
                {rows.map(({ lang, manifest, error, totalKeys, translatedKeys, missingKeys, percent, reviewStatus, legalStatus, voice }) => (
                  <tr key={lang.code} className="hover:bg-[var(--surface-subtle)]/60">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span dir={lang.dir} className="font-semibold text-[var(--ink)]">{lang.nativeLabel}</span>
                        <span className="text-[var(--muted)]">{lang.englishLabel}</span>
                      </div>
                      <p className="font-mono-data text-[11px] text-[var(--muted)]">
                        {lang.code} · {lang.locale} · {lang.script}{lang.dir === 'rtl' ? ' · RTL' : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 font-mono-data text-[11px] whitespace-nowrap">
                      {manifest ? (
                        <div>
                          <span className="inline-flex items-center gap-1 text-[var(--ink)]">
                            {manifest.integrityOk ? (
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                            )}
                            v{manifest.version} · {(manifest.byteSizeEstimate / 1024).toFixed(1)} KB
                          </span>
                          <p className="text-[11px] text-[var(--muted)]">{manifest.checksum} · {manifest.source}</p>
                        </div>
                      ) : error ? (
                        <span className="text-[var(--danger-ink)]">Error</span>
                      ) : (
                        <span className="text-[var(--muted)]">Pending…</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-data whitespace-nowrap">
                      <span className="font-semibold text-[var(--ink)]">{translatedKeys}/{totalKeys}</span>
                      <span className="ml-1.5 text-[var(--muted)]">({percent}%, -{missingKeys})</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono-data whitespace-nowrap">
                      {manifest ? (
                        <span className={manifest.hasCompleteNativeFieldInstructions ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[var(--muted)]'}>
                          {manifest.fieldInstructionCount}/{manifest.totalFieldInstructions}
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge tone={REVIEW_BADGE_TONE[reviewStatus]} label={reviewStatus.replace(/_/g, ' ')} />
                    </td>
                    <td className="px-3 py-2.5 text-xs text-[var(--muted)] whitespace-nowrap">
                      {legalStatus === 'ENGLISH_AUTHORITATIVE' ? (
                        <span className="inline-flex items-center gap-1 text-[var(--ink)]">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />EN Draft
                        </span>
                      ) : (
                        'Pending Review'
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-data text-xs whitespace-nowrap">
                      {lang.speechRecognitionLocale || <span className="text-[var(--muted)]">Unsupported</span>}
                    </td>
                    <td className="px-3 py-2.5 font-mono-data text-xs whitespace-nowrap">
                      {lang.speechSynthesisLocale ? (
                        <span>
                          {lang.speechSynthesisLocale}
                          <span className="ml-1.5 text-[var(--muted)]">
                            ({voice?.installedMatchingVoices ?? 0} installed)
                          </span>
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">None</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view === 'matrix' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-5">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                <span className="text-[var(--muted)]">Browser TTS / STT</span>
                <p className="font-mono-data font-bold text-[var(--ink)]">{matrixSummary.browserTtsReady} / {matrixSummary.browserSttReady}</p>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                <span className="text-[var(--muted)]">Bhashini (Est / Exp)</span>
                <p className="font-mono-data font-bold text-[var(--ink)]">{matrixSummary.bhashiniSupportedOrLimited} / {matrixSummary.bhashiniExperimental}</p>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                <span className="text-[var(--muted)]">Azure (TTS / STT)</span>
                <p className="font-mono-data font-bold text-[var(--ink)]">{matrixSummary.azureTts} / {matrixSummary.azureStt}</p>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                <span className="text-[var(--muted)]">Google (TTS / STT)</span>
                <p className="font-mono-data font-bold text-[var(--ink)]">{matrixSummary.googleCloudTts} / {matrixSummary.googleCloudStt}</p>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
                <span className="text-[var(--muted)]">Text-Only (No GA)</span>
                <p className="font-mono-data font-bold text-[var(--amber-ink)]">{matrixSummary.textOnlyNoGaProvider}</p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[var(--line)]">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead className="bg-[var(--surface-subtle)] text-[11px] uppercase tracking-wider text-[var(--muted)]">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Language</th>
                    <th className="px-3 py-2.5 font-semibold">Browser (TTS/STT)</th>
                    <th className="px-3 py-2.5 font-semibold">Bhashini (TTS/STT)</th>
                    <th className="px-3 py-2.5 font-semibold">Azure (TTS/STT)</th>
                    <th className="px-3 py-2.5 font-semibold">Google (TTS/STT)</th>
                    <th className="px-3 py-2.5 font-semibold">ElevenLabs</th>
                    <th className="px-3 py-2.5 font-semibold">Honest Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)] bg-[var(--surface)]">
                  {rows.map(({ lang, speechEntry }) => (
                    <tr key={lang.code} className="hover:bg-[var(--surface-subtle)]/60">
                      <td className="px-3 py-2">
                        <span className="font-semibold text-[var(--ink)]">{lang.englishLabel}</span>
                        <span className="ml-1.5 font-mono-data text-[11px] text-[var(--muted)]">{lang.code}</span>
                      </td>
                      <td className="px-3 py-2 font-mono-data whitespace-nowrap">
                        <span className={levelColorClass(speechEntry.browser.tts)}>{formatLevelShort(speechEntry.browser.tts)}</span>
                        {' / '}
                        <span className={levelColorClass(speechEntry.browser.stt)}>{formatLevelShort(speechEntry.browser.stt)}</span>
                      </td>
                      <td className="px-3 py-2 font-mono-data whitespace-nowrap">
                        <span className={levelColorClass(speechEntry.bhashini.tts)}>{formatLevelShort(speechEntry.bhashini.tts)}</span>
                        {' / '}
                        <span className={levelColorClass(speechEntry.bhashini.stt)}>{formatLevelShort(speechEntry.bhashini.stt)}</span>
                      </td>
                      <td className="px-3 py-2 font-mono-data whitespace-nowrap">
                        <span className={levelColorClass(speechEntry.azureSpeech.tts)}>{formatLevelShort(speechEntry.azureSpeech.tts)}</span>
                        {' / '}
                        <span className={levelColorClass(speechEntry.azureSpeech.stt)}>{formatLevelShort(speechEntry.azureSpeech.stt)}</span>
                      </td>
                      <td className="px-3 py-2 font-mono-data whitespace-nowrap">
                        <span className={levelColorClass(speechEntry.googleCloud.tts)}>{formatLevelShort(speechEntry.googleCloud.tts)}</span>
                        {' / '}
                        <span className={levelColorClass(speechEntry.googleCloud.stt)}>{formatLevelShort(speechEntry.googleCloud.stt)}</span>
                      </td>
                      <td className="px-3 py-2 font-mono-data whitespace-nowrap">
                        <span className={levelColorClass(speechEntry.elevenLabs.tts)}>{formatLevelShort(speechEntry.elevenLabs.tts)}</span>
                      </td>
                      <td className="px-3 py-2 text-[var(--muted)]">
                        {speechEntry.recommendedFallback.length > 0
                          ? `Fallback: ${speechEntry.recommendedFallback.join(', ')}`
                          : 'Keyboard-only (no GA speech API)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {view === 'speech' && (
          <div className="space-y-2.5">
            {EXTERNAL_SPEECH_SERVICE_CATALOG.map((svc) => {
              const serverKey =
                svc.id === 'bhashini'
                  ? 'bhashini'
                  : svc.id === 'google-cloud-speech'
                    ? 'googleCloud'
                    : svc.id === 'azure-ai-speech'
                      ? 'azureSpeech'
                      : svc.id === 'elevenlabs'
                        ? 'elevenLabs'
                        : null;
              const liveConfigured = serverKey ? Boolean(serverCaps?.providers?.[serverKey]?.configured) : svc.enabledByDefault;
              return (
                <div
                  key={svc.id}
                  className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold text-[var(--ink)]">{svc.name}</p>
                    <StatusBadge
                      tone={liveConfigured ? 'success' : 'neutral'}
                      label={
                        svc.enabledByDefault
                          ? 'Active Default'
                          : liveConfigured
                            ? 'Configured on Server'
                            : 'Not Configured'
                      }
                    />
                  </div>
                  <dl className="mt-2.5 grid gap-2 sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold text-[var(--muted)]">Indian Language Coverage</dt>
                      <dd className="mt-0.5 text-[var(--ink)] leading-relaxed">{svc.indianLanguageCoverage}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[var(--muted)]">Cost & Limits</dt>
                      <dd className="mt-0.5 text-[var(--ink)] leading-relaxed">{svc.pricingSummary} {svc.latencyAndLimits}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[var(--muted)]">Configuration Required</dt>
                      <dd className="mt-0.5 text-[var(--ink)] leading-relaxed">{svc.configRequired}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[var(--muted)]">Privacy & Licensing</dt>
                      <dd className="mt-0.5 text-[var(--ink)] leading-relaxed">{svc.privacyNote} {svc.licensingNote}</dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>
        )}

        {view === 'glossary' && (
          <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--surface)]">
            {filteredGlossary.map((entry) => (
              <div key={entry.id} className="grid gap-2 px-4 py-3 text-xs sm:grid-cols-3">
                <div>
                  <p className="font-semibold text-[var(--ink)]">{entry.en}</p>
                  <p className="text-[11px] uppercase tracking-wider text-[var(--muted)]">{entry.domain.replace(/_/g, ' ')}</p>
                </div>
                <p className="font-medium text-[var(--brand)]">{entry.hi}</p>
                <div className="text-[var(--muted)] leading-relaxed">
                  <p>{entry.usageNote}</p>
                  {entry.avoid && <p className="mt-0.5 text-xs text-[var(--amber-ink)]">Avoid: {entry.avoid}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
};
