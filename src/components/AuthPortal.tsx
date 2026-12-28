import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Info, Loader2 } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { SERVICE_CATEGORIES } from '../data/categories';
import { SUPPORTED_LANGUAGES } from '../data/i18n';
import { ADMIN_EMAIL } from '../lib/firebase';
import { Button, Card, ErrorState, FormField, Input, Select, StatusBadge, Textarea } from './ui';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { GoogleGIcon } from './GoogleGIcon';
import { DurustoLogo } from './DurustoLogo';
import type { AccountRole } from '../types';

interface AuthPortalProps {
  role: AccountRole;
  initialMode: 'register' | 'login';
  onBack: () => void;
  onSwitchRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const AuthPortal: React.FC<AuthPortalProps> = ({ role, initialMode, onBack, onSwitchRole }) => {
  const { lang, signInWithGoogle, registerUserAccount, registerProAccount, enterSandboxRole, openPolicyViewer } = useDurusto();
  const [mode, setMode] = useState<'register' | 'login'>(role === 'ADMIN' ? 'login' : initialMode);

  useEffect(() => {
    setMode(role === 'ADMIN' ? 'login' : initialMode);
  }, [initialMode, role]);
  const [busyAction, setBusyAction] = useState<'google' | 'form' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // Common form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(lang);
  const [locality, setLocality] = useState('Indiranagar, Bengaluru');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [aiConsentOptIn, setAiConsentOptIn] = useState(false);

  // Professional-only onboarding fields
  const [residentialAddress, setResidentialAddress] = useState('');
  const [primaryCategory, setPrimaryCategory] = useState('plumbing');
  const [selectedSubs, setSelectedSubs] = useState<string[]>(['Water leakage', 'Tap and pipe repair']);
  const [skillsText, setSkillsText] = useState('Pipe leak diagnosis, Bathroom fitting replacement');
  const [yearsExperience, setYearsExperience] = useState('5');
  const [visitCharge, setVisitCharge] = useState('150');
  const [description, setDescription] = useState('');
  const [workingDays, setWorkingDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const [workingHours, setWorkingHours] = useState('09:00 – 19:00');

  const selectedCatObj = SERVICE_CATEGORIES.find((c) => c.id === primaryCategory) || SERVICE_CATEGORIES[0];

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    setBusyAction('google');
    try {
      await signInWithGoogle(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setBusyAction(null);
    }
  };

  const toggleSub = (sub: string) => {
    setSelectedSubs((prev) => (prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]));
  };

  const toggleDay = (d: string) => {
    setWorkingDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setFieldErrors({});

    if (mode === 'login') {
      const nextErrors: Record<string, string> = {};
      if (!email.trim()) nextErrors.email = 'Enter your email address.';
      if (!password) nextErrors.password = 'Enter your password.';
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        setError('Please enter your email and password, or continue with Google or Demo Experience.');
        return;
      }
      setNotice(
        'Email and password sign-in is not yet enabled on this service. Please use Continue with Google above, or explore the Demo Experience below.'
      );
      return;
    }

    const nextErrors: Record<string, string> = {};
    if (!fullName.trim()) {
      nextErrors.fullName =
        role === 'SERVICE_PROFESSIONAL' ? 'Full legal name is required.' : 'Full name is required.';
    }
    if (!email.trim()) nextErrors.email = 'Email address is required.';
    if (!mobile.trim()) nextErrors.mobile = 'Mobile number is required.';
    if (password.length < 8) nextErrors.password = 'Password must be at least 8 characters long.';
    if (password !== confirmPassword) nextErrors.confirmPassword = 'Passwords do not match.';
    if (!termsAccepted) nextErrors.termsAccepted = 'Accept the Terms and Privacy Policy to continue.';
    if (role === 'SERVICE_PROFESSIONAL') {
      if (!residentialAddress.trim()) {
        nextErrors.residentialAddress =
          'Residential address is required for private verification records.';
      }
      if (selectedSubs.length === 0) {
        nextErrors.selectedSubs = 'Select at least one qualified subcategory.';
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError('Please review the highlighted fields before continuing.');
      return;
    }

    setBusyAction('form');
    try {
      if (role === 'USER') {
        await registerUserAccount(
          {
            displayName: fullName.trim(),
            email: email.trim(),
            mobile: mobile.trim(),
            preferredLanguage,
            preferredLocality: locality.trim(),
            termsAccepted,
            aiConsentOptIn,
          },
          true
        );
      } else if (role === 'SERVICE_PROFESSIONAL') {
        await registerProAccount(
          {
            legalName: fullName.trim(),
            displayName: fullName.trim(),
            email: email.trim(),
            mobile: mobile.trim(),
            residentialAddress: residentialAddress.trim(),
            locality: locality.trim(),
            primaryCategory,
            subcategories: selectedSubs,
            skills: skillsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            yearsExperience: Math.max(0, Number(yearsExperience) || 0),
            description: description.trim() || `Qualified ${selectedCatObj.nameEn} specialist.`,
            visitCharge: Math.max(0, Number(visitCharge) || 150),
            workingDays,
            workingHours,
            preferredLanguage,
            termsAccepted,
          },
          true
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="border-b border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onBack}
            className="flex min-h-[40px] items-center gap-2 text-sm font-medium text-[var(--muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[40px] items-center rounded-lg cursor-pointer"
            aria-label="DURUSTO Home"
          >
            <DurustoLogo variant="horizontal" size="sm" />
          </button>
          <GlobalMenuTrigger />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <Card variant="default" padding="lg">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[var(--brand)]">
                {role === 'USER'
                  ? 'User Account'
                  : role === 'SERVICE_PROFESSIONAL'
                    ? 'Service Professional Onboarding'
                    : 'Admin Governance Portal'}
              </p>
              <h1 className="font-display mt-1 text-2xl font-bold text-[var(--ink)]">
                {role === 'ADMIN'
                  ? 'Sign in to Admin Console'
                  : mode === 'register'
                    ? role === 'USER'
                      ? 'Create your customer account'
                      : 'Apply as a Service Professional'
                    : `Log in as ${role === 'USER' ? 'User' : 'Service Professional'}`}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                {role === 'SERVICE_PROFESSIONAL'
                  ? 'New applicants are held in Verification Pending and cannot receive service requests until eligibility is reviewed.'
                  : role === 'ADMIN'
                    ? `Privileged access is restricted to verified admin email (${ADMIN_EMAIL}) or accounts with a server-issued admin claim in live mode.`
                    : 'Simple customer verification—no unnecessary sensitive ID documents required.'}
              </p>
            </div>

            {role !== 'ADMIN' && (
              <div className="flex items-center gap-1 rounded-xl bg-[var(--surface-subtle)] p-1 shrink-0" role="group" aria-label="Account mode">
                <button
                  type="button"
                  aria-pressed={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setError('');
                    setNotice('');
                    setFieldErrors({});
                  }}
                  className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'register' ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Register
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setNotice('');
                    setFieldErrors({});
                  }}
                  className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'login' ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Log in
                </button>
              </div>
            )}
          </div>

          {/* Clear separation: Secure Google Sign-In vs Demo Experience */}
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col justify-between rounded-2xl border border-[var(--brand)]/40 bg-[var(--surface)] p-4">
              <div>
                <StatusBadge tone="success" label="Secure Sign-In" />
                <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
                  Sign in with your Google account for your saved bookings, history, and preferences. Signing in does <strong>not</strong> accept Terms or enable optional automated features automatically — you always review and choose explicitly.
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                aria-busy={busyAction === 'google' || undefined}
                onClick={handleGoogleSignIn}
                className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#747775]/45 bg-white px-4 py-2.5 text-sm font-semibold text-[#1f1f1f] transition-colors hover:bg-[#f8f9fa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {busyAction === 'google' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#1f1f1f] shrink-0" aria-hidden="true" />
                ) : (
                  <GoogleGIcon className="h-[18px] w-[18px] shrink-0" />
                )}
                <span>Continue with Google</span>
              </button>
            </div>

