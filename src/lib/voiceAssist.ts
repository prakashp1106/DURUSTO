import { useCallback, useEffect, useRef, useState } from 'react';
import { SUPPORTED_LANGUAGES, getLanguageMeta, tf, tr } from '../data/i18n';
import { authorizedFetch } from './apiClient';
import {
  getLanguageSpeechMatrixEntry,
  mergeSpeechTranscript,
  splitTextIntoSpeechChunks,
  type SpeechInsertMode,
  type SpeechProviderId,
} from './speechEngine';

export type VoiceAssistStatus =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'paused'
  | 'error'
  | 'unsupported';

export interface VoiceRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
}

export interface VoiceRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

export interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: VoiceRecognitionEventLike) => void) | null;
  onerror: ((event: VoiceRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

/**
 * Returns the verified speech recognition BCP-47 locale for a language code,
 * or `null` if browser speech recognition is generally unavailable for that language.
 * NEVER silently substitutes English!
 */
export function getSpeechLocale(
  langCode: string,
  mode: 'recognition' | 'synthesis' = 'recognition'
): string | null {
  const meta = getLanguageMeta(langCode);
  return mode === 'synthesis' ? meta.speechSynthesisLocale : meta.speechRecognitionLocale;
}

/**
 * Legacy helper preserved for compatibility with existing callers/tests.
 * Prefer `getSpeechLocale(langCode)` whenever strict unsupported-language honesty is required.
 */
export function resolveSpeechLocale(langCode: string): string {
  return getSpeechLocale(langCode, 'recognition') || getSpeechLocale(langCode, 'synthesis') || 'en-IN';
}

export function mapVoiceErrorMessage(errorCode?: string, lang = 'en'): string {
  const meta = getLanguageMeta(lang);
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return tr(lang, 'voicePermissionDenied');
    case 'no-speech':
      return tr(lang, 'voiceNoSpeech');
    case 'audio-capture':
      return tr(lang, 'voiceNoMic');
    case 'language-not-supported':
      return tf(lang, 'voiceUnsupportedLanguage', { language: meta.nativeLabel });
    case 'network':
      return tr(lang, 'voiceNetworkError');
    case 'aborted':
      return tr(lang, 'voiceAborted');
    default:
      return tr(lang, 'voiceGenericError');
  }
}

export function mergeTranscriptWithExistingText(
  existing: string,
  incoming: string,
  mode: SpeechInsertMode = 'append'
): string {
  return mergeSpeechTranscript(existing, incoming, mode);
}

export function getSpeechRecognitionCtor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isSpeechSynthesisAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

// ---------------------------------------------------------------------------
// Cached server speech capability probe (never blocks UI, fail-closed false)
// ---------------------------------------------------------------------------
export interface ServerSpeechCapabilities {
  defaultEngine: string;
  serverTtsAvailable: boolean;
  serverSttAvailable: boolean;
  paidProvidersActive: boolean;
  providers: Record<
    Exclude<SpeechProviderId, 'browser'>,
    { configured: boolean; role: string }
  >;
}

let cachedServerCaps: ServerSpeechCapabilities | null = null;
let serverCapsPromise: Promise<ServerSpeechCapabilities | null> | null = null;

export async function fetchServerSpeechCapabilities(
  forceRefresh = false
): Promise<ServerSpeechCapabilities | null> {
  if (typeof window === 'undefined') return null;
  if (!forceRefresh && cachedServerCaps) return cachedServerCaps;
  if (!forceRefresh && serverCapsPromise) return serverCapsPromise;
  serverCapsPromise = fetch('/api/speech/capabilities', { method: 'GET' })
    .then(async (res) => {
      if (!res.ok) return null;
      const json = (await res.json()) as ServerSpeechCapabilities;
      cachedServerCaps = json;
      return json;
    })
    .catch(() => null)
    .finally(() => {
      serverCapsPromise = null;
    });
  return serverCapsPromise;
}

// ---------------------------------------------------------------------------
// Global single-session coordinator (prevents overlapping speech, audio, or mics)
// ---------------------------------------------------------------------------
type StopHandler = () => void;
let activeSpeakerId: string | null = null;
let activeSpeakerStop: StopHandler | null = null;
let activeMicId: string | null = null;
let activeMicStop: StopHandler | null = null;

function claimSpeaker(id: string, stop: StopHandler) {
  if (activeSpeakerId && activeSpeakerId !== id) {
    try {
      activeSpeakerStop?.();
    } catch {
      // ignore
    }
  }
  if (activeMicId && activeMicStop) {
    try {
      activeMicStop();
    } catch {
      // ignore
    }
  }
  activeSpeakerId = id;
  activeSpeakerStop = stop;
}

function releaseSpeaker(id: string) {
  if (activeSpeakerId === id) {
    activeSpeakerId = null;
    activeSpeakerStop = null;
  }
}

function claimMic(id: string, stop: StopHandler) {
  if (activeMicId && activeMicId !== id) {
    try {
      activeMicStop?.();
    } catch {
      // ignore
    }
  }
  if (activeSpeakerId && activeSpeakerStop) {
    try {
      activeSpeakerStop();
    } catch {
      // ignore
    }
  }
  activeMicId = id;
  activeMicStop = stop;
}

function releaseMic(id: string) {
  if (activeMicId === id) {
    activeMicId = null;
    activeMicStop = null;
  }
}

export function stopAllVoiceActivity() {
  try {
    activeMicStop?.();
  } catch {
    // ignore
  }
  try {
    activeSpeakerStop?.();
  } catch {
    // ignore
  }
  activeMicId = null;
  activeMicStop = null;
  activeSpeakerId = null;
  activeSpeakerStop = null;
  if (isSpeechSynthesisAvailable()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

let voiceHookSeq = 0;

function base64ToObjectUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

/**
 * Reusable speech synthesis (Read Aloud) hook with:
 * - Safe sentence chunking for long regional-script instructions
 * - Pause / Resume / Stop / Retry controls
 * - Single-playback coordination across browser & server audio
 * - Optional server-side TTS adapter fallback when configured AND browser voice is missing
 * - Never substitutes English audio under a non-English locale
 */
export function useSpeechSynthesis(options: { lang: string }) {
  const { lang } = options;
  const idRef = useRef<string>(`tts_${++voiceHookSeq}`);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const chunksRef = useRef<string[]>([]);
  const chunkIndexRef = useRef<number>(0);
  const lastTextRef = useRef<string>('');
  const cancelledRef = useRef<boolean>(false);

  const [isTtsSupported] = useState<boolean>(() => isSpeechSynthesisAvailable());
  const [status, setStatus] = useState<VoiceAssistStatus>('idle');
  const [activeEngine, setActiveEngine] = useState<'browser' | 'server' | null>(null);
  const [activeProvider, setActiveProvider] = useState<SpeechProviderId | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const speechLocale = getSpeechLocale(lang, 'synthesis');

  const cleanupServerAudio = useCallback(() => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      try {
        URL.revokeObjectURL(audioUrlRef.current);
      } catch {
        // ignore
      }
      audioUrlRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    cancelledRef.current = true;
    chunksRef.current = [];
    chunkIndexRef.current = 0;
    releaseSpeaker(idRef.current);
    cleanupServerAudio();
    if (isSpeechSynthesisAvailable()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setActiveEngine(null);
    setActiveProvider(null);
    setStatus('idle');
  }, [cleanupServerAudio]);

  const pause = useCallback(() => {
    if (activeEngine === 'server' && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setStatus('paused');
      return;
    }
    if (activeEngine === 'browser' && isSpeechSynthesisAvailable()) {
      try {
        window.speechSynthesis.pause();
        setStatus('paused');
      } catch {
        // ignore
      }
    }
  }, [activeEngine]);

  const resume = useCallback(() => {
    if (activeEngine === 'server' && audioRef.current && audioRef.current.paused) {
      void audioRef.current.play().catch(() => {
        setStatus('error');
        setErrorCode('AUDIO_PLAY_FAILED');
      });
      setStatus('speaking');
      return;
    }
    if (activeEngine === 'browser' && isSpeechSynthesisAvailable()) {
      try {
        window.speechSynthesis.resume();
        setStatus('speaking');
      } catch {
        // ignore
      }
    }
  }, [activeEngine]);

  const tryServerTtsFallback = useCallback(
    async (text: string): Promise<boolean> => {
      const caps = await fetchServerSpeechCapabilities();
      if (!caps || !caps.serverTtsAvailable) return false;
      const matrixEntry = getLanguageSpeechMatrixEntry(lang);
      if (matrixEntry.recommendedFallback.length === 0) return false;

      setStatus('processing');
      setFeedback(null);
      try {
        const res = await authorizedFetch('/api/speech/synthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lang,
            text: text.slice(0, 1200),
            provider: 'auto',
            consentGranted: true,
          }),
        });
        if (!res.ok) return false;
        const payload = (await res.json()) as {
          ok?: boolean;
          provider?: SpeechProviderId;
          mimeType?: string;
          audioBase64?: string;
        };
        if (!payload.ok || !payload.audioBase64 || !payload.mimeType) return false;
        if (cancelledRef.current) return true;

        cleanupServerAudio();
        const url = base64ToObjectUrl(payload.audioBase64, payload.mimeType);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;

        audio.onended = () => {
          cleanupServerAudio();
          releaseSpeaker(idRef.current);
          setActiveEngine(null);
          setActiveProvider(null);
          setStatus('idle');
        };
        audio.onerror = () => {
          cleanupServerAudio();
          releaseSpeaker(idRef.current);
          setActiveEngine(null);
          setStatus('error');
          setErrorCode('AUDIO_PLAY_FAILED');
          setFeedback(tr(lang, 'voiceGenericError'));
        };

        setActiveEngine('server');
        setActiveProvider(payload.provider || null);
        setStatus('speaking');
        await audio.play();
        return true;
      } catch {
        return false;
      }
    },
    [cleanupServerAudio, lang]
  );

  const speak = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      lastTextRef.current = clean;

      if (activeSpeakerId === idRef.current && (status === 'speaking' || status === 'paused')) {
        stop();
        return;
      }

      cancelledRef.current = false;
      claimSpeaker(idRef.current, stop);
      setFeedback(null);
      setErrorCode(null);

      const meta = getLanguageMeta(lang);

      // Helper to play sentence chunks sequentially via browser SpeechSynthesis
      const startBrowserChunks = (targetLocale: string, matchingVoice?: SpeechSynthesisVoice) => {
        const chunks = splitTextIntoSpeechChunks(clean, 200);
        chunksRef.current = chunks;
        chunkIndexRef.current = 0;

        const playNext = () => {
          if (cancelledRef.current) return;
          const idx = chunkIndexRef.current;
          if (idx >= chunksRef.current.length) {
            releaseSpeaker(idRef.current);
            setActiveEngine(null);
            setActiveProvider(null);
            setStatus('idle');
            return;
          }
          const utterance = new SpeechSynthesisUtterance(chunksRef.current[idx]);
          utterance.lang = targetLocale;
          utterance.rate = 0.95;
          if (matchingVoice) utterance.voice = matchingVoice;
          utterance.onend = () => {
            chunkIndexRef.current += 1;
            playNext();
          };
          utterance.onerror = (ev) => {
            if (cancelledRef.current) return;
            releaseSpeaker(idRef.current);
            setActiveEngine(null);
            setActiveProvider(null);
            setStatus('error');
            setErrorCode(ev.error || 'TTS_ERROR');
            setFeedback(tr(lang, 'voiceGenericError'));
          };
          window.speechSynthesis.speak(utterance);
        };

        try {
          window.speechSynthesis.cancel();
          setActiveEngine('browser');
          setActiveProvider('browser');
          setStatus('speaking');
          playNext();
        } catch {
          releaseSpeaker(idRef.current);
          setActiveEngine(null);
          setStatus('error');
          setErrorCode('TTS_EXCEPTION');
          setFeedback(tr(lang, 'voiceTtsUnsupported'));
        }
      };

      if (!isSpeechSynthesisAvailable()) {
        void tryServerTtsFallback(clean).then((handled) => {
          if (!handled && !cancelledRef.current) {
            releaseSpeaker(idRef.current);
            setStatus('unsupported');
            setErrorCode('TTS_UNSUPPORTED');
            setFeedback(tr(lang, 'voiceTtsUnsupported'));
          }
        });
        return;
      }

      if (!speechLocale) {
        void tryServerTtsFallback(clean).then((handled) => {
          if (!handled && !cancelledRef.current) {
            releaseSpeaker(idRef.current);
            setStatus('unsupported');
            setErrorCode('LOCALE_UNSUPPORTED');
            setFeedback(tf(lang, 'voiceTtsLanguageLimited', { language: meta.nativeLabel }));
          }
        });
        return;
      }

      // Pick a strictly matching installed voice (never force an English voice for non-English text).
      const voices = window.speechSynthesis.getVoices?.() || [];
      const base = speechLocale.toLowerCase().split('-')[0];
      const matchingVoice =
        voices.find((v) => v.lang.toLowerCase() === speechLocale.toLowerCase()) ||
        voices.find(
          (v) => v.lang.toLowerCase().startsWith(`${base}-`) || v.lang.toLowerCase() === base
        );

      if (matchingVoice) {
        startBrowserChunks(speechLocale, matchingVoice);
        return;
      }

      if (base !== 'en') {
        // Attempt server TTS fallback first when configured; otherwise report honest limitation.
        void tryServerTtsFallback(clean).then((handled) => {
          if (handled || cancelledRef.current) return;
          setFeedback(tf(lang, 'voiceTtsLanguageLimited', { language: meta.nativeLabel }));
          startBrowserChunks(speechLocale, undefined);
        });
        return;
      }

      startBrowserChunks(speechLocale, undefined);
    },
    [lang, speechLocale, status, stop, tryServerTtsFallback]
  );

  const retry = useCallback(() => {
    if (lastTextRef.current) {
      speak(lastTextRef.current);
    }
  }, [speak]);

  useEffect(() => {
    return () => {
      stop();
    };
  }, [lang, stop]);

  return {
    status,
    isTtsSupported,
    isLocaleSupported: Boolean(speechLocale),
    speechLocale,
    isSpeaking: status === 'speaking',
    isPaused: status === 'paused',
    isProcessing: status === 'processing',
    activeEngine,
    activeProvider,
    errorCode,
    feedback,
    speak,
    pause,
    resume,
    stop,
    retry,
    clearFeedback: () => {
      setFeedback(null);
      setErrorCode(null);
      if (status === 'error') setStatus('idle');
    },
  };
}

