import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Globe,
  Search,
  X,
  ArrowRight,
  Moon,
  Sun,
} from 'lucide-react';
import {
  filterLanguages,
  getLanguageMeta,
  tf,
  tr,
  type LanguageOption,
} from '../data/i18n';
import {
  getPackLoadError,
  getPackLoadState,
  loadLanguagePack,
} from '../lib/languagePackManager';
import { DurustoLogo } from './DurustoLogo';
import { Dialog } from './ui';

interface LanguageListContentProps {
  selectedCode: string;
  onSelect: (code: string) => void;
  previewLang: string;
  autoFocusSearch?: boolean;
}

const LanguageCard: React.FC<{
  option: LanguageOption;
  selected: boolean;
  onChoose: (code: string) => void;
}> = ({ option, selected, onChoose }) => {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      data-lang-option={option.code}
      onClick={() => onChoose(option.code)}
      className={`group flex min-h-[68px] w-full items-center justify-between gap-2 rounded-2xl border px-3 py-3 text-start transition-colors cursor-pointer sm:px-3.5 ${
        selected
          ? 'border-[var(--brand)] bg-[var(--brand)]/10 ring-1 ring-[var(--brand)]'
          : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--brand)]/60 hover:bg-[var(--surface-subtle)]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <p
          dir={option.dir}
          lang={option.locale}
          style={{ fontFamily: option.fontStack }}
          className="text-base font-bold leading-snug tracking-normal text-[var(--ink)] break-words sm:text-lg"
        >
          {option.nativeLabel}
        </p>
        <p className="mt-0.5 truncate text-xs font-medium text-[var(--muted)]">
          {option.englishLabel}
        </p>
      </div>
      <span
        aria-hidden="true"
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
          selected
            ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
            : 'border-[var(--line)] bg-[var(--bg)] text-transparent group-hover:border-[var(--brand)]/50'
        }`}
      >
        <Check className="h-3 w-3 stroke-[2.5]" />
      </span>
    </button>
  );
};

