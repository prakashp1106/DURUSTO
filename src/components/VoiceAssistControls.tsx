import React from 'react';
import {
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguageMeta, tf, tr } from '../data/i18n';
import {
  buildSpokenFieldPrompt,
  getFieldInstruction,
  hasNativeFieldInstructions,
  type FieldInstructionId,
} from '../data/fieldInstructions';
import {
  isSensitiveFieldForSpeech,
  type SpeechInsertMode,
} from '../lib/speechEngine';
import {
  mergeTranscriptWithExistingText,
  useSpeechRecognition,
  useSpeechSynthesis,
} from '../lib/voiceAssist';

interface VoiceInstructionButtonProps {
  lang: string;
  fieldId?: FieldInstructionId;
  /** Optional custom spoken text when not bound to a standard FieldInstructionId. */
  customText?: string;
  label?: string;
  compact?: boolean;
  onNotice?: (message: string | null) => void;
}

/**
 * Reusable Read-Aloud speaker control that reads context-aware instructions
 * (what, why, example, required/optional, restrictions) in the active language.
 * Features >=40px touch floor, safe pause/resume, stop, processing spinner, and retry.
 */
export const VoiceInstructionButton: React.FC<VoiceInstructionButtonProps> = ({
  lang,
  fieldId,
  customText,
  label,
  compact = true,
  onNotice,
}) => {
  const tts = useSpeechSynthesis({ lang });
  const textToSpeak = customText || (fieldId ? buildSpokenFieldPrompt(fieldId, lang) : '');
  const isNativeAudioAvailable = Boolean(customText) || hasNativeFieldInstructions(lang);
  const meta = getLanguageMeta(lang);
  const isActive = tts.isSpeaking || tts.isPaused;
  const ariaLabel = isActive
    ? tr(lang, 'voiceStopReading')
    : label || tr(lang, 'voiceReadAloud');

  const handleClick = () => {
    if (isActive) {
      tts.stop();
      onNotice?.(null);
      return;
    }
    if (!isNativeAudioAvailable) {
      onNotice?.(
        tf(lang, 'voiceNativeAudioUnavailable', {
          language: `${meta.nativeLabel} (${meta.englishLabel})`,
        })
      );
      return;
    }
    tts.speak(textToSpeak);
  };

  React.useEffect(() => {
    if (tts.feedback) onNotice?.(tts.feedback);
  }, [onNotice, tts.feedback]);

  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {isActive && (
        <button
          type="button"
          onClick={() => (tts.isPaused ? tts.resume() : tts.pause())}
          aria-label={tts.isPaused ? 'Resume reading' : 'Pause reading'}
          title={tts.isPaused ? 'Resume reading' : 'Pause reading'}
          data-testid={fieldId ? `voice-pause-${fieldId}` : 'voice-pause-btn'}
          className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--brand)] transition-colors hover:border-[var(--brand)] hover:bg-[var(--brand)]/10 cursor-pointer"
        >
          {tts.isPaused ? (
            <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Pause className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
        </button>
      )}
      {tts.status === 'error' && (
        <button
          type="button"
          onClick={() => tts.retry()}
          aria-label="Retry read aloud"
          title="Retry read aloud"
          data-testid={fieldId ? `voice-retry-tts-${fieldId}` : 'voice-retry-tts-btn'}
          className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--amber)]/50 bg-[var(--amber-soft)] text-[var(--amber-ink)] transition-colors hover:border-[var(--amber)] cursor-pointer"
        >
          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        onClick={handleClick}
        aria-label={ariaLabel}
        aria-pressed={isActive}
        aria-busy={tts.isProcessing || undefined}
        title={ariaLabel}
        data-testid={fieldId ? `voice-read-${fieldId}` : 'voice-read-btn'}
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer ${
          compact
            ? 'h-10 w-10 min-h-[40px] min-w-[40px]'
            : 'min-h-[40px] max-w-full px-3.5 text-xs font-medium'
        } ${
          isActive
            ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
            : 'border-[var(--line)] bg-[var(--surface)] text-[var(--brand)] hover:border-[var(--brand)] hover:bg-[var(--brand)]/10'
        }`}
      >
        {tts.isProcessing ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        ) : isActive ? (
          <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        {!compact && <span className="truncate">{ariaLabel}</span>}
      </button>
    </span>
  );
};

interface SpeechInputButtonProps {
  lang: string;
  currentValue: string;
  onValueChange: (nextValue: string) => void;
  fieldId?: FieldInstructionId;
  compact?: boolean;
  disabled?: boolean;
  showModeToggle?: boolean;
  onNotice?: (message: string | null) => void;
  onInterim?: (text: string) => void;
}

/**
 * Reusable Microphone / Speech-to-Text control.
 * - Preserves existing typed text in Append mode (default) or replaces in Replace mode.
 * - Inserts editable transcription only — never submits forms automatically.
 * - Strictly refuses to render on password/OTP/token fields.
 * - >=40px touch targets, processing/listening states, and inline retry on error.
 */
export const SpeechInputButton: React.FC<SpeechInputButtonProps> = ({
  lang,
  currentValue,
  onValueChange,
  fieldId,
  compact = true,
  disabled = false,
  showModeToggle = false,
  onNotice,
  onInterim,
}) => {
  const latestValueRef = React.useRef(currentValue);
  latestValueRef.current = currentValue;

  const rec = useSpeechRecognition({
    lang,
    defaultMode: 'append',
    onFinalTranscript: (transcript, mode: SpeechInsertMode) => {
      const next = mergeTranscriptWithExistingText(latestValueRef.current, transcript, mode);
      onValueChange(next);
    },
  });

  React.useEffect(() => {
    onInterim?.(rec.interimText);
  }, [onInterim, rec.interimText]);

  React.useEffect(() => {
    if (rec.feedback) onNotice?.(rec.feedback);
  }, [onNotice, rec.feedback]);

  // Defense-in-depth: never expose microphone dictation on sensitive credential fields.
  if (isSensitiveFieldForSpeech(fieldId)) {
    return null;
  }

  const meta = getLanguageMeta(lang);
  const title = rec.isListening
    ? tr(lang, 'voiceStopListening')
    : tf(lang, 'voiceListenTooltip', { language: meta.nativeLabel });

  const shouldShowModeSwitch =
    showModeToggle && (rec.isListening || currentValue.trim().length > 0);

  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {shouldShowModeSwitch && (
        <button
          type="button"
          onClick={() => rec.setMode(rec.mode === 'append' ? 'replace' : 'append')}
          aria-label={`Speech insert mode: ${rec.mode}. Click to switch to ${rec.mode === 'append' ? 'replace' : 'append'}.`}
          title={`Insert mode: ${rec.mode === 'append' ? 'Append to existing text' : 'Replace existing text'}`}
          data-testid={fieldId ? `voice-mode-${fieldId}` : 'voice-mode-btn'}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
        >
          {rec.mode === 'append' ? '+Add' : 'Swap'}
        </button>
      )}
      {rec.status === 'error' && (
        <button
          type="button"
          onClick={() => rec.retry()}
          aria-label="Retry voice input"
          title="Retry voice input"
          data-testid={fieldId ? `voice-retry-mic-${fieldId}` : 'voice-retry-mic-btn'}
          className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-[var(--amber)]/50 bg-[var(--amber-soft)] text-[var(--amber-ink)] transition-colors hover:border-[var(--amber)] cursor-pointer"
        >
          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => (rec.isListening ? rec.stop() : rec.start())}
        aria-label={title}
        aria-pressed={rec.isListening}
        aria-busy={rec.isProcessing || undefined}
        title={title}
        data-testid={fieldId ? `voice-mic-${fieldId}` : 'voice-mic-btn'}
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
          compact
            ? 'h-10 w-10 min-h-[40px] min-w-[40px]'
            : 'min-h-[40px] max-w-full px-3.5 text-xs font-medium'
        } ${
          rec.isListening
            ? 'border-[var(--danger)] bg-[var(--danger)] text-white animate-pulse'
            : !rec.isLocaleSupported
              ? 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--muted)]'
              : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)] hover:text-[var(--brand)]'
        }`}
      >
        {rec.isProcessing ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        ) : rec.isListening ? (
          <Square className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden="true" />
        ) : (
          <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        {!compact && (
          <span className="truncate">
            {rec.isListening ? tr(lang, 'voiceStopListening') : tr(lang, 'voiceButton')}
          </span>
        )}
      </button>
    </span>
  );
};

