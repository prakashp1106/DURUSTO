import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceAssistStatus = 'idle' | 'listening' | 'speaking' | 'error' | 'unsupported';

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

const LANG_TO_BCP47: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  kn: 'kn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  ml: 'ml-IN',
  mr: 'mr-IN',
  bn: 'bn-IN',
  gu: 'gu-IN',
  pa: 'pa-IN',
};

export function resolveSpeechLocale(langCode: string): string {
  const key = (langCode || 'en').toLowerCase().split('-')[0];
  return LANG_TO_BCP47[key] || 'en-IN';
}

export function mapVoiceErrorMessage(errorCode?: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was blocked. Please allow microphone access in your browser settings, or type your issue below.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking closer to your microphone, or type your issue below.';
    case 'audio-capture':
      return 'No working microphone was detected on this device. Please check your audio device or type your issue below.';
    case 'language-not-supported':
      return 'Voice input is not supported for the selected language on this browser. Switch to English or type your issue below.';
    case 'network':
      return 'Voice recognition needs an active connection right now. Please try again or type your issue below.';
    case 'aborted':
      return 'Voice input stopped. You can continue editing your text or start listening again.';
    default:
      return 'Voice input could not be completed. Please try again or type your issue below.';
  }
}

export function mergeTranscriptWithExistingText(existing: string, incoming: string): string {
  const cleanIncoming = incoming.trim();
  if (!cleanIncoming) return existing;
  const trimmedExisting = existing.trimEnd();
  if (!trimmedExisting) return cleanIncoming;
  return `${trimmedExisting} ${cleanIncoming}`;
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
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function useVoiceAssistance(options: {
  lang: string;
  onFinalTranscript: (transcript: string) => void;
}) {
  const { lang, onFinalTranscript } = options;
  const onTranscriptRef = useRef(onFinalTranscript);
  onTranscriptRef.current = onFinalTranscript;

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const activeSessionRef = useRef<boolean>(false);
  const manualStopRef = useRef<boolean>(false);

  const [isRecognitionSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionCtor()));
  const [isTtsSupported] = useState<boolean>(() => isSpeechSynthesisAvailable());
  const [status, setStatus] = useState<VoiceAssistStatus>(() =>
    getSpeechRecognitionCtor() ? 'idle' : 'unsupported'
  );
  const [interimText, setInterimText] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const cleanupRecognition = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    activeSessionRef.current = false;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {
        // Ignore browser errors when stopping an already-ended session
      }
    }
  }, []);

  const stopListening = useCallback(() => {
    manualStopRef.current = true;
    cleanupRecognition(false);
    setInterimText('');
    setStatus(isRecognitionSupported ? 'idle' : 'unsupported');
  }, [cleanupRecognition, isRecognitionSupported]);

  const stopSpeaking = useCallback(() => {
    if (!isSpeechSynthesisAvailable()) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancellation errors
    }
    setStatus((prev) => (prev === 'speaking' ? (isRecognitionSupported ? 'idle' : 'unsupported') : prev));
  }, [isRecognitionSupported]);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatus('unsupported');
      setFeedback('Voice input is not available in this browser. Please type your issue below.');
      return;
    }

    // Duplicate-session guard: clicking while listening stops cleanly instead of spawning a second mic stream.
    if (activeSessionRef.current) {
      stopListening();
      return;
    }

    stopSpeaking();
    cleanupRecognition(true);
    manualStopRef.current = false;
    setFeedback(null);
    setInterimText('');

    try {
      const rec = new Ctor();
      rec.lang = resolveSpeechLocale(lang);
      rec.continuous = false;
      rec.interimResults = true;

      rec.onresult = (event: VoiceRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';
        const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
        for (let i = startIdx; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result?.isFinal) {
            finalChunk += text;
          } else {
            interimChunk += text;
          }
        }
        setInterimText(interimChunk.trim());
        if (finalChunk.trim()) {
          onTranscriptRef.current(finalChunk.trim());
          setFeedback('Voice text added. Review or edit your description before continuing.');
        }
      };

      rec.onerror = (event: VoiceRecognitionErrorEventLike) => {
        const code = event?.error;
        if (code === 'aborted' && manualStopRef.current) {
          return;
        }
        activeSessionRef.current = false;
        recognitionRef.current = null;
        setInterimText('');
        setStatus('error');
        setFeedback(mapVoiceErrorMessage(code));
      };

      rec.onend = () => {
        activeSessionRef.current = false;
        recognitionRef.current = null;
        setInterimText('');
        setStatus((prev) => (prev === 'listening' ? 'idle' : prev));
      };

      recognitionRef.current = rec;
      activeSessionRef.current = true;
      setStatus('listening');
      rec.start();
    } catch {
      activeSessionRef.current = false;
      recognitionRef.current = null;
      setStatus('error');
      setFeedback('Could not start voice listening. Please check microphone permissions or type your issue below.');
    }
  }, [cleanupRecognition, lang, stopListening, stopSpeaking]);

  const speakText = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      if (!isSpeechSynthesisAvailable()) {
        setFeedback('Read-aloud audio is not available in this browser.');
        return;
      }
      if (activeSessionRef.current) {
        stopListening();
      }
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = resolveSpeechLocale(lang);
        utterance.rate = 0.96;
        utterance.onend = () => {
          setStatus((prev) => (prev === 'speaking' ? (isRecognitionSupported ? 'idle' : 'unsupported') : prev));
        };
        utterance.onerror = () => {
          setStatus((prev) => (prev === 'speaking' ? (isRecognitionSupported ? 'idle' : 'unsupported') : prev));
        };
        setStatus('speaking');
        setFeedback('Reading instructions aloud in your selected language.');
        window.speechSynthesis.speak(utterance);
      } catch {
        setFeedback('Read-aloud audio could not start on this device.');
      }
    },
    [isRecognitionSupported, lang, stopListening]
  );

  // Guaranteed abort/cleanup on unmount or language switch.
  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      cleanupRecognition(true);
      if (isSpeechSynthesisAvailable()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [cleanupRecognition]);

  const clearFeedback = useCallback(() => {
    setFeedback(null);
    if (status === 'error') {
      setStatus(isRecognitionSupported ? 'idle' : 'unsupported');
    }
  }, [isRecognitionSupported, status]);

  return {
    status,
    isListening: status === 'listening',
    isSpeaking: status === 'speaking',
    isRecognitionSupported,
    isTtsSupported,
    interimText,
    feedback,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
    clearFeedback,
  };
}