            <Card variant="subtle" padding="sm" className="flex flex-col justify-between">
              <div>
                <StatusBadge tone="warning" label="Demo Experience" />
                <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
                  Explore DURUSTO using sample profiles and bookings stored only in this browser. Nothing is added to live accounts.
                </p>
              </div>
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                disabled={busyAction !== null}
                onClick={() => enterSandboxRole(role)}
                className="mt-4"
              >
                <span>
                  {role === 'ADMIN'
                    ? 'Explore Admin Demo'
                    : `Explore ${role === 'USER' ? 'Customer' : 'Professional'} Demo`}
                </span>
              </Button>
            </Card>
          </div>

          {error && (
            <ErrorState compact message={error} onDismiss={() => setError('')} className="mt-5" />
          )}

          {notice && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-3.5 text-sm text-[var(--amber-ink)]" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {role !== 'ADMIN' && (
            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5 border-t border-[var(--line)] pt-6">
              <p className="text-xs text-[var(--muted)]">
                {mode === 'register'
                  ? 'Registration below creates a browser-only demo profile so you can explore the complete onboarding and verification steps.'
                  : 'Use Continue with Google for your account, or check email/password sign-in availability below.'}
              </p>

              <div className="grid gap-4 sm:grid-cols-2">
                {mode === 'register' && (
                  <FormField
                    label={role === 'SERVICE_PROFESSIONAL' ? 'Full Legal Name' : 'Full Name'}
                    required
                    error={fieldErrors.fullName}
                  >
                    {(fp) => (
                      <Input
                        {...fp}
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          clearFieldError('fullName');
                        }}
                        placeholder={role === 'SERVICE_PROFESSIONAL' ? 'As on official ID record' : 'Your full name'}
                      />
                    )}
                  </FormField>
                )}

                <FormField label="Email" required error={fieldErrors.email}>
                  {(fp) => (
                    <Input
                      {...fp}
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearFieldError('email');
                      }}
                      placeholder="name@example.com"
                    />
                  )}
                </FormField>

                {mode === 'register' && (
                  <FormField label="Mobile Number" required error={fieldErrors.mobile}>
                    {(fp) => (
                      <Input
                        {...fp}
                        type="tel"
                        autoComplete="tel"
                        value={mobile}
                        onChange={(e) => {
                          setMobile(e.target.value);
                          clearFieldError('mobile');
                        }}
                        placeholder="+91 98XXXXXXXX"
                      />
                    )}
                  </FormField>
                )}

                <FormField
                  label="Password"
                  required
                  hint={mode === 'register' ? 'Minimum 8 characters.' : undefined}
                  error={fieldErrors.password}
                >
                  {(fp) => (
                    <div className="relative">
                      <Input
                        {...fp}
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          clearFieldError('password');
                        }}
                        placeholder="Min. 8 characters"
                        className="pr-11"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-0.5 top-0.5 flex h-[40px] w-[40px] items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </div>
                  )}
                </FormField>

                {mode === 'register' && (
                  <FormField label="Confirm Password" required error={fieldErrors.confirmPassword}>
                    {(fp) => (
                      <Input
                        {...fp}
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          clearFieldError('confirmPassword');
                        }}
                        placeholder="Re-enter password"
                      />
                    )}
                  </FormField>
                )}

                {mode === 'register' && (
                  <FormField label="Preferred Language">
                    {(fp) => (
                      <Select
                        {...fp}
                        value={preferredLanguage}
                        onChange={(e) => setPreferredLanguage(e.target.value)}
                      >
                        {SUPPORTED_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.nativeLabel} ({l.englishLabel})
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                )}

                {mode === 'register' && (
                  <FormField
                    label={role === 'SERVICE_PROFESSIONAL' ? 'Service Operating Locality' : 'Preferred Locality'}
                    className="sm:col-span-2"
                  >
                    {(fp) => (
                      <Input
                        {...fp}
                        type="text"
                        value={locality}
                        onChange={(e) => setLocality(e.target.value)}
                        placeholder="e.g., Indiranagar, Bengaluru"
                      />
                    )}
                  </FormField>
                )}
              </div>

              {/* Service Professional Extra Onboarding */}
              {mode === 'register' && role === 'SERVICE_PROFESSIONAL' && (
                <div className="space-y-5 border-t border-[var(--line)] pt-5">
                  <h2 className="font-display text-base font-bold text-[var(--ink)]">Professional Profile &amp; Eligibility Details</h2>

                  <FormField
                    label="Residential Address (Private to verification admins)"
                    required
                    hint="Never displayed publicly to customers."
                    error={fieldErrors.residentialAddress}
                  >
                    {(fp) => (
                      <Textarea
                        {...fp}
                        rows={2}
                        value={residentialAddress}
                        onChange={(e) => {
                          setResidentialAddress(e.target.value);
                          clearFieldError('residentialAddress');
                        }}
                        placeholder="Enter street address for verification records"
                      />
                    )}
                  </FormField>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <FormField label="Primary Category">
                      {(fp) => (
                        <Select
                          {...fp}
                          value={primaryCategory}
                          onChange={(e) => {
                            setPrimaryCategory(e.target.value);
                            setSelectedSubs([]);
                            clearFieldError('selectedSubs');
                          }}
                        >
                          {SERVICE_CATEGORIES.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nameEn}
                            </option>
                          ))}
                        </Select>
                      )}
                    </FormField>
                    <FormField label="Years Experience">
                      {(fp) => (
                        <Input
                          {...fp}
                          type="number"
                          min={0}
                          max={60}
                          value={yearsExperience}
                          onChange={(e) => setYearsExperience(e.target.value)}
                          className="font-mono-data tabular-nums"
                        />
                      )}
                    </FormField>
                    <FormField label="Visit Charge (₹)">
                      {(fp) => (
                        <Input
                          {...fp}
                          type="number"
                          min={0}
                          value={visitCharge}
                          onChange={(e) => setVisitCharge(e.target.value)}
                          className="font-mono-data tabular-nums"
                        />
                      )}
                    </FormField>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-[var(--ink)]">
                      Qualified Subcategories (select specifically)
                      <span className="ml-0.5 text-[var(--danger)]" aria-hidden="true">*</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Qualified subcategories">
                      {selectedCatObj.subcategories.map((sub) => {
                        const active = selectedSubs.includes(sub);
                        return (
                          <button
                            key={sub}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              toggleSub(sub);
                              clearFieldError('selectedSubs');
                            }}
                            className={`min-h-[40px] rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                                : 'border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--brand)]'
                            }`}
                          >
                            {sub}
                          </button>
                        );
                      })}
                    </div>
                    {fieldErrors.selectedSubs && (
                      <p role="alert" className="mt-1.5 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.selectedSubs}
                      </p>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Specific Skills (comma separated)">
                      {(fp) => (
                        <Input
                          {...fp}
                          type="text"
                          value={skillsText}
                          onChange={(e) => setSkillsText(e.target.value)}
                        />
                      )}
                    </FormField>
                    <FormField label="Working Hours">
                      {(fp) => (
                        <Input
                          {...fp}
                          type="text"
                          value={workingHours}
                          onChange={(e) => setWorkingHours(e.target.value)}
                        />
                      )}
                    </FormField>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-[var(--ink)]">Working Days</p>
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Working days">
                      {WEEK_DAYS.map((day) => {
                        const active = workingDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleDay(day)}
                            className={`min-h-[40px] min-w-[48px] rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                                : 'border-[var(--line)] bg-[var(--bg)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <FormField label="Professional Description">
                    {(fp) => (
                      <Textarea
                        {...fp}
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe your hands-on experience, tools, and safety practices."
                      />
                    )}
                  </FormField>
                </div>
              )}

              {mode === 'register' && (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                  <div>
                    <label className="flex min-h-[40px] items-start gap-2.5 text-xs text-[var(--ink)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={termsAccepted}
                        aria-invalid={fieldErrors.termsAccepted ? true : undefined}
                        onChange={(e) => {
                          setTermsAccepted(e.target.checked);
                          clearFieldError('termsAccepted');
                        }}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand)] shrink-0"
                      />
                      <span className="leading-relaxed">
                        <strong className="font-semibold">Required:</strong> I have reviewed and accept the{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            openPolicyViewer('terms');
                          }}
                          className="font-semibold text-[var(--brand)] underline cursor-pointer"
                        >
                          Terms of Service
                        </button>{' '}
                        and acknowledge the{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            openPolicyViewer('privacy');
                          }}
                          className="font-semibold text-[var(--brand)] underline cursor-pointer"
                        >
                          Privacy Policy
                        </button>
                        . Raw Aadhaar/PAN numbers are not collected unnecessarily, and Demo actions remain local to this browser.
                      </span>
                    </label>
                    {fieldErrors.termsAccepted && (
                      <p role="alert" className="mt-1.5 pl-6 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.termsAccepted}
                      </p>
                    )}
                  </div>

                  {role === 'USER' && (
                    <label className="flex min-h-[40px] items-start gap-2.5 border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={aiConsentOptIn}
                        onChange={(e) => setAiConsentOptIn(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand)] shrink-0"
                      />
                      <span className="leading-relaxed">
                        <strong className="font-semibold text-[var(--ink)]">Optional (off by default):</strong> Enable automated problem-description assistance to suggest service categories. You can always browse categories manually or change this anytime in Privacy &amp; Rights.
                      </span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--line)] pt-2 text-[11px] text-[var(--muted)]">
                    <span>Also review:</span>
                    {(
                      [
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
                        className="inline-flex min-h-[40px] items-center font-medium text-[var(--brand)] hover:underline cursor-pointer"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busyAction !== null}
                aria-busy={busyAction === 'form' || undefined}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] px-5 py-3 text-center text-sm font-semibold leading-snug text-[var(--surface)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
              >
                {busyAction === 'form' ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {mode === 'register'
                    ? role === 'SERVICE_PROFESSIONAL'
                      ? 'Submit Demo Application'
                      : 'Create Demo Account'
                    : 'Check Sign-In Options'}
                </span>
              </button>
            </form>
          )}

          {/* Quick Role Switch Footer */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-5 text-xs text-[var(--muted)]">
            <span>Wrong portal?</span>
            <div className="flex flex-wrap gap-3">
              {role !== 'USER' && (
                <button
                  type="button"
                  onClick={() => onSwitchRole('USER', mode)}
                  className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  Switch to User
                </button>
              )}
              {role !== 'SERVICE_PROFESSIONAL' && (
                <button
                  type="button"
                  onClick={() => onSwitchRole('SERVICE_PROFESSIONAL', mode)}
                  className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  Switch to Service Professional
                </button>
              )}
            </div>
          </div>
        </Card>
      </main>
    </div>
  );
};