/**
 * Reusable speech recognition (Microphone / Speech-to-Text) hook.
 * - Strictly honors the selected language — never silently falls back to English.
 * - Supports `append` (preserve existing text) and `replace` modes.
 * - Supports cancel, stop, and retry.
 * - Never auto-submits forms.
 */
export function useSpeechRecognition(options: {
  lang: string;
  onFinalTranscript: (transcript: string, mode: SpeechInsertMode) => void;
  defaultMode?: SpeechInsertMode;
}) {
  const { lang, onFinalTranscript, defaultMode = 'append' } = options;
  const onTranscriptRef = useRef(onFinalTranscript);
  onTranscriptRef.current = onFinalTranscript;
  const idRef = useRef<string>(`mic_${++voiceHookSeq}`);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const manualStopRef = useRef(false);

  const [isBrowserSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionCtor()));
  const recognitionLocale = getSpeechLocale(lang, 'recognition');
  const [mode, setMode] = useState<SpeechInsertMode>(defaultMode);
  const modeRef = useRef<SpeechInsertMode>(mode);
  modeRef.current = mode;

  const [status, setStatus] = useState<VoiceAssistStatus>(() =>
    getSpeechRecognitionCtor() ? 'idle' : 'unsupported'
  );
  const [interimText, setInterimText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const cleanup = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    releaseMic(idRef.current);
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  const stop = useCallback(() => {
    manualStopRef.current = true;
    cleanup(false);
    setInterimText('');
    setStatus(isBrowserSupported ? 'idle' : 'unsupported');
  }, [cleanup, isBrowserSupported]);

  const cancel = useCallback(() => {
    manualStopRef.current = true;
    cleanup(true);
    setInterimText('');
    setErrorCode(null);
    setFeedback(null);
    setStatus(isBrowserSupported ? 'idle' : 'unsupported');
  }, [cleanup, isBrowserSupported]);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatus('unsupported');
      setErrorCode('STT_BROWSER_UNSUPPORTED');
      setFeedback(tr(lang, 'voiceUnsupportedBrowser'));
      return;
    }
    if (!recognitionLocale) {
      const meta = getLanguageMeta(lang);
      setStatus('unsupported');
      setErrorCode('LOCALE_UNSUPPORTED');
      setFeedback(tf(lang, 'voiceUnsupportedLanguage', { language: meta.nativeLabel }));
      return;
    }
    if (recognitionRef.current) {
      stop();
      return;
    }

    claimMic(idRef.current, stop);
    manualStopRef.current = false;
    setFeedback(null);
    setErrorCode(null);
    setInterimText('');

    try {
      const rec = new Ctor();
      rec.lang = recognitionLocale;
      rec.continuous = false;
      rec.interimResults = true;

      rec.onresult = (event: VoiceRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';
        const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
        for (let i = startIdx; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result?.isFinal) finalChunk += text;
          else interimChunk += text;
        }
        setInterimText(interimChunk.trim());
        if (finalChunk.trim()) {
          setStatus('processing');
          onTranscriptRef.current(finalChunk.trim(), modeRef.current);
          setFeedback(tr(lang, 'voiceAddedNotice'));
          setStatus('idle');
        }
      };

      rec.onerror = (event: VoiceRecognitionErrorEventLike) => {
        const code = event?.error;
        if (code === 'aborted' && manualStopRef.current) return;
        cleanup(true);
        setInterimText('');
        setStatus('error');
        setErrorCode(code || 'STT_ERROR');
        setFeedback(mapVoiceErrorMessage(code, lang));
      };

      rec.onend = () => {
        recognitionRef.current = null;
        releaseMic(idRef.current);
        setInterimText('');
        setStatus((prev) => (prev === 'listening' ? 'idle' : prev));
      };

      recognitionRef.current = rec;
      setStatus('listening');
      rec.start();
    } catch {
      cleanup(true);
      setStatus('error');
      setErrorCode('STT_START_ERROR');
      setFeedback(tr(lang, 'voiceGenericError'));
    }
  }, [cleanup, lang, recognitionLocale, stop]);

  const retry = useCallback(() => {
    setErrorCode(null);
    setFeedback(null);
    start();
  }, [start]);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      cleanup(true);
    };
  }, [cleanup, lang]);

  return {
    status,
    isListening: status === 'listening',
    isProcessing: status === 'processing',
    isRecognitionSupported: isBrowserSupported && Boolean(recognitionLocale),
    isBrowserSupported,
    isLocaleSupported: Boolean(recognitionLocale),
    recognitionLocale,
    mode,
    setMode,
    interimText,
    errorCode,
    feedback,
    start,
    stop,
    cancel,
    retry,
    clearFeedback: () => {
      setFeedback(null);
      setErrorCode(null);
      if (status === 'error') setStatus(isBrowserSupported ? 'idle' : 'unsupported');
    },
  };
}

