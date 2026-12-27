import React, { useEffect, useState } from 'react';
import { ArrowLeft, AlertCircle, CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { SERVICE_CATEGORIES } from '../data/categories';
import { SUPPORTED_LANGUAGES } from '../data/i18n';
import { ADMIN_EMAIL } from '../lib/firebase';
import type { AccountRole } from '../types';

interface AuthPortalProps {
  role: AccountRole;
  initialMode: 'register' | 'login';
  onBack: () => void;
  onSwitchRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const AuthPortal: React.FC<AuthPortalProps> = ({ role, initialMode, onBack, onSwitchRole }) => {
  const { lang, signInWithGoogle, registerUserAccount, registerProAccount, enterSandboxRole } = useDurusto();
  const [mode, setMode] = useState<'register' | 'login'>(role === 'ADMIN' ? 'login' : initialMode);

  useEffect(() => {
    setMode(role === 'ADMIN' ? 'login' : initialMode);
  }, [initialMode, role]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Common form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(lang);
  const [locality, setLocality] = useState('Indiranagar, Bengaluru');
  const [termsAccepted, setTermsAccepted] = useState(false);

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
    setBusy(true);
    try {
      await signInWithGoogle(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setBusy(false);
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

    if (mode === 'login') {
      if (!email.trim() || !password) {
        setError('Please enter your email and password, or continue with Google Sign-In or Sandbox.');
        return;
      }
      setNotice(
        'Email/Password Auth is not pre-enabled on this provisioned Firebase project (only Google Sign-In is enabled by default). Use Google Sign-In above, or enter Sandbox Mode below to test the full role workflow.'
      );
      return;
    }

    if (!fullName.trim() || !email.trim() || !mobile.trim()) {
      setError('Full name, email, and mobile number are required.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!termsAccepted) {
      setError('Please accept the Terms and Privacy Policy to continue.');
      return;
    }

    setBusy(true);
    try {
      if (role === 'USER') {
        await registerUserAccount(
          {
            displayName: fullName.trim(),
            email: email.trim(),
            mobile: mobile.trim(),
            preferredLanguage,
            preferredLocality: locality.trim(),
          },
          true
        );
      } else if (role === 'SERVICE_PROFESSIONAL') {
        if (!residentialAddress.trim()) {
          setError('Residential address is required for professional verification records (kept private to you and admins).');
          setBusy(false);
          return;
        }
        if (selectedSubs.length === 0) {
          setError('Select at least one specific subcategory you are qualified for.');
          setBusy(false);
          return;
        }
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
          },
          true
        );
      }
    } finally {
      setBusy(false);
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
          <span className="font-display text-lg font-extrabold tracking-tight text-[var(--brand)]">DURUSTO</span>
          <div className="w-16" />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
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
              <p className="mt-1 text-sm text-[var(--muted)]">
                {role === 'SERVICE_PROFESSIONAL'
                  ? 'New applicants are held in Verification Pending and cannot receive service requests until eligibility is reviewed.'
                  : role === 'ADMIN'
                    ? `Privileged access is restricted to verified admin email (${ADMIN_EMAIL}) or accounts with a server-issued admin claim in live mode.`
                    : 'Simple customer verification—no unnecessary sensitive ID documents required.'}
              </p>
            </div>

            {role !== 'ADMIN' && (
              <div className="flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'register' ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Register
                </button>
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'login' ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Log in
                </button>
              </div>
            )}
          </div>

          {/* Live Firebase Auth & Explicit Sandbox Preview */}
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Continue with Google (Firebase Auth)</span>
            </button>
            <button
              type="button"
              onClick={() => enterSandboxRole(role)}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:border-[var(--brand)] transition-colors cursor-pointer"
            >
              <span>
                {role === 'ADMIN'
                  ? 'Open Admin Preview (Sandbox Only — Mock Data)'
                  : `Open ${role === 'USER' ? 'User' : 'Pro'} Sandbox (Demo)`}
              </span>
            </button>
          </div>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3.5 text-sm text-[var(--danger)]" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-3.5 text-sm text-[var(--amber-ink)]" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {role !== 'ADMIN' && (
            <form onSubmit={handleSubmit} className="mt-6 space-y-5 border-t border-[var(--line)] pt-6">
              <p className="text-xs text-[var(--muted)]">
                {mode === 'register'
                  ? 'Form registration below saves a local sandbox profile so you can test the exact onboarding & verification UX without enabling Email/Password in Firebase Console.'
                  : 'Use Google Sign-In for live Firebase authentication or enter email/password to check provider setup.'}
              </p>

              <div className="grid gap-4 sm:grid-cols-2">
                {mode === 'register' && (
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">
                      {role === 'SERVICE_PROFESSIONAL' ? 'Full Legal Name *' : 'Full Name *'}
                    </span>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={role === 'SERVICE_PROFESSIONAL' ? 'As on official ID record' : 'Your full name'}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                    />
                  </label>
                )}

                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Email *</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                  />
                </label>

                {mode === 'register' && (
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Mobile Number *</span>
                    <input
                      type="tel"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="+91 98XXXXXXXX"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                    />
                  </label>
                )}

                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Password *</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                  />
                </label>

                {mode === 'register' && (
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Confirm Password *</span>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                    />
                  </label>
                )}

                {mode === 'register' && (
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Preferred Language</span>
                    <select
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value)}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.nativeLabel} ({l.englishLabel})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {mode === 'register' && (
                  <label className="block text-sm sm:col-span-2">
                    <span className="font-medium text-[var(--ink)]">
                      {role === 'SERVICE_PROFESSIONAL' ? 'Service Operating Locality *' : 'Preferred Locality'}
                    </span>
                    <input
                      type="text"
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                      placeholder="e.g., Indiranagar, Bengaluru"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                    />
                  </label>
                )}
              </div>

              {/* Service Professional Extra Onboarding */}
              {mode === 'register' && role === 'SERVICE_PROFESSIONAL' && (
                <div className="space-y-4 border-t border-[var(--line)] pt-5">
                  <h2 className="font-display text-base font-bold text-[var(--ink)]">Professional Profile &amp; Eligibility Details</h2>

                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Residential Address (Private to verification admins) *</span>
                    <textarea
                      rows={2}
                      value={residentialAddress}
                      onChange={(e) => setResidentialAddress(e.target.value)}
                      placeholder="Never displayed publicly to customers."
                      className="mt-1.5 w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
                    />
                  </label>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className="block text-sm">
                      <span className="font-medium text-[var(--ink)]">Primary Category</span>
                      <select
                        value={primaryCategory}
                        onChange={(e) => {
                          setPrimaryCategory(e.target.value);
                          setSelectedSubs([]);
                        }}
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                      >
                        {SERVICE_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            P{c.phase} · {c.nameEn}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm">
                      <span className="font-medium text-[var(--ink)]">Years Experience</span>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={yearsExperience}
                        onChange={(e) => setYearsExperience(e.target.value)}
                        className="font-mono-data mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                      />
                    </label>
                    <label className="block text-sm">
                      <span className="font-medium text-[var(--ink)]">Visit Charge (₹)</span>
                      <input
                        type="number"
                        min={0}
                        value={visitCharge}
                        onChange={(e) => setVisitCharge(e.target.value)}
                        className="font-mono-data mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                      />
                    </label>
                  </div>

                  <div>
                    <p className="text-sm font-medium text-[var(--ink)]">Qualified Subcategories (select specifically) *</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {selectedCatObj.subcategories.map((sub) => {
                        const active = selectedSubs.includes(sub);
                        return (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => toggleSub(sub)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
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
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-sm">
                      <span className="font-medium text-[var(--ink)]">Specific Skills (comma separated)</span>
                      <input
                        type="text"
                        value={skillsText}
                        onChange={(e) => setSkillsText(e.target.value)}
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                      />
                    </label>
                    <label className="block text-sm">
                      <span className="font-medium text-[var(--ink)]">Working Hours</span>
                      <input
                        type="text"
                        value={workingHours}
                        onChange={(e) => setWorkingHours(e.target.value)}
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                      />
                    </label>
                  </div>

                  <div>
                    <p className="text-sm font-medium text-[var(--ink)]">Working Days</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {WEEK_DAYS.map((day) => {
                        const active = workingDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => toggleDay(day)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                                : 'border-[var(--line)] bg-[var(--bg)] text-[var(--muted)]'
                            }`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Professional Description</span>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Describe your hands-on experience, tools, and safety practices."
                      className="mt-1.5 w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
                    />
                  </label>
                </div>
              )}

              {mode === 'register' && (
                <label className="flex items-start gap-2.5 text-xs text-[var(--muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
                  />
                  <span>
                    I accept DURUSTO Terms of Service and Privacy Policy. I understand raw Aadhaar/PAN numbers are not collected unnecessarily and demo sandbox actions are simulated locally.
                  </span>
                </label>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] px-5 py-3 text-sm font-semibold text-[var(--surface)] hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>
                  {mode === 'register'
                    ? role === 'SERVICE_PROFESSIONAL'
                      ? 'Submit Professional Application (Sandbox)'
                      : 'Create User Account (Sandbox)'
                    : 'Log in'}
                </span>
              </button>
            </form>
          )}

          {/* Quick Role Switch Footer */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-5 text-xs text-[var(--muted)]">
            <span>Wrong portal?</span>
            <div className="flex flex-wrap gap-4">
              {role !== 'USER' && (
                <button type="button" onClick={() => onSwitchRole('USER', mode)} className="font-semibold text-[var(--brand)] hover:underline cursor-pointer">
                  Switch to User
                </button>
              )}
              {role !== 'SERVICE_PROFESSIONAL' && (
                <button type="button" onClick={() => onSwitchRole('SERVICE_PROFESSIONAL', mode)} className="font-semibold text-[var(--brand)] hover:underline cursor-pointer">
                  Switch to Service Professional
                </button>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
