import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, CheckCircle2, Globe, Moon, ShieldCheck, Sun, Wrench, UserCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { HERO_ENTRY_IMAGE } from '../data/sampleData';
import { SUPPORTED_LANGUAGES, tr } from '../data/i18n';
import { PHASE_META, SERVICE_CATEGORIES } from '../data/categories';
import { SafeImage } from './SafeImage';
import type { AccountRole } from '../types';

interface EntryScreenProps {
  onSelectRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

export const EntryScreen: React.FC<EntryScreenProps> = ({ onSelectRole }) => {
  const { lang, setLang, isDark, toggleDark, integrations } = useDurusto();
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langContainerRef = useRef<HTMLDivElement>(null);
  const langTriggerRef = useRef<HTMLButtonElement>(null);
  const langOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!langMenuOpen) return;

    const raf = window.requestAnimationFrame(() => {
      const selectedIdx = Math.max(
        0,
        SUPPORTED_LANGUAGES.findIndex((opt) => opt.code === lang)
      );
      langOptionRefs.current[selectedIdx]?.focus();
    });

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        langContainerRef.current &&
        event.target instanceof Node &&
        !langContainerRef.current.contains(event.target)
      ) {
        setLangMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [lang, langMenuOpen]);

  const closeLangMenu = (restoreFocus: boolean) => {
    setLangMenuOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => langTriggerRef.current?.focus());
    }
  };

  const handleLangKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!langMenuOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeLangMenu(true);
      return;
    }
    const count = SUPPORTED_LANGUAGES.length;
    if (count === 0) return;
    const activeEl = document.activeElement;
    const currentIdx = langOptionRefs.current.findIndex((el) => el === activeEl);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = currentIdx >= 0 ? (currentIdx + 1) % count : 0;
      langOptionRefs.current[next]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = currentIdx >= 0 ? (currentIdx - 1 + count) % count : count - 1;
      langOptionRefs.current[prev]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      langOptionRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      langOptionRefs.current[count - 1]?.focus();
    }
  };

  const phases: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <a href="#top" className="skip-link">
        Skip to main content
      </a>
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-3 sm:gap-8 sm:px-6 sm:py-3.5">
          <a href="#top" className="font-display text-base font-extrabold tracking-tight text-[var(--brand)] whitespace-nowrap shrink-0 sm:text-lg">
            DURUSTO
          </a>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--muted)]">
            <a href="#roles" className="hover:text-[var(--ink)] transition-colors whitespace-nowrap shrink-0">Get Started</a>
            <a href="#phases" className="hover:text-[var(--ink)] transition-colors whitespace-nowrap shrink-0">Services</a>
            <a href="#how-it-works" className="hover:text-[var(--ink)] transition-colors whitespace-nowrap shrink-0">Trust Process</a>
            <button
              type="button"
              onClick={() => onSelectRole('ADMIN', 'login')}
              className="hover:text-[var(--ink)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Admin
            </button>
          </nav>

          <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
            <div
              ref={langContainerRef}
              className="relative"
              onKeyDown={handleLangKeyDown}
            >
              <button
                ref={langTriggerRef}
                type="button"
                onClick={() => setLangMenuOpen((v) => !v)}
                aria-expanded={langMenuOpen}
                aria-haspopup="listbox"
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-3"
                aria-label={tr(lang, 'language')}
              >
                <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[72px] truncate sm:max-w-none">
                  {SUPPORTED_LANGUAGES.find((l) => l.code === lang)?.nativeLabel || 'English'}
                </span>
              </button>
              {langMenuOpen && (
                <div
                  role="listbox"
                  aria-label={tr(lang, 'language')}
                  className="absolute right-0 mt-2 max-h-80 w-60 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--surface-elevated)] p-1.5 shadow-lg z-40"
                >
                  {SUPPORTED_LANGUAGES.map((opt, idx) => (
                    <button
                      key={opt.code}
                      ref={(el) => {
                        langOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={lang === opt.code}
                      onClick={() => {
                        setLang(opt.code);
                        closeLangMenu(true);
                      }}
                      className={`flex min-h-[40px] w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                        lang === opt.code
                          ? 'bg-[var(--brand)] text-[var(--brand-ink)] font-semibold'
                          : 'text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <span>{opt.nativeLabel}</span>
                      <span className="opacity-70">{opt.coverage === 'COMPLETE' ? 'Full' : 'Core'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleDark}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)] transition-colors shrink-0 cursor-pointer"
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            <button
              type="button"
              onClick={() => onSelectRole('USER', 'login')}
              className="min-h-[40px] rounded-lg bg-[var(--brand)] px-3 py-2 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-4"
            >
              {tr(lang, 'loginCta')}
            </button>
          </div>
        </div>
      </header>

      <main id="top" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-16 pt-8 outline-none sm:px-6 sm:pt-12">
        {/* Hero + Role Selection Split */}
        <section id="roles" className="grid items-stretch gap-8 lg:grid-cols-12">
          <div className="flex flex-col justify-between lg:col-span-7">
            <div>
              <p className="text-sm font-medium text-[var(--brand)]">{tr(lang, 'brandTagline')}</p>
              <motion.h1
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28 }}
                className="font-display mt-3 text-balance text-3xl font-extrabold tracking-tight text-[var(--ink)] sm:text-5xl sm:leading-[1.12]"
              >
                {tr(lang, 'entryHeading')}
              </motion.h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-[var(--muted)]">
                {tr(lang, 'entrySubtitle')}
              </p>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {/* Option 1: User */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
                <div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--brand)]">
                    <UserCheck className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleUserTitle')}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{tr(lang, 'roleUserDesc')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRole('USER', 'register')}
                  className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-4 py-3 text-sm font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] transition-colors cursor-pointer"
                >
                  <span>{tr(lang, 'roleUserCta')}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>

              {/* Option 2: Service Professional */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
                <div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--ink)]">
                    <Wrench className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleProTitle')}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{tr(lang, 'roleProDesc')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRole('SERVICE_PROFESSIONAL', 'register')}
                  className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--brand)] bg-transparent px-4 py-3 text-sm font-semibold text-[var(--brand)] hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                >
                  <span>{tr(lang, 'roleProCta')}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-5 text-sm">
              <p className="text-[var(--muted)]">
                {tr(lang, 'alreadyHaveAccount')}{' '}
                <button
                  type="button"
                  onClick={() => onSelectRole('USER', 'login')}
                  className="font-semibold text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
                >
                  {tr(lang, 'loginCta')}
                </button>
              </p>
              <p className="text-xs text-[var(--muted)]">
                Firebase {integrations.firebaseConnected ? 'Connected' : 'Pending'} · Zero-cost guardrails active · Optional AI &amp; cloud media degrade safely
              </p>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative h-full min-h-[280px] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              <SafeImage
                src={HERO_ENTRY_IMAGE}
                alt="Bright modern home interior illustrating DURUSTO home repair standards"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
                <p className="text-xs font-medium text-white/80">End-to-end accountability</p>
                <p className="font-display mt-1 text-lg font-bold leading-snug">
                  Problem discovery, mutual agreement, private address gating, evidence, and permanent Repair Cards.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="mt-16 border-t border-[var(--line)] pt-12">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold text-[var(--ink)]">How trust is structured on DURUSTO</h2>
            <p className="mt-2 text-sm text-[var(--muted)]">
              A professional acceptance is only provisional until both parties confirm the exact same terms.
            </p>
          </div>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { step: '01. Discover & confirm', body: 'Describe the issue by text, voice, photo, or video. Review and confirm the recommended service before any search runs.' },
              { step: '02. Atomic reservation', body: 'Select one or more eligible professionals. First eligible acceptance wins a provisional slot; competing invites close automatically.' },
              { step: '03. Mutual agreement', body: 'Negotiate visit charge, inspection terms, and arrival privately. Exact address unlocks only after both sides confirm the same version.' },
              { step: '04. Evidence & Repair Card', body: 'Start/completion OTPs, before/after evidence, approved estimates, and customer-confirmed resolution generate a permanent Repair Card.' },
            ].map((item) => (
              <div key={item.step} className="border-t border-[var(--line)] pt-4">
                <h3 className="font-display text-base font-bold text-[var(--ink)]">{item.step}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 4-Phase Service Architecture */}
        <section id="phases" className="mt-16 border-t border-[var(--line)] pt-12">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-[var(--ink)]">Four-phase service ecosystem</h2>
              <p className="mt-2 text-sm text-[var(--muted)]">
                All 16 categories are structured from day one. Active availability always depends on verified professionals in your locality.
              </p>
            </div>
            <p className="text-xs text-[var(--muted)]">Pilot rollout: Plumbing &amp; Electrical</p>
          </div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {phases.map((p) => {
              const cats = SERVICE_CATEGORIES.filter((c) => c.phase === p);
              const meta = PHASE_META[p];
              return (
                <div key={p} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-[var(--ink)]">{meta.title}</h3>
                      <p className="mt-1 text-xs text-[var(--muted)]">{meta.rollout}</p>
                    </div>
                    {p === 1 ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-5 w-5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="mt-4 divide-y divide-[var(--line)] text-sm">
                    {cats.map((c) => (
                      <div key={c.id} className="flex items-baseline justify-between gap-4 py-2.5">
                        <span className="font-medium text-[var(--ink)]">{c.nameEn}</span>
                        <span className="text-right text-xs text-[var(--muted)]">
                          {c.pilotActive ? 'Pilot active (Sample pros)' : 'Locality onboarding'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--line)] bg-[var(--surface)] py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-[var(--muted)] sm:px-6">
          <span>DURUSTO — {tr(lang, 'brandTagline')}</span>
          <span>{tr(lang, 'demoNotice')}</span>
        </div>
      </footer>
    </div>
  );
};