/**
 * Combined hook preserved for backward compatibility with UserDashboard and existing tests.
 */
export function useVoiceAssistance(options: {
  lang: string;
  onFinalTranscript: (transcript: string, mode: SpeechInsertMode) => void;
}) {
  const rec = useSpeechRecognition(options);
  const tts = useSpeechSynthesis({ lang: options.lang });

  const status: VoiceAssistStatus =
    tts.isSpeaking || tts.isPaused || tts.isProcessing ? tts.status : rec.status;
  const feedback = tts.feedback || rec.feedback;

  return {
    status,
    isListening: rec.isListening,
    isSpeaking: tts.isSpeaking,
    isPaused: tts.isPaused,
    isProcessing: tts.isProcessing || rec.isProcessing,
    isRecognitionSupported: rec.isBrowserSupported,
    isTtsSupported: tts.isTtsSupported,
    mode: rec.mode,
    setMode: rec.setMode,
    interimText: rec.interimText,
    feedback,
    startListening: rec.start,
    stopListening: rec.stop,
    cancelListening: rec.cancel,
    speakText: tts.speak,
    pauseSpeaking: tts.pause,
    resumeSpeaking: tts.resume,
    stopSpeaking: tts.stop,
    clearFeedback: () => {
      rec.clearFeedback();
      tts.clearFeedback();
    },
  };
}