interface AssistedFieldHeaderProps {
  fieldId: FieldInstructionId;
  lang: string;
  labelOverride?: string;
  required?: boolean;
  htmlFor?: string;
  showMic?: boolean;
  currentValue?: string;
  onValueChange?: (next: string) => void;
  showInlineHelp?: boolean;
}

/**
 * Step-by-step accessible form field header combining localized label,
 * required/optional label, Read-Aloud speaker control (with pause/resume/stop/retry),
 * optional Mic control (with append/replace toggle, never shown on password fields),
 * and readable contextual explanation + example.
 */
export const AssistedFieldHeader: React.FC<AssistedFieldHeaderProps> = ({
  fieldId,
  lang,
  labelOverride,
  required,
  htmlFor,
  showMic = false,
  currentValue = '',
  onValueChange,
  showInlineHelp = true,
}) => {
  const info = getFieldInstruction(fieldId, lang);
  const isReq = required ?? info.required;
  const allowMic = showMic && Boolean(onValueChange) && !isSensitiveFieldForSpeech(fieldId);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [interim, setInterim] = React.useState('');

  React.useEffect(() => {
    setNotice(null);
    setInterim('');
  }, [lang]);

  return (
    <div className="mb-1.5 min-w-0 w-full space-y-1.5">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 pt-2">
          {htmlFor ? (
            <label
              htmlFor={htmlFor}
              className="min-w-0 text-[15px] font-semibold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]"
            >
              {labelOverride || info.label}
            </label>
          ) : (
            <span className="min-w-0 text-[15px] font-semibold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">
              {labelOverride || info.label}
            </span>
          )}
          <span
            className={`shrink-0 text-[13px] font-medium ${
              isReq ? 'text-[var(--danger-ink)]' : 'text-[var(--muted)]'
            }`}
          >
            ({isReq ? tr(lang, 'required') : tr(lang, 'optional')})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <VoiceInstructionButton
            lang={lang}
            fieldId={fieldId}
            onNotice={setNotice}
          />
          {allowMic && onValueChange && (
            <SpeechInputButton
              lang={lang}
              fieldId={fieldId}
              currentValue={currentValue}
              onValueChange={onValueChange}
              showModeToggle
              onNotice={setNotice}
              onInterim={setInterim}
            />
          )}
        </div>
      </div>

      {showInlineHelp && (
        <p className="min-w-0 text-[14px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
          {info.explanation} <span className="opacity-90">{info.example}</span>
        </p>
      )}
      {interim && (
        <p aria-live="polite" className="min-w-0 text-[14px] font-medium text-[var(--brand)] [overflow-wrap:anywhere]">
          {tr(lang, 'voiceListeningNow')}: “{interim}”
        </p>
      )}
      {notice && (
        <p role="status" className="min-w-0 text-[14px] font-medium text-[var(--amber-ink)] [overflow-wrap:anywhere]">
          {notice}
        </p>
      )}
    </div>
  );
};
