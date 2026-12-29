import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Globe, Info, Moon, Search, Sun, Wrench, UserCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { HERO_ENTRY_IMAGE } from '../data/sampleData';
import { getLanguageMeta, tr } from '../data/i18n';
import { SafeImage } from './SafeImage';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { DurustoLogo } from './DurustoLogo';
import { FindProfessionalsPanel } from './FindProfessionalsPanel';
import { VisualServiceDiscovery } from './VisualServiceDiscovery';
import { Button, Card } from './ui';
import type { AccountRole } from '../types';

interface EntryScreenProps {
  onSelectRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

export const EntryScreen: React.FC<EntryScreenProps> = ({ onSelectRole }) => {
  const {
    lang,
    openLanguagePicker,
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
  const activeLangMeta = getLanguageMeta(lang);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <a href="#top" className="skip-link">
        {tr(lang, 'entrySkipToMain')}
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
            <span className="inline-flex min-[412px]:hidden">
              <DurustoLogo variant="emblem" size="sm" />
            </span>
            <span className="hidden min-[412px]:inline-flex">
              <DurustoLogo variant="horizontal" size="sm" />
            </span>
          </a>

          <nav aria-label="Primary" className="hidden lg:flex items-center gap-6 text-sm font-medium text-[var(--muted)]">
            <button
              type="button"
              onClick={() => setGuestView('home')}
              className={`inline-flex min-h-[40px] items-center transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'home' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              {tr(lang, 'home')}
            </button>
            <button
              type="button"
              onClick={() => setGuestView('find-pros')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'find-pros' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{tr(lang, 'findProsButton')}</span>
            </button>
            <button
              type="button"
              onClick={() => setGuestView('services')}
              className={`inline-flex min-h-[40px] items-center transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                guestView === 'services' ? 'text-[var(--brand)] font-semibold' : 'hover:text-[var(--ink)]'
              }`}
            >
              {tr(lang, 'browseServices')}
            </button>
          </nav>

          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={openLanguagePicker}
              className="flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-[412px]:justify-start lg:px-3"
              aria-label={tr(lang, 'language')}
              data-testid="entry-language-trigger"
            >
              <Globe className="h-4 w-4 shrink-0 min-[412px]:h-3.5 min-[412px]:w-3.5" aria-hidden="true" />
              <span dir={activeLangMeta.dir} className="hidden min-[412px]:inline max-w-[72px] truncate lg:max-w-none">
                {activeLangMeta.nativeLabel}
              </span>
            </button>

            <Button
              variant="secondary"
              size="icon"
              onClick={toggleDark}
              aria-label={isDark ? tr(lang, 'switchToLight') : tr(lang, 'switchToDark')}
            >
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={() => onSelectRole('USER', 'login')}
              className="min-w-0 max-w-[104px] px-2.5 text-xs min-[360px]:max-w-[120px] min-[390px]:max-w-[136px] min-[360px]:px-3 sm:max-w-none sm:px-4 sm:text-sm"
            >
              <span className="truncate">{tr(lang, 'loginCta')}</span>
            </Button>
            <GlobalMenuTrigger />
          </div>
        </div>
      </header>

      <main id="top" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-28 pt-8 outline-none sm:px-6 sm:pt-12">
        {activeLangMeta.coverage !== 'COMPLETE' && (
          <div
            role="status"
            data-testid="incomplete-lang-banner"
            className="mb-5 flex items-start gap-2.5 rounded-2xl border border-[var(--amber)]/40 bg-[var(--amber-soft)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--amber-ink)]"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <span className="font-semibold" dir={activeLangMeta.dir}>
                {activeLangMeta.nativeLabel}
              </span>{' '}
              ({activeLangMeta.englishLabel}): {tr(lang, 'langFallbackNotice')}
            </div>
            <button
              type="button"
              onClick={openLanguagePicker}
              className="shrink-0 font-semibold underline cursor-pointer"
            >
              {tr(lang, 'language')}
            </button>
          </div>
        )}
        {guestView === 'find-pros' ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" onClick={() => setGuestView('home')}>
                <ArrowLeft className={`h-4 w-4 shrink-0 ${activeLangMeta.dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
                <span>{tr(lang, 'backToHome')}</span>
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setGuestView('services')}>
                {tr(lang, 'browseAllServices')}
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
              <Button variant="outline" size="md" onClick={() => setGuestView('home')}>
                <ArrowLeft className={`h-4 w-4 shrink-0 ${activeLangMeta.dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
                <span>{tr(lang, 'backToHome')}</span>
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  setSelectedServiceCategory('ALL');
                  setGuestView('find-pros');
                }}
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{tr(lang, 'findProsButton')}</span>
              </Button>
            </div>
            <VisualServiceDiscovery
              lang={lang}
              mode="browse"
              heading={tr(lang, 'browseServices')}
              subtitle={tr(lang, 'entryServicesViewSubtitle')}
              onSelectService={(catId) => {
                setSelectedServiceCategory(catId);
                setGuestView('find-pros');
              }}
              onExploreCategoryPros={(catId) => {
                setSelectedServiceCategory(catId);
                setGuestView('find-pros');
              }}
            />
          </div>
        ) : (
        <>
        {/* Hero + Role Selection Split */}
        <section id="roles" className="grid items-stretch gap-8 lg:grid-cols-12 lg:gap-10">
          <div className="flex flex-col justify-between lg:col-span-7">
            <div>
              <p className="text-[15px] font-semibold text-[var(--brand)]">{tr(lang, 'brandTagline')}</p>
              <motion.h1
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28 }}
                className="font-display mt-3 text-balance text-3xl font-extrabold tracking-tight text-[var(--ink)] sm:text-5xl sm:leading-[1.12]"
              >
                {tr(lang, 'entryHeading')}
              </motion.h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-[var(--muted)] sm:text-[17px]">
                {tr(lang, 'entrySubtitle')}
              </p>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {/* Option 1: User (Primary Customer Journey) */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--brand)]/40 bg-[var(--surface)] p-5 shadow-[var(--elev-card)] sm:p-6">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--brand)]">
                      <UserCheck className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-[var(--brand)]">
                      {tr(lang, 'entryRoleHomeownersBadge')}
                    </p>
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleUserTitle')}</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">{tr(lang, 'roleUserDesc')}</p>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => onSelectRole('USER', 'register')}
                  className="mt-6"
                >
                  <span>{tr(lang, 'roleUserCta')}</span>
                  <ArrowRight className={`h-4 w-4 shrink-0 ${activeLangMeta.dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
                </Button>
              </div>

              {/* Option 2: Service Professional */}
              <Card variant="subtle" padding="md" className="flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                      <Wrench className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-[var(--muted)]">
                      {tr(lang, 'entryRoleVerifiedBadge')}
                    </p>
                  </div>
                  <h2 className="font-display mt-4 text-xl font-bold text-[var(--ink)]">{tr(lang, 'roleProTitle')}</h2>
                  <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">{tr(lang, 'roleProDesc')}</p>
                </div>
                <Button
                  variant="outline"
                  size="lg"
                  fullWidth
                  onClick={() => onSelectRole('SERVICE_PROFESSIONAL', 'register')}
                  className="mt-6"
                >
                  <span>{tr(lang, 'roleProCta')}</span>
                  <ArrowRight className={`h-4 w-4 shrink-0 ${activeLangMeta.dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
                </Button>
              </Card>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-5 text-[15px]">
              <div className="flex flex-wrap items-center gap-2 text-[var(--muted)]">
                <span>{tr(lang, 'alreadyHaveAccount')}</span>
                <button
                  type="button"
                  onClick={() => onSelectRole('USER', 'login')}
                  className="inline-flex min-h-[44px] items-center font-semibold text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
                >
                  {tr(lang, 'loginCta')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--muted)]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedServiceCategory('ALL');
                    setGuestView('find-pros');
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>{tr(lang, 'entryBrowseSamplePros')}</span>
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => enterSandboxRole('USER')}
                  className="inline-flex min-h-[44px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
                >
                  {tr(lang, 'exploreDemo')}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative h-full min-h-[300px] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-[var(--elev-card)]">
              <SafeImage
                src={HERO_ENTRY_IMAGE}
                alt={tr(lang, 'entryHeroImageAlt')}
                loading="eager"
                fallbackMode="photo"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-6 text-white">
                <p className="text-sm font-medium text-white/85">{tr(lang, 'entryHeroEyebrow')}</p>
                <p className="font-display mt-1 text-xl font-bold leading-snug">
                  {tr(lang, 'entryHeroHeadline')}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Visual Service Discovery — 16 HD Category Photos + 100 Unique Subtype Visuals */}
        <section id="phases" className="mt-20 border-t border-[var(--line)] pt-14">
          <VisualServiceDiscovery
            lang={lang}
            mode="browse"
            heading={tr(lang, 'entryDirectoryHeading')}
            subtitle={tr(lang, 'entryDirectorySubtitle')}
            onSelectService={(catId) => {
              setSelectedServiceCategory(catId);
              setGuestView('find-pros');
            }}
            onExploreCategoryPros={(catId) => {
              setSelectedServiceCategory(catId);
              setGuestView('find-pros');
            }}
          />
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="mt-20 border-t border-[var(--line)] pt-14">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--ink)] sm:text-3xl">
              {tr(lang, 'entryTrustHeading')}
            </h2>
            <p className="mt-2 text-base leading-relaxed text-[var(--muted)]">
              {tr(lang, 'entryTrustSubtitle')}
            </p>
          </div>
          <div className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { index: '01', step: tr(lang, 'entryStep1Title'), body: tr(lang, 'entryStep1Body') },
              { index: '02', step: tr(lang, 'entryStep2Title'), body: tr(lang, 'entryStep2Body') },
              { index: '03', step: tr(lang, 'entryStep3Title'), body: tr(lang, 'entryStep3Body') },
              { index: '04', step: tr(lang, 'entryStep4Title'), body: tr(lang, 'entryStep4Body') },
            ].map((item) => (
              <div key={item.index} className="border-t border-[var(--line)] pt-5">
                <p className="font-mono-data text-sm font-semibold text-[var(--brand)] tabular-nums">{item.index}</p>
                <h3 className="font-display mt-2 text-lg font-bold text-[var(--ink)]">{item.step}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">{item.body}</p>
              </div>
            ))}
          </div>
        </section>
        </>
        )}
      </main>

      <footer className="border-t border-[var(--line)] bg-[var(--surface)] py-10">
        <div className="mx-auto max-w-6xl space-y-5 px-4 text-sm text-[var(--muted)] sm:px-6">
          <nav aria-label={tr(lang, 'entryPoliciesNavLabel')} className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {(
              [
                { id: 'terms', label: tr(lang, 'termsOfService') },
                { id: 'privacy', label: tr(lang, 'privacyPolicy') },
                { id: 'cookies', label: tr(lang, 'cookiesAndStorage') },
                { id: 'safety', label: tr(lang, 'safetyGuidelines') },
                { id: 'grievance', label: tr(lang, 'complaintsAndGrievance') },
                { id: 'data-rights', label: tr(lang, 'dataRights') },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openPolicyViewer(item.id)}
                className="inline-flex min-h-[44px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={openContactUs}
              className="inline-flex min-h-[44px] items-center font-medium text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
            >
              {tr(lang, 'contactUs')}
            </button>
            <button
              type="button"
              onClick={openHelpCenter}
              className="inline-flex min-h-[44px] items-center font-medium text-[var(--ink)] underline-offset-4 hover:text-[var(--brand)] hover:underline cursor-pointer"
            >
              {tr(lang, 'helpCentre')}
            </button>
            <button
              type="button"
              onClick={openPrivacyPreferences}
              className="inline-flex min-h-[44px] items-center font-medium text-[var(--brand)] underline-offset-4 hover:underline cursor-pointer"
            >
              {tr(lang, 'privacyPreferences')}
            </button>
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-5 text-[14px]">
            <span>DURUSTO — {tr(lang, 'brandTagline')}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span>{tr(lang, 'demoNotice')} · {tr(lang, 'entryPreLaunchPolicies')}</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