export interface VoiceCapabilityReport {
  code: string;
  englishLabel: string;
  nativeLabel: string;
  locale: string;
  sttLocale: string | null;
  ttsLocale: string | null;
  browserSttEnginePresent: boolean;
  browserTtsEnginePresent: boolean;
  installedMatchingVoices: number;
  totalBrowserVoices: number;
  status:
    | 'READY_WITH_VOICE'
    | 'API_ONLY_NO_VOICE_PACK'
    | 'STT_ONLY'
    | 'UNSUPPORTED_LOCALE'
    | 'BROWSER_API_UNAVAILABLE';
  note: string;
}

/**
 * Probes actual runtime browser speech engine & installed OS voice packs for a language.
 * Strictly distinguishes valid BCP-47 locale registration from real voice pack availability.
 */
export function probeVoiceCapabilities(langCode: string): VoiceCapabilityReport {
  const meta = getLanguageMeta(langCode);
  const browserSttEnginePresent = Boolean(getSpeechRecognitionCtor());
  const browserTtsEnginePresent = isSpeechSynthesisAvailable();
  const voices = browserTtsEnginePresent
    ? (() => {
        try {
          return window.speechSynthesis.getVoices?.() || [];
        } catch {
          return [];
        }
      })()
    : [];

  const ttsLocale = meta.speechSynthesisLocale;
  const sttLocale = meta.speechRecognitionLocale;
  const matchingCount = ttsLocale
    ? voices.filter((v) => {
        const vl = (v.lang || '').toLowerCase();
        const target = ttsLocale.toLowerCase();
        const base = target.split('-')[0];
        return vl === target || vl.startsWith(`${base}-`) || vl === base;
      }).length
    : 0;

  let status: VoiceCapabilityReport['status'];
  if (!browserSttEnginePresent && !browserTtsEnginePresent) {
    status = 'BROWSER_API_UNAVAILABLE';
  } else if (!sttLocale && !ttsLocale) {
    status = 'UNSUPPORTED_LOCALE';
  } else if (ttsLocale && matchingCount > 0) {
    status = 'READY_WITH_VOICE';
  } else if (sttLocale && !ttsLocale) {
    status = 'STT_ONLY';
  } else {
    status = 'API_ONLY_NO_VOICE_PACK';
  }

  return {
    code: meta.code,
    englishLabel: meta.englishLabel,
    nativeLabel: meta.nativeLabel,
    locale: meta.locale,
    sttLocale,
    ttsLocale,
    browserSttEnginePresent,
    browserTtsEnginePresent,
    installedMatchingVoices: matchingCount,
    totalBrowserVoices: voices.length,
    status,
    note: meta.speechNote,
  };
}

export function buildAllVoiceCapabilitiesMatrix(): VoiceCapabilityReport[] {
  return SUPPORTED_LANGUAGES.map((l) => probeVoiceCapabilities(l.code));
}