export const LanguageListContent: React.FC<LanguageListContentProps> = ({
  selectedCode,
  onSelect,
  previewLang,
  autoFocusSearch = false,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocusSearch) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 80);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [autoFocusSearch]);

  const filtered = useMemo(() => filterLanguages(query), [query]);

  return (
    <div className="space-y-4">
      {/* Search bar */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr(previewLang, 'langSearchPlaceholder')}
          aria-label={tr(previewLang, 'langSearchPlaceholder')}
          className="min-h-[48px] w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] ps-10 pe-11 text-base text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]/40"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            aria-label={tr(previewLang, 'langClearSearch')}
            className="absolute end-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-10 text-center">
          <p className="text-sm font-semibold text-[var(--ink)]">
            {tr(previewLang, 'langNoResults')}
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-3 inline-flex min-h-[40px] items-center rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--brand)] hover:border-[var(--brand)] cursor-pointer"
          >
            {tr(previewLang, 'langClearSearch')}
          </button>
        </div>
      ) : (
        <div
          role="listbox"
          aria-label={tr(previewLang, 'language')}
          className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2.5 md:grid-cols-[repeat(3,minmax(0,1fr))] lg:grid-cols-[repeat(4,minmax(0,1fr))] [&>*]:min-w-0"
        >
          {filtered.map((opt) => (
            <LanguageCard
              key={opt.code}
              option={opt}
              selected={opt.code === selectedCode}
              onChoose={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface LanguageSelectionScreenProps {
  initialLang: string;
  isDark: boolean;
  onToggleDark: () => void;
  onConfirm: (code: string) => void;
}

/**
 * Dedicated first-visit language selection experience shown AFTER BrandIntroSplash
 * and strictly BEFORE the Privacy Preferences / Consent banner.
 * Clean compact two-column mobile grid with native + English names only.
 */
export const LanguageSelectionScreen: React.FC<LanguageSelectionScreenProps> = ({
  initialLang,
  isDark,
  onToggleDark,
  onConfirm,
}) => {
  const [selectedCode, setSelectedCode] = useState(initialLang);
  const [bundleTick, setBundleTick] = useState(0);

  const handleSelect = (code: string) => {
    setSelectedCode(code);
    void loadLanguagePack(code).then(() => setBundleTick((n) => n + 1));
  };

  useEffect(() => {
    void loadLanguagePack(selectedCode).then(() => setBundleTick((n) => n + 1));
  }, [selectedCode]);

  const meta = getLanguageMeta(selectedCode);
  const packState = getPackLoadState(selectedCode);
  const packError = getPackLoadError(selectedCode);

  return (
    <div
      key={`lang-screen-${bundleTick}`}
      dir={meta.dir}
      data-testid="durusto-language-gate"
      className="flex min-h-[100dvh] flex-col bg-[var(--bg)] text-[var(--ink)]"
    >
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <DurustoLogo variant="horizontal" size="sm" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label={isDark ? tr(selectedCode, 'switchToLight') : tr(selectedCode, 'switchToDark')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-3 pb-32 pt-6 sm:px-6 sm:pt-10">
        <div className="mb-5 max-w-2xl">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand)]">
            <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{tr(selectedCode, 'langStepBadge')}</span>
          </p>
          <h1 className="font-display mt-1.5 text-2xl font-extrabold tracking-tight text-[var(--ink)] sm:text-4xl">
            {tr(selectedCode, 'langSelectTitle')}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)] sm:text-base">
            {tr(selectedCode, 'langSelectSubtitle')}
          </p>
        </div>

        <LanguageListContent
          selectedCode={selectedCode}
          onSelect={handleSelect}
          previewLang={selectedCode}
        />
      </main>

      {/* Sticky safe-area confirmation bar */}
      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--line)] bg-[var(--surface-elevated)]/95 px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[var(--ink)]">
              {tr(selectedCode, 'langSelectedLabel')}: <span dir={meta.dir} style={{ fontFamily: meta.fontStack }}>{meta.nativeLabel}</span> ({meta.englishLabel})
            </p>
            <p className="truncate text-[11px] text-[var(--muted)]">
              {packState === 'loading'
                ? tf(selectedCode, 'langPackLoading', { language: meta.nativeLabel })
                : packError
                  ? tf(selectedCode, 'langPackLoadError', { language: meta.nativeLabel })
                  : tr(selectedCode, 'langChangeAnytime')}
            </p>
          </div>
          <button
            type="button"
            data-testid="durusto-language-confirm"
            onClick={() => onConfirm(selectedCode)}
            className="inline-flex min-h-[48px] w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-6 text-sm font-bold text-[var(--brand-ink)] transition-colors hover:bg-[var(--brand-hover)] cursor-pointer sm:w-auto"
          >
            <span>{tf(selectedCode, 'langProceedToPrivacy', { language: meta.nativeLabel })}</span>
            <ArrowRight className={`h-4 w-4 shrink-0 ${meta.dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>
  );
};

interface LanguagePickerModalProps {
  open: boolean;
  onClose: () => void;
  currentLang: string;
  onSelectLang: (code: string) => void;
}

/**
 * Full-screen mobile / spacious desktop language switcher dialog.
 * Replaces narrow clipped dropdowns everywhere in the app.
 */
export const LanguagePickerModal: React.FC<LanguagePickerModalProps> = ({
  open,
  onClose,
  currentLang,
  onSelectLang,
}) => {
  const [draft, setDraft] = useState(currentLang);
  const [loadingCode, setLoadingCode] = useState<string | null>(null);

  useEffect(() => {
    if (open) setDraft(currentLang);
  }, [currentLang, open]);

  const handleChoose = async (code: string) => {
    setDraft(code);
    setLoadingCode(code);
    await loadLanguagePack(code);
    setLoadingCode(null);
    onSelectLang(code);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="fullscreen-mobile"
      maxWidthClass="max-w-4xl"
      title={tr(currentLang, 'langSelectTitle')}
      description={tr(currentLang, 'langSelectSubtitle')}
    >
      <LanguageListContent
        selectedCode={draft}
        onSelect={(c) => void handleChoose(c)}
        previewLang={currentLang}
        autoFocusSearch
      />
      {loadingCode && (
        <p role="status" className="mt-3 text-center text-xs font-medium text-[var(--brand)]">
          {tf(currentLang, 'langPackLoading', { language: getLanguageMeta(loadingCode).nativeLabel })}
        </p>
      )}
    </Dialog>
  );
};
