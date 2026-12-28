import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle2, Globe, Moon, Search, ShieldCheck, Sun, Wrench, UserCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { HERO_ENTRY_IMAGE } from '../data/sampleData';
import { SUPPORTED_LANGUAGES, tr } from '../data/i18n';
import { PHASE_META, SERVICE_CATEGORIES } from '../data/categories';
import { SafeImage } from './SafeImage';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { DurustoLogo } from './DurustoLogo';
import { FindProfessionalsPanel } from './FindProfessionalsPanel';
import { Button, Card, StatusBadge } from './ui';
import type { AccountRole } from '../types';

interface EntryScreenProps {
  onSelectRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

export const EntryScreen: React.FC<EntryScreenProps> = ({ onSelectRole }) => {
  const {
    lang,
    setLang,
    isDark,
    toggleDark,
    openPolicyViewer,
    openPrivacyPreferences,
    openContactUs,
    openHelpCenter,
    guestView,
    setGuestView,
    professionals,
    enterSandboxRole,
  } = useDurusto();
  const [selectedServiceCategory, setSelectedServiceCategory] = useState<string>('ALL');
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
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-1 px-2 py-3 min-[360px]:gap-2 min-[360px]:px-3 sm:gap-3 sm:px-5 sm:py-3.5 lg:gap-8 lg:px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setGuestView('home');
            }}
            className="inline-flex min-h-[40px] items-center whitespace-nowrap shrink-0 rounded-lg"
            aria-label="DURUSTO Home"
          >
            <DurustoLogo variant="horizontal" size="sm" />
          </a>

          <nav aria-label="Primary" className="hidden lg:flex items-center gap-6 text-sm font-medium text-[var(--muted)]">
            <button
              type="button"
              onClick={() => setGuestView('home')}
              className={`inline-flex min-h-[40px] items-center transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'home' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setGuestView('find-pros')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'find-pros' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Find Professionals</span>
            </button>
            <button
              type="button"
              onClick={() => setGuestView('services')}
              className={`inline-flex min-h-[40px] items-center transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'services' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              Browse Services
            </button>
          </nav>

          <div className="flex items-center gap-1 shrink-0 min-[360px]:gap-1.5 sm:gap-2">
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
                className="flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-[412px]:justify-start lg:px-3"
                aria-label={tr(lang, 'language')}
              >
                <Globe className="h-4 w-4 shrink-0 min-[412px]:h-3.5 min-[412px]:w-3.5" aria-hidden="true" />
                <span className="hidden min-[412px]:inline max-w-[58px] truncate lg:max-w-none">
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

            <Button
              variant="secondary"
              size="icon"
              onClick={toggleDark}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={() => onSelectRole('USER', 'login')}
              className="px-2.5 text-xs min-[360px]:px-3 sm:px-4 sm:text-sm"
            >
              {tr(lang, 'loginCta')}
            </Button>
            <GlobalMenuTrigger />
          </div>
        </div>
      </header>

      <main id="top" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-28 pt-8 outline-none sm:px-6 sm:pt-12">
        {guestView === 'find-pros' ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" onClick={() => setGuestView('home')}>
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Back to Home</span>
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setGuestView('services')}>
                Browse All Services
              </Button>
            </div>
            <FindProfessionalsPanel
              professionals={professionals}
              mode="guest"
              isDemoData
              initialCategoryId={selectedServiceCategory}
              onGuestSignIn={() => onSelectRole('USER', 'login')}
              onGuestExploreDemo={() => enterSandboxRole('USER')}
            />
          </div>
        ) : guestView === 'services' ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" onClick={() => setGuestView('home')}>
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Back to Home</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setSelectedServiceCategory('ALL');
                  setGuestView('find-pros');
                }}
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Find Professionals</span>
              </Button>
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[var(--ink)] sm:text-3xl">
                Browse Services
              </h1>
              <p className="mt-1.5 text-sm text-[var(--muted)]">
                Choose any category to view matching sample professionals right away.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {SERVICE_CATEGORIES.map((cat) => (
                <Card key={cat.id} padding="md" className="flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-base font-bold text-[var(--ink)]">{cat.nameEn}</h2>
                      <StatusBadge
                        tone={cat.pilotActive ? 'success' : 'neutral'}
                        label={cat.pilotActive ? 'Sample pros' : 'Upcoming'}
                        showIcon={false}
                      />
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">{cat.shortDesc}</p>
                  </div>
                  <Button
                    variant={cat.pilotActive ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() => {
                      setSelectedServiceCategory(cat.id);
                      setGuestView('find-pros');
                    }}
                  >
                    <span>Explore {cat.nameEn}</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Button>
                </Card>
              ))}
            </div>
          </div>
        ) : (
        <>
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
              {/* Option 1: User (Primary Customer Journey) */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--brand)]/40 bg-[var(--surface)] p-5 sm:p-6">
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--brand)]">
                      <UserCheck className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <StatusBadge tone="brand" label="Homeowners & Offices" showIcon={false} />
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleUserTitle')}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{tr(lang, 'roleUserDesc')}</p>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => onSelectRole('USER', 'register')}
                  className="mt-6"
                >
                  <span>{tr(lang, 'roleUserCta')}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Button>
              </div>

              {/* Option 2: Service Professional */}
              <Card variant="subtle" padding="md" className="flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]">
                      <Wrench className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <StatusBadge tone="neutral" label="Verified Partners" showIcon={false} />
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleProTitle')}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{tr(lang, 'roleProDesc')}</p>
                </div>
                <Button
                  variant="outline"
                  size="lg"
                  fullWidth
                  onClick={() => onSelectRole('SERVICE_PROFESSIONAL', 'register')}
                  className="mt-6"
                >
                  <span>{tr(lang, 'roleProCta')}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Button>
              </Card>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-5 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-[var(--muted)]">
                <span>{tr(lang, 'alreadyHaveAccount')}</span>
                <button
                  type="button"
                  onClick={() => onSelectRole('USER', 'login')}
                  className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
                >
                  {tr(lang, 'loginCta')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedServiceCategory('ALL');
                    setGuestView('find-pros');
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Browse sample professionals</span>
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => enterSandboxRole('USER')}
                  className="inline-flex min-h-[40px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
                >
                  Explore Demo
                </button>
              </div>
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
              { index: '01', step: 'Discover & confirm', body: 'Describe the issue by text, voice, photo, or video. Review and confirm the recommended service before any search runs.' },
              { index: '02', step: 'Atomic reservation', body: 'Select one or more eligible professionals. First eligible acceptance wins a provisional slot; competing invites close automatically.' },
              { index: '03', step: 'Mutual agreement', body: 'Negotiate visit charge, inspection terms, and arrival privately. Exact address unlocks only after both sides confirm the same version.' },
              { index: '04', step: 'Evidence & Repair Card', body: 'Start/completion OTPs, before/after evidence, approved estimates, and customer-confirmed resolution generate a permanent Repair Card.' },
            ].map((item) => (
              <div key={item.index} className="border-t border-[var(--line)] pt-4">
                <p className="font-mono-data text-xs font-semibold text-[var(--brand)] tabular-nums">{item.index}</p>
                <h3 className="font-display mt-1 text-base font-bold text-[var(--ink)]">{item.step}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Service Categories */}
        <section id="phases" className="mt-16 border-t border-[var(--line)] pt-12">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-[var(--ink)]">Home &amp; commercial service directory</h2>
              <p className="mt-2 text-sm text-[var(--muted)]">
                All 16 categories organized for clear discovery. Active availability depends on verified professionals in your locality.
              </p>
            </div>
            <StatusBadge tone="brand" label="Plumbing & Electrical open in sample directory" showIcon={false} />
          </div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {phases.map((p) => {
              const cats = SERVICE_CATEGORIES.filter((c) => c.phase === p);
              const meta = PHASE_META[p];
              return (
                <Card key={p} variant="default" padding="md">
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
                </Card>
              );
            })}
          </div>
        </section>
        </>
        )}
      </main>

      <footer className="border-t border-[var(--line)] bg-[var(--surface)] py-8">
        <div className="mx-auto max-w-6xl space-y-4 px-4 text-xs text-[var(--muted)] sm:px-6">
          <nav aria-label="Policies and legal information" className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {(
              [
                { id: 'terms', label: 'Terms of Service' },
                { id: 'privacy', label: 'Privacy Policy' },
                { id: 'cookies', label: 'Cookies & Storage' },
                { id: 'safety', label: 'Safety Guidelines' },
                { id: 'grievance', label: 'Complaints & Grievance' },
                { id: 'data-rights', label: 'Data Rights' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openPolicyViewer(item.id)}
                className="inline-flex min-h-[40px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={openContactUs}
              className="inline-flex min-h-[40px] items-center font-medium text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
            >
              Contact Us
            </button>
            <button
              type="button"
              onClick={openHelpCenter}
              className="inline-flex min-h-[40px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
            >
              Help Centre
            </button>
            <button
              type="button"
              onClick={openPrivacyPreferences}
              className="inline-flex min-h-[40px] items-center font-medium text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
            >
              Privacy Preferences
            </button>
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
            <span>DURUSTO — {tr(lang, 'brandTagline')}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span>{tr(lang, 'demoNotice')} · Pre-launch edition policies.</span>
              <button
                type="button"
                onClick={() => onSelectRole('ADMIN', 'login')}
                className="inline-flex min-h-[36px] items-center font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:underline cursor-pointer"
              >
                Admin Portal
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
