import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName, SERVICE_CATEGORIES } from '../data/categories';
import { getLanguageMeta, tr } from '../data/i18n';
import { formatVerifiedLocationLabel, isValidIndianPin } from '../lib/locationSearch';
import { addressPrivacyApi } from '../lib/addressPrivacyClient';
import { isValidIndianMobile } from '../lib/onboarding';
import { isValidEmailAddress } from '../lib/firebaseAuthErrors';
import { Button, Card, ErrorState, Input, Select, StatusBadge, Textarea } from './ui';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { GoogleGIcon } from './GoogleGIcon';
import { DurustoLogo } from './DurustoLogo';
import { LocationPicker, type LocationPickerValue } from './LocationPicker';
import { AssistedFieldHeader } from './VoiceAssistControls';
import type { AccountRole } from '../types';

interface AuthPortalProps {
  role: AccountRole;
  initialMode: 'register' | 'login';
  onBack: () => void;
  onSwitchRole: (role: AccountRole, mode: 'register' | 'login') => void;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const AuthPortal: React.FC<AuthPortalProps> = ({
  role,
  initialMode,
  onBack,
  onSwitchRole,
}) => {
  const {
    lang,
    openLanguagePicker,
    signInWithGoogle,
    verifyDeveloperIdentity,
    signInWithEmailPassword,
    signUpCustomerWithEmailPassword,
    signUpProWithEmailPassword,
    sendPasswordReset,
    enterSandboxRole,
    openPolicyViewer,
    roleMismatchNotice,
    clearRoleMismatchNotice,
  } = useDurusto();
  const [mode, setMode] = useState<'register' | 'login'>(role === 'ADMIN' ? 'login' : initialMode);

  useEffect(() => {
    setMode(role === 'ADMIN' ? 'login' : initialMode);
  }, [initialMode, role]);

  const [busyAction, setBusyAction] = useState<'google' | 'form' | 'reset' | null>(null);
  const [error, setError] = useState('');
  const [actionRequired, setActionRequired] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [verifiedDevIdentity, setVerifiedDevIdentity] = useState<{
    uid: string;
    mfaVerified: boolean;
    adminAuthorized: boolean;
  } | null>(null);
  const [uidCopied, setUidCopied] = useState(false);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // Common form fields (preserved intact when switching languages!)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(lang);
  const [selectedLocation, setSelectedLocation] = useState<LocationPickerValue>({
    locality: '',
    city: '',
    state: '',
    postalCode: '',
  });
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [aiConsentOptIn, setAiConsentOptIn] = useState(false);

  // Sync preferredLanguage draft when user picks a new global language
  useEffect(() => {
    setPreferredLanguage(lang);
  }, [lang]);

  // Professional-only onboarding fields
  const [residentialAddress, setResidentialAddress] = useState('');
  const [licenseRef, setLicenseRef] = useState('');
  const [primaryCategory, setPrimaryCategory] = useState('plumbing');
  const [selectedSubs, setSelectedSubs] = useState<string[]>([
    'Water leakage',
    'Tap and pipe repair',
  ]);
  const [skillsText, setSkillsText] = useState('Pipe leak diagnosis, Bathroom fitting replacement');
  const [yearsExperience, setYearsExperience] = useState('5');
  const [visitCharge, setVisitCharge] = useState('150');
  const [description, setDescription] = useState('');
  const [workingDays, setWorkingDays] = useState<string[]>([
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
    'Sat',
  ]);
  const [workingHours, setWorkingHours] = useState('09:00 – 19:00');

  const selectedCatObj =
    SERVICE_CATEGORIES.find((c) => c.id === primaryCategory) || SERVICE_CATEGORIES[0];
  const langMeta = getLanguageMeta(preferredLanguage);

  const handleGoogleSignIn = async () => {
    setError('');
    setActionRequired('');
    setNotice('');
    setVerifiedDevIdentity(null);
    setUidCopied(false);
    setBusyAction('google');
    try {
      if (role === 'ADMIN') {
        const res = await verifyDeveloperIdentity();
        if (!res.ok) {
          setError(res.error || tr(lang, 'errGoogleSignIn'));
        } else if (!res.adminAuthorized && res.uid) {
          setVerifiedDevIdentity({
            uid: res.uid,
            mfaVerified: Boolean(res.mfaVerified),
            adminAuthorized: false,
          });
        }
        return;
      }
      await signInWithGoogle(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(lang, 'errGoogleSignIn'));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasswordReset = async () => {
    setError('');
    setActionRequired('');
    setNotice('');
    if (!email.trim() || !isValidEmailAddress(email)) {
      setFieldErrors({ email: tr(lang, 'valEmailInvalid') });
      setError(tr(lang, 'valEmailRequired'));
      return;
    }
    setBusyAction('reset');
    try {
      const res = await sendPasswordReset(email.trim());
      if (!res.ok) {
        setError(res.error || tr(lang, 'valEmailInvalid'));
        return;
      }
      setNotice(tr(lang, 'authPasswordResetSent'));
      setResetMode(false);
    } finally {
      setBusyAction(null);
    }
  };

  const toggleSub = (sub: string) => {
    setSelectedSubs((prev) =>
      prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]
    );
  };

  const toggleDay = (d: string) => {
    setWorkingDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setActionRequired('');
    setNotice('');
    setFieldErrors({});

    if (resetMode) {
      await handlePasswordReset();
      return;
    }

    if (mode === 'login') {
      const nextErrors: Record<string, string> = {};
      if (!email.trim()) nextErrors.email = tr(lang, 'valEmailRequired');
      else if (!isValidEmailAddress(email)) nextErrors.email = tr(lang, 'valEmailInvalid');
      if (!password) nextErrors.password = tr(lang, 'valLoginPasswordRequired');
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        setError(tr(lang, 'valEnterEmailPassword'));
        return;
      }
      setBusyAction('form');
      try {
        const res = await signInWithEmailPassword(email.trim(), password, role);
        if (!res.ok) {
          setError(res.error || tr(lang, 'errGoogleSignIn'));
          if (res.actionRequired) setActionRequired(res.actionRequired);
        }
      } finally {
        setBusyAction(null);
      }
      return;
    }

    const formattedLocality =
      formatVerifiedLocationLabel(selectedLocation) || selectedLocation.locality.trim();

    const nextErrors: Record<string, string> = {};
    if (!fullName.trim() || fullName.trim().length < 2) {
      nextErrors.fullName =
        role === 'SERVICE_PROFESSIONAL'
          ? tr(lang, 'valLegalNameRequired')
          : tr(lang, 'valFullNameRequired');
    }
    if (!email.trim()) nextErrors.email = tr(lang, 'valEmailRequired');
    else if (!isValidEmailAddress(email)) nextErrors.email = tr(lang, 'valEmailInvalid');
    if (!mobile.trim() || !isValidIndianMobile(mobile)) {
      nextErrors.mobile = tr(lang, 'valMobileRequired');
    }
    if (password.length < 8) nextErrors.password = tr(lang, 'valPasswordMin');
    if (password !== confirmPassword) nextErrors.confirmPassword = tr(lang, 'valPasswordMismatch');
    if (!formattedLocality || formattedLocality.length < 3) {
      nextErrors.locality = tr(lang, 'valLocationRequired');
    }
    if (role === 'USER') {
      const missingAddressParts: string[] = [];
      if (!selectedLocation.locality?.trim()) missingAddressParts.push('locality');
      if (!selectedLocation.city?.trim()) missingAddressParts.push('city');
      if (!selectedLocation.state?.trim()) missingAddressParts.push('state');
      if (!isValidIndianPin(selectedLocation.postalCode || '')) missingAddressParts.push('6-digit PIN code');
      if (!selectedLocation.buildingNumber?.trim()) missingAddressParts.push('building/house number');
      if (!selectedLocation.streetRoad?.trim()) missingAddressParts.push('street/road');
      if (!selectedLocation.landmark?.trim()) missingAddressParts.push('landmark');
      if (!(selectedLocation.completeAddress || selectedLocation.fullAddress || '').trim()) {
        missingAddressParts.push('complete address');
      }
      if (missingAddressParts.length > 0) {
        nextErrors.locality = `Please complete: ${missingAddressParts.join(', ')}.`;
      }
    }
    if (!termsAccepted) nextErrors.termsAccepted = tr(lang, 'valTermsRequired');
    if (role === 'SERVICE_PROFESSIONAL') {
      if (!residentialAddress.trim() || residentialAddress.trim().length < 8) {
        nextErrors.residentialAddress = tr(lang, 'valAddressRequired');
      }
      if (selectedSubs.length === 0) {
        nextErrors.selectedSubs = tr(lang, 'valSubcategoryRequired');
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError(tr(lang, 'valReviewHighlighted'));
      return;
    }

    setBusyAction('form');
    try {
      if (role === 'USER') {
        const res = await signUpCustomerWithEmailPassword({
          displayName: fullName.trim(),
          email: email.trim(),
          password,
          mobile: mobile.trim(),
          preferredLanguage,
          preferredLocality: formattedLocality,
          termsAccepted,
          aiConsentOptIn,
        });
        if (!res.ok) {
          setError(res.error || tr(lang, 'valReviewHighlighted'));
          if (res.actionRequired) setActionRequired(res.actionRequired);
        } else {
          // Best-effort owner-isolated private address persistence after account creation
          void addressPrivacyApi.savePrivateAddress({
            locality: selectedLocation.locality.trim(),
            city: (selectedLocation.city || '').trim(),
            state: (selectedLocation.state || '').trim(),
            postalCode: (selectedLocation.postalCode || '').trim(),
            buildingNumber: (selectedLocation.buildingNumber || '').trim(),
            streetRoad: (selectedLocation.streetRoad || '').trim(),
            landmark: (selectedLocation.landmark || '').trim(),
            completeAddress: (selectedLocation.completeAddress || selectedLocation.fullAddress || '').trim(),
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            placeId: selectedLocation.placeId,
            eLoc: selectedLocation.eLoc,
            localityVerified: selectedLocation.localityVerified,
            locationSource: selectedLocation.locationSource,
          });
        }
      } else if (role === 'SERVICE_PROFESSIONAL') {
        const res = await signUpProWithEmailPassword({
          legalName: fullName.trim(),
          displayName: fullName.trim(),
          email: email.trim(),
          password,
          mobile: mobile.trim(),
          residentialAddress: residentialAddress.trim(),
          licenseRef: licenseRef.trim(),
          locality: formattedLocality,
          lat: selectedLocation.latitude,
          lng: selectedLocation.longitude,
          formattedAddress: selectedLocation.formattedAddress,
          city: selectedLocation.city,
          state: selectedLocation.state,
          postalCode: selectedLocation.postalCode,
          placeId: selectedLocation.placeId,
          eLoc: selectedLocation.eLoc,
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
        });
        if (!res.ok) {
          setError(res.error || tr(lang, 'valReviewHighlighted'));
          if (res.actionRequired) setActionRequired(res.actionRequired);
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-3 sm:px-6">
          <button
            type="button"
            onClick={onBack}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] transition-colors cursor-pointer sm:text-sm"
          >
            <ArrowLeft className={`h-4 w-4 shrink-0 ${getLanguageMeta(lang).dir === 'rtl' ? 'rotate-180' : ''}`} aria-hidden="true" />
            <span className="hidden min-[380px]:inline">{tr(lang, 'back')}</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg cursor-pointer"
            aria-label="DURUSTO Home"
          >
            <DurustoLogo variant="horizontal" size="sm" />
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openLanguagePicker}
              aria-label={tr(lang, 'language')}
              className="flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer sm:px-3"
            >
              <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline max-w-[80px] truncate">{getLanguageMeta(lang).nativeLabel}</span>
            </button>
            <GlobalMenuTrigger />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
        <Card variant="default" padding="lg">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[var(--brand)]">
                {role === 'USER'
                  ? tr(lang, 'authUserAccountLabel')
                  : role === 'SERVICE_PROFESSIONAL'
                    ? tr(lang, 'authProAccountLabel')
                    : tr(lang, 'authAdminAccountLabel')}
              </p>
              <h1 className="font-display mt-1 text-2xl font-bold text-[var(--ink)]">
                {role === 'ADMIN'
                  ? tr(lang, 'authSignInAdmin')
                  : mode === 'register'
                    ? role === 'USER'
                      ? tr(lang, 'authCreateCustomerTitle')
                      : tr(lang, 'authCreateProTitle')
                    : role === 'USER'
                      ? tr(lang, 'authLoginCustomerTitle')
                      : tr(lang, 'authLoginProTitle')}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                {role === 'SERVICE_PROFESSIONAL'
                  ? tr(lang, 'authProPendingNote')
                  : role === 'ADMIN'
                    ? 'Privileged access is restricted to exact server-allowlisted developer Firebase UIDs verified cryptographically by the backend.'
                    : tr(lang, 'authCustomerSimpleNote')}
              </p>
            </div>

            {role !== 'ADMIN' && (
              <div
                className="flex items-center gap-1 rounded-xl bg-[var(--surface-subtle)] p-1 shrink-0"
                role="group"
                aria-label={tr(lang, 'authAccountModeLabel')}
              >
                <button
                  type="button"
                  aria-pressed={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setResetMode(false);
                    setError('');
                    setActionRequired('');
                    setNotice('');
                    setFieldErrors({});
                  }}
                  className={`min-h-[40px] max-w-full rounded-lg px-3.5 text-xs font-semibold leading-snug transition-colors [overflow-wrap:anywhere] cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {tr(lang, 'registerCta')}
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setResetMode(false);
                    setError('');
                    setActionRequired('');
                    setNotice('');
                    setFieldErrors({});
                  }}
                  className={`min-h-[40px] max-w-full rounded-lg px-3.5 text-xs font-semibold leading-snug transition-colors [overflow-wrap:anywhere] cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {tr(lang, 'loginCta')}
                </button>
              </div>
            )}
          </div>

          {/* Primary Google Sign-In Path */}
          <div className="mt-6 rounded-2xl border border-[var(--brand)]/35 bg-[var(--surface-subtle)]/60 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="success" label={tr(lang, 'authSecureSignInBadge')} />
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--brand)] shrink-0" aria-hidden="true" />
                {tr(lang, 'authLiveAccountTag')}
              </span>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--ink)] font-medium">
              {tr(lang, 'onbGoogleAuthStepNote')}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              {tr(lang, 'authGoogleDesc')}
            </p>
            <button
              type="button"
              disabled={busyAction !== null}
              aria-busy={busyAction === 'google' || undefined}
              onClick={handleGoogleSignIn}
              data-testid="google-live-auth-btn"
              className="mt-4 inline-flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#747775]/45 bg-white px-4 py-2.5 text-sm font-semibold text-[#1f1f1f] transition-colors hover:bg-[#f8f9fa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {busyAction === 'google' ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#1f1f1f] shrink-0" aria-hidden="true" />
              ) : (
                <GoogleGIcon className="h-[18px] w-[18px] shrink-0" />
              )}
              <span>{tr(lang, 'authContinueGoogle')}</span>
            </button>
          </div>

          {role === 'ADMIN' && verifiedDevIdentity && !verifiedDevIdentity.adminAuthorized && (
            <div
              role="status"
              data-testid="developer-identity-card"
              className="mt-4 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-4 text-xs text-[var(--amber-ink)] space-y-2.5"
            >
              <p className="font-semibold">
                Developer admin access denied (deny-by-default)
              </p>
              <p className="leading-relaxed">
                Your identity was verified by the server, but this account is not provisioned as an authorized developer administrator. No privileges were granted and you have been signed out.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-current/20 bg-[var(--surface)] px-3 py-2 text-[var(--ink)]">
                <div className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--muted)]">
                    Verified Firebase UID
                  </span>
                  <code className="font-mono-data text-xs break-all select-all">
                    {verifiedDevIdentity.uid}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(verifiedDevIdentity.uid);
                      setUidCopied(true);
                    } catch {
                      setUidCopied(false);
                    }
                  }}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{uidCopied ? 'Copied' : 'Copy UID'}</span>
                </button>
              </div>
              <p className="text-[11px] leading-relaxed">
                MFA status: {verifiedDevIdentity.mfaVerified ? 'Verified on this sign-in' : 'Not active / unavailable on Starter Tier'}. Add this exact UID to DEVELOPER_ADMIN_UIDS on Render (with ADMIN_AUTH_MODE=&quot;uid_allowlist_only&quot; on Starter Tier, or with server-issued custom claims on an upgraded project).
              </p>
            </div>
          )}

          {roleMismatchNotice && (
            <div
              role="status"
              className="mt-4 flex items-start justify-between gap-2.5 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-3.5 text-xs text-[var(--amber-ink)]"
            >
              <div className="flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">{tr(lang, 'onbRoleMismatchTitle')}</p>
                  <p className="mt-0.5 leading-relaxed">{roleMismatchNotice.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearRoleMismatchNotice}
                className="shrink-0 font-semibold underline cursor-pointer"
              >
                {tr(lang, 'close')}
              </button>
            </div>
          )}

          {error && (
            <div className="mt-5 space-y-2">
              <ErrorState
                compact
                message={error}
                onDismiss={() => {
                  setError('');
                  setActionRequired('');
                }}
              />
              {actionRequired && (
                <p className="rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--muted)]">
                  <strong className="font-semibold text-[var(--ink)]">{tr(lang, 'authConfigActionLabel')}:</strong>{' '}
                  {actionRequired}
                </p>
              )}
            </div>
          )}

          {notice && (
            <div
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-50 p-3.5 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
              role="status"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {/* Primary Email & Password Live Authentication / Registration Form */}
          {role !== 'ADMIN' && (
            <form
              onSubmit={handleSubmit}
              noValidate
              data-testid={mode === 'register' ? 'registration-form' : 'login-form'}
              className="mt-6 space-y-5 border-t border-[var(--line)] pt-6"
            >
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-[var(--brand)] shrink-0" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-[var(--ink)]">
                  {resetMode
                    ? tr(lang, 'authResetPasswordTitle')
                    : mode === 'register'
                      ? tr(lang, 'authEmailRegisterHeading')
                      : tr(lang, 'authEmailLoginHeading')}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
                {mode === 'register' && !resetMode && (
                  <div className="min-w-0">
                    <AssistedFieldHeader
                      fieldId={role === 'SERVICE_PROFESSIONAL' ? 'legalName' : 'fullName'}
                      lang={lang}
                      htmlFor="auth-fullname"
                      showMic
                      currentValue={fullName}
                      onValueChange={(next) => {
                        setFullName(next);
                        clearFieldError('fullName');
                      }}
                    />
                    <Input
                      id="auth-fullname"
                      type="text"
                      autoComplete="name"
                      aria-invalid={fieldErrors.fullName ? true : undefined}
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        clearFieldError('fullName');
                      }}
                      placeholder={
                        role === 'SERVICE_PROFESSIONAL'
                          ? tr(lang, 'authLegalNamePlaceholder')
                          : tr(lang, 'authFullNamePlaceholder')
                      }
                    />
                    {fieldErrors.fullName && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.fullName}
                      </p>
                    )}
                  </div>
                )}

                <div className={resetMode ? 'sm:col-span-2' : undefined}>
                  <AssistedFieldHeader
                    fieldId="email"
                    lang={lang}
                    htmlFor="auth-email"
                    showMic
                    currentValue={email}
                    onValueChange={(next) => {
                      setEmail(next);
                      clearFieldError('email');
                    }}
                  />
                  <Input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    aria-invalid={fieldErrors.email ? true : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError('email');
                    }}
                    placeholder={tr(lang, 'authEmailPlaceholder')}
                  />
                  {fieldErrors.email && (
                    <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                {mode === 'register' && !resetMode && (
                  <div>
                    <AssistedFieldHeader
                      fieldId="mobile"
                      lang={lang}
                      htmlFor="auth-mobile"
                      showMic
                      currentValue={mobile}
                      onValueChange={(next) => {
                        setMobile(next);
                        clearFieldError('mobile');
                      }}
                    />
                    <Input
                      id="auth-mobile"
                      type="tel"
                      autoComplete="tel"
                      aria-invalid={fieldErrors.mobile ? true : undefined}
                      value={mobile}
                      onChange={(e) => {
                        setMobile(e.target.value);
                        clearFieldError('mobile');
                      }}
                      placeholder={tr(lang, 'authMobilePlaceholder')}
                    />
                    {fieldErrors.mobile && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.mobile}
                      </p>
                    )}
                  </div>
                )}

                {!resetMode && (
                  <div>
                    <AssistedFieldHeader
                      fieldId={mode === 'login' ? 'loginPassword' : 'password'}
                      lang={lang}
                      htmlFor="auth-password"
                    />
                    <div className="relative">
                      <Input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        aria-invalid={fieldErrors.password ? true : undefined}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          clearFieldError('password');
                        }}
                        placeholder={
                          mode === 'login'
                            ? tr(lang, 'authLoginPasswordPlaceholder')
                            : tr(lang, 'authPasswordHint')
                        }
                        className="pe-11"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={
                          showPassword ? tr(lang, 'authHidePassword') : tr(lang, 'authShowPassword')
                        }
                        className="absolute end-0.5 top-0.5 flex h-[40px] w-[40px] items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.password && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.password}
                      </p>
                    )}
                  </div>
                )}

                {mode === 'login' && !resetMode && (
                  <div className="sm:col-span-2 flex justify-end -mt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        setError('');
                        setActionRequired('');
                        setNotice('');
                      }}
                      data-testid="forgot-password-btn"
                      className="inline-flex min-h-[36px] items-center text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      {tr(lang, 'authForgotPassword')}
                    </button>
                  </div>
                )}

                {resetMode && (
                  <div className="sm:col-span-2 flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
                    <span>{tr(lang, 'authResetPasswordDesc')}</span>
                    <button
                      type="button"
                      onClick={() => setResetMode(false)}
                      className="shrink-0 font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      {tr(lang, 'back')}
                    </button>
                  </div>
                )}

                {mode === 'register' && !resetMode && (
                  <div>
                    <AssistedFieldHeader
                      fieldId="confirmPassword"
                      lang={lang}
                      htmlFor="auth-confirm-password"
                    />
                    <Input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        clearFieldError('confirmPassword');
                      }}
                      placeholder={tr(lang, 'authReenterPassword')}
                    />
                    {fieldErrors.confirmPassword && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                  </div>
                )}

                {mode === 'register' && !resetMode && (
                  <div>
                    <AssistedFieldHeader fieldId="preferredLanguage" lang={lang} />
                    <button
                      type="button"
                      onClick={openLanguagePicker}
                      className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2 truncate">
                        <Globe className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                        <span dir={langMeta.dir} className="truncate font-medium">
                          {langMeta.nativeLabel}
                        </span>
                        <span className="text-xs text-[var(--muted)]">({langMeta.englishLabel})</span>
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {mode === 'register' && !resetMode && (
                  <div className="sm:col-span-2">
                    <AssistedFieldHeader
                      fieldId={
                        role === 'SERVICE_PROFESSIONAL' ? 'operatingLocality' : 'preferredLocality'
                      }
                      lang={lang}
                    />
                    <LocationPicker
                      lang={lang}
                      value={selectedLocation}
                      onChange={(next) => {
                        setSelectedLocation(next);
                        clearFieldError('locality');
                      }}
                      title={
                        role === 'SERVICE_PROFESSIONAL'
                          ? tr(lang, 'authOperatingLocality')
                          : tr(lang, 'authPreferredLocality')
                      }
                      showStreetAddress={false}
                      showDetailedAddressFields={role === 'USER'}
                      hideExactCoords={role === 'SERVICE_PROFESSIONAL'}
                      showConfirmButton
                      mapHeightClass="h-[220px]"
                    />
                    {fieldErrors.locality && (
                      <p role="alert" className="mt-1.5 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.locality}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Service Professional Extra Onboarding */}
              {mode === 'register' && !resetMode && role === 'SERVICE_PROFESSIONAL' && (
                <div className="space-y-5 border-t border-[var(--line)] pt-5">
                  <h3 className="font-display text-base font-bold text-[var(--ink)]">
                    {tr(lang, 'authProSectionHeading')}
                  </h3>

                  <div>
                    <AssistedFieldHeader
                      fieldId="residentialAddress"
                      lang={lang}
                      htmlFor="pro-res-address"
                      showMic
                      currentValue={residentialAddress}
                      onValueChange={(next) => {
                        setResidentialAddress(next);
                        clearFieldError('residentialAddress');
                      }}
                    />
                    <Textarea
                      id="pro-res-address"
                      rows={2}
                      aria-invalid={fieldErrors.residentialAddress ? true : undefined}
                      value={residentialAddress}
                      onChange={(e) => {
                        setResidentialAddress(e.target.value);
                        clearFieldError('residentialAddress');
                      }}
                      placeholder={tr(lang, 'authResidentialAddressPlaceholder')}
                    />
                    {fieldErrors.residentialAddress && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                        {fieldErrors.residentialAddress}
                      </p>
                    )}
                  </div>

                  <div>
                    <AssistedFieldHeader
                      fieldId="licenseRef"
                      lang={lang}
                      htmlFor="pro-license"
                      showMic
                      currentValue={licenseRef}
                      onValueChange={setLicenseRef}
                    />
                    <Input
                      id="pro-license"
                      type="text"
                      value={licenseRef}
                      onChange={(e) => setLicenseRef(e.target.value)}
                      placeholder={tr(lang, 'authLicensePlaceholder')}
                    />
                  </div>

                  <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[repeat(3,minmax(0,1fr))] [&>*]:min-w-0">
                    <div className="min-w-0">
                      <AssistedFieldHeader
                        fieldId="primaryCategory"
                        lang={lang}
                        htmlFor="pro-category"
                        showInlineHelp={false}
                      />
                      <Select
                        id="pro-category"
                        value={primaryCategory}
                        onChange={(e) => {
                          setPrimaryCategory(e.target.value);
                          setSelectedSubs([]);
                          clearFieldError('selectedSubs');
                        }}
                      >
                        {SERVICE_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {getCategoryName(c.id, lang)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <AssistedFieldHeader
                        fieldId="yearsExperience"
                        lang={lang}
                        htmlFor="pro-years"
                        showInlineHelp={false}
                      />
                      <Input
                        id="pro-years"
                        type="number"
                        min={0}
                        max={60}
                        value={yearsExperience}
                        onChange={(e) => setYearsExperience(e.target.value)}
                        className="font-mono-data tabular-nums"
                      />
                    </div>
                    <div>
                      <AssistedFieldHeader
                        fieldId="visitCharge"
                        lang={lang}
                        htmlFor="pro-charge"
                        showInlineHelp={false}
                      />
                      <Input
                        id="pro-charge"
                        type="number"
                        min={0}
                        value={visitCharge}
                        onChange={(e) => setVisitCharge(e.target.value)}
                        className="font-mono-data tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <AssistedFieldHeader fieldId="subcategories" lang={lang} />
                    <div
                      className="mt-2 flex flex-wrap gap-2"
                      role="group"
                      aria-label={tr(lang, 'authSubcategoriesLabel')}
                    >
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

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
                    <div className="min-w-0">
                      <AssistedFieldHeader
                        fieldId="skills"
                        lang={lang}
                        htmlFor="pro-skills"
                        showMic
                        currentValue={skillsText}
                        onValueChange={setSkillsText}
                      />
                      <Input
                        id="pro-skills"
                        type="text"
                        value={skillsText}
                        onChange={(e) => setSkillsText(e.target.value)}
                      />
                    </div>
                    <div>
                      <AssistedFieldHeader
                        fieldId="workingHours"
                        lang={lang}
                        htmlFor="pro-hours"
                        showMic
                        currentValue={workingHours}
                        onValueChange={setWorkingHours}
                      />
                      <Input
                        id="pro-hours"
                        type="text"
                        value={workingHours}
                        onChange={(e) => setWorkingHours(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <AssistedFieldHeader fieldId="workingDays" lang={lang} showInlineHelp={false} />
                    <div
                      className="mt-2 flex flex-wrap gap-2"
                      role="group"
                      aria-label={tr(lang, 'authWorkingDaysLabel')}
                    >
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

                  <div>
                    <AssistedFieldHeader
                      fieldId="proDescription"
                      lang={lang}
                      htmlFor="pro-description"
                      showMic
                      currentValue={description}
                      onValueChange={setDescription}
                    />
                    <Textarea
                      id="pro-description"
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={tr(lang, 'authProDescPlaceholder')}
                    />
                  </div>
                </div>
              )}

              {mode === 'register' && !resetMode && (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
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
                        <strong className="font-semibold">{tr(lang, 'required')}:</strong>{' '}
                        {tr(lang, 'authTermsCheckboxPrefix')}{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            openPolicyViewer('terms');
                          }}
                          className="font-semibold text-[var(--brand)] underline cursor-pointer"
                        >
                          {tr(lang, 'termsOfService')}
                        </button>{' '}
                        {tr(lang, 'authTermsCheckboxAnd')}{' '}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            openPolicyViewer('privacy');
                          }}
                          className="font-semibold text-[var(--brand)] underline cursor-pointer"
                        >
                          {tr(lang, 'privacyPolicy')}
                        </button>
                        . {tr(lang, 'authTermsCheckboxSuffixLive')}
                      </span>
                    </label>
                    {fieldErrors.termsAccepted && (
                      <p role="alert" className="mt-1.5 ps-6 text-xs font-medium text-[var(--danger-ink)]">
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
                        <strong className="font-semibold text-[var(--ink)]">
                          {tr(lang, 'authOptionalAiPrefix')}
                        </strong>{' '}
                        {tr(lang, 'authOptionalAiBody')}
                      </span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--line)] pt-2 text-[11px] text-[var(--muted)]">
                    <span>{tr(lang, 'authAlsoReview')}</span>
                    {(
                      [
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
                aria-busy={busyAction === 'form' || busyAction === 'reset' || undefined}
                data-testid="auth-primary-submit-btn"
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] px-5 py-3 text-center text-sm font-semibold leading-snug text-[var(--surface)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
              >
                {busyAction === 'form' || busyAction === 'reset' ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {resetMode
                    ? tr(lang, 'authSendResetLinkCta')
                    : mode === 'register'
                      ? role === 'SERVICE_PROFESSIONAL'
                        ? tr(lang, 'authSubmitApplicationLiveCta')
                        : tr(lang, 'authCreateAccountLiveCta')
                      : tr(lang, 'loginCta')}
                </span>
              </button>
            </form>
          )}

          {/* Quick Role Switch & Optional Isolated Sample Workspace Footer */}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-5 text-xs text-[var(--muted)]">
            <span>{tr(lang, 'authWrongPortal')}</span>
            <div className="flex flex-wrap gap-3">
              {role !== 'USER' && (
                <button
                  type="button"
                  onClick={() => onSwitchRole('USER', mode)}
                  className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  {tr(lang, 'authSwitchToUser')}
                </button>
              )}
              {role !== 'SERVICE_PROFESSIONAL' && (
                <button
                  type="button"
                  onClick={() => onSwitchRole('SERVICE_PROFESSIONAL', mode)}
                  className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  {tr(lang, 'authSwitchToPro')}
                </button>
              )}
            </div>
          </div>

          {/* Quiet isolated sample preview link (non-admin dev evaluation only — never available for Admin) */}
          {!import.meta.env.PROD && role !== 'ADMIN' && (
            <div className="mt-3 flex justify-center border-t border-dashed border-[var(--line)] pt-3">
              <Button
                variant="ghost"
                size="sm"
                disabled={busyAction !== null}
                onClick={() => enterSandboxRole(role)}
              >
                <span className="text-xs text-[var(--muted)]">
                  {role === 'SERVICE_PROFESSIONAL'
                    ? tr(lang, 'authExploreProDemo')
                    : tr(lang, 'authExploreCustomerDemo')}
                </span>
              </Button>
            </div>
          )}
        </Card>
      </main>
    </div>
  );
};
