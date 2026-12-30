import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Globe,
  Info,
  Loader2,
  LogOut,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName, SERVICE_CATEGORIES } from '../data/categories';
import { getLanguageMeta, tr } from '../data/i18n';
import { formatVerifiedLocationLabel, isValidIndianPin } from '../lib/locationSearch';
import { addressPrivacyApi } from '../lib/addressPrivacyClient';
import {
  getOnboardingStageMeta,
  mapVerificationStatusToStage,
  validateCustomerOnboarding,
  validateProfessionalApplication,
} from '../lib/onboarding';
import { TERMS_VERSION } from '../data/policyContent';
import { Button, Card, ErrorState, Input, Select, StatusBadge, Textarea } from './ui';
import { DurustoLogo } from './DurustoLogo';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { LocationPicker, type LocationPickerValue } from './LocationPicker';
import { AssistedFieldHeader } from './VoiceAssistControls';

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PRO_LIFECYCLE_STEPS = [
  { id: 'DRAFT', label: 'Draft' },
  { id: 'SUBMITTED', label: 'Submitted' },
  { id: 'VERIFICATION_PENDING', label: 'Pending Review' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'ACTIVE', label: 'Active' },
] as const;

/**
 * Dedicated persistent live onboarding wizard rendered AFTER Google Sign-In
 * whenever a Customer's profile or a Service Professional's application is
 * incomplete (or requires more information).
 *
 * - Never auto-verifies professionals (isEligible remains strictly false).
 * - Never silently accepts Terms of Service or optional AI consent.
 * - Persists directly to authenticated Firestore UID via explicit Save Draft / Submit.
 */
export const OnboardingFlow: React.FC = () => {
  const {
    lang,
    openLanguagePicker,
    firebaseUser,
    activeRole,
    currentUserProfile,
    currentProProfile,
    roleMismatchNotice,
    clearRoleMismatchNotice,
    termsStatus,
    aiConsentStatus,
    saveCustomerOnboarding,
    saveProfessionalApplication,
    openPolicyViewer,
    resendVerificationEmail,
    signOut,
  } = useDurusto();

  const isPro = activeRole === 'SERVICE_PROFESSIONAL';
  const langMeta = getLanguageMeta(lang);

  // Shared draft state hydrated from persisted Firestore profile
  const [displayName, setDisplayName] = useState(
    () => (isPro ? currentProProfile?.displayName : currentUserProfile?.displayName) || firebaseUser?.displayName || ''
  );
  const [legalName, setLegalName] = useState(
    () => currentProProfile?.legalName || firebaseUser?.displayName || ''
  );
  const [mobile, setMobile] = useState(
    () => (isPro ? currentProProfile?.mobile : currentUserProfile?.mobile) || ''
  );
  const [location, setLocation] = useState<LocationPickerValue>(() => ({
    locality:
      isPro
        ? currentProProfile?.locality && currentProProfile.locality !== 'Location not set'
          ? currentProProfile.locality
          : ''
        : currentUserProfile?.preferredLocality || '',
    city: isPro ? currentProProfile?.city || '' : '',
    state: isPro ? currentProProfile?.state || '' : '',
    postalCode: isPro ? currentProProfile?.postalCode || '' : '',
    formattedAddress: isPro ? currentProProfile?.formattedAddress || '' : '',
    latitude: isPro ? currentProProfile?.lat : undefined,
    longitude: isPro ? currentProProfile?.lng : undefined,
    placeId: isPro ? currentProProfile?.placeId : undefined,
    eLoc: isPro ? currentProProfile?.eLoc : undefined,
  }));

  // Professional fields
  const [residentialAddress, setResidentialAddress] = useState(() => currentProProfile?.residentialAddress || '');
  const [licenseRef, setLicenseRef] = useState(() => currentProProfile?.licenseRef || '');
  const [primaryCategory, setPrimaryCategory] = useState(() => currentProProfile?.primaryCategory || 'plumbing');
  const [selectedSubs, setSelectedSubs] = useState<string[]>(() => currentProProfile?.subcategories || []);
  const [skillsText, setSkillsText] = useState(() => (currentProProfile?.skills || []).join(', '));
  const [yearsExperience, setYearsExperience] = useState(() => String(currentProProfile?.yearsExperience ?? 0));
  const [visitCharge, setVisitCharge] = useState(() => String(currentProProfile?.visitCharge ?? 150));
  const [workingDays, setWorkingDays] = useState<string[]>(
    () =>
      currentProProfile?.workingDays?.length
        ? currentProProfile.workingDays
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  );
  const [workingHours, setWorkingHours] = useState(() => currentProProfile?.workingHours || '09:00 – 19:00');
  const [description, setDescription] = useState(() => currentProProfile?.description || '');

  // Consent checkboxes — strictly UNCHECKED by default until affirmatively selected
  const [termsAccepted, setTermsAccepted] = useState(() => termsStatus === 'ACCEPTED');
  const [aiConsentOptIn, setAiConsentOptIn] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyMode, setBusyMode] = useState<'draft' | 'submit' | 'verify' | null>(null);

  useEffect(() => {
    if (termsStatus === 'ACCEPTED') setTermsAccepted(true);
  }, [termsStatus]);

  const clearErr = (k: string) => {
    setFieldErrors((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const selectedCatObj =
    SERVICE_CATEGORIES.find((c) => c.id === primaryCategory) || SERVICE_CATEGORIES[0];

  const proStage = isPro
    ? mapVerificationStatusToStage(
        currentProProfile?.verificationStatus || 'Registration Incomplete',
        Boolean(currentProProfile?.isEligible)
      )
    : null;
  const proStageMeta = proStage ? getOnboardingStageMeta(proStage) : null;

  const formattedLocality = formatVerifiedLocationLabel(location) || location.locality.trim();

  const toggleSub = (sub: string) => {
    setSelectedSubs((prev) => (prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]));
    clearErr('selectedSubs');
  };

  const toggleDay = (day: string) => {
    setWorkingDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
    clearErr('workingDays');
  };

  const handleSave = async (mode: 'DRAFT' | 'SUBMIT') => {
    setFormError('');
    setNotice('');
    setFieldErrors({});

    if (!isPro) {
      const errs =
        mode === 'SUBMIT'
          ? validateCustomerOnboarding(
              {
                displayName,
                mobile,
                preferredLanguage: lang,
                preferredLocality: formattedLocality,
                termsAccepted: termsAccepted || termsStatus === 'ACCEPTED',
              },
              true
            )
          : {};
      if (mode === 'SUBMIT') {
        const missingAddressParts: string[] = [];
        if (!location.locality?.trim()) missingAddressParts.push('locality');
        if (!location.city?.trim()) missingAddressParts.push('city');
        if (!location.state?.trim()) missingAddressParts.push('state');
        if (!isValidIndianPin(location.postalCode || '')) missingAddressParts.push('6-digit PIN code');
        if (!location.buildingNumber?.trim()) missingAddressParts.push('building/house number');
        if (!location.streetRoad?.trim()) missingAddressParts.push('street/road');
        if (!location.landmark?.trim()) missingAddressParts.push('landmark');
        if (!(location.completeAddress || location.fullAddress || '').trim()) {
          missingAddressParts.push('complete address');
        }
        if (missingAddressParts.length > 0) {
          errs.locality = `Please complete: ${missingAddressParts.join(', ')}.`;
        }
      }
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        setFormError(tr(lang, 'valReviewHighlighted'));
        return;
      }
      setBusyMode(mode === 'DRAFT' ? 'draft' : 'submit');
      try {
        // Store complete private address strictly in owner-isolated privateCustomerAddresses/{uid}
        if (
          location.locality?.trim() &&
          location.city?.trim() &&
          location.state?.trim() &&
          isValidIndianPin(location.postalCode || '') &&
          location.buildingNumber?.trim() &&
          location.streetRoad?.trim() &&
          location.landmark?.trim() &&
          (location.completeAddress || location.fullAddress || '').trim()
        ) {
          const privRes = await addressPrivacyApi.savePrivateAddress({
            locality: location.locality.trim(),
            city: location.city.trim(),
            state: location.state.trim(),
            postalCode: (location.postalCode || '').trim(),
            buildingNumber: location.buildingNumber.trim(),
            streetRoad: location.streetRoad.trim(),
            landmark: location.landmark.trim(),
            completeAddress: (location.completeAddress || location.fullAddress || '').trim(),
            latitude: location.latitude,
            longitude: location.longitude,
            placeId: location.placeId,
            eLoc: location.eLoc,
            localityVerified: location.localityVerified,
            locationSource: location.locationSource,
          });
          if (!privRes.ok && mode === 'SUBMIT' && privRes.status !== 503) {
            setFormError(privRes.message);
            return;
          }
        }
        const res = await saveCustomerOnboarding({
          displayName: displayName.trim() || firebaseUser?.displayName || 'DURUSTO Member',
          mobile: mobile.trim(),
          preferredLanguage: lang,
          preferredLocality: formattedLocality,
          termsAccepted: mode === 'SUBMIT' ? termsAccepted || termsStatus === 'ACCEPTED' : false,
          aiConsentOptIn: mode === 'SUBMIT' ? aiConsentOptIn : false,
        });
        if (!res.ok) {
          setFormError(res.error || 'Could not save your profile right now.');
          return;
        }
        if (mode === 'DRAFT') setNotice(tr(lang, 'onbDraftSaved'));
      } finally {
        setBusyMode(null);
      }
      return;
    }

    // Service Professional flow
    const skillsArr = skillsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const yearsNum = Math.max(0, Math.round(Number(yearsExperience) || 0));
    const chargeNum = Math.max(0, Math.round(Number(visitCharge) || 0));

    if (mode === 'SUBMIT') {
      const errs = validateProfessionalApplication(
        {
          displayName: displayName.trim() || legalName.trim(),
          legalName,
          mobile,
          residentialAddress,
          licenseRef,
          locality: formattedLocality,
          primaryCategory,
          subcategories: selectedSubs,
          skills: skillsArr,
          yearsExperience: yearsNum,
          visitCharge: chargeNum,
          workingDays,
          workingHours,
          description,
          termsAccepted: termsAccepted || termsStatus === 'ACCEPTED',
        },
        true
      );
      if (Object.keys(errs).length > 0) {
        setFieldErrors(errs);
        setFormError(tr(lang, 'valReviewHighlighted'));
        return;
      }
    }

    setBusyMode(mode === 'DRAFT' ? 'draft' : 'submit');
    try {
      const res = await saveProfessionalApplication(
        {
          displayName: displayName.trim() || legalName.trim() || 'Service Professional',
          legalName: legalName.trim() || firebaseUser?.displayName || 'Service Professional',
          mobile: mobile.trim(),
          residentialAddress: residentialAddress.trim(),
          licenseRef: licenseRef.trim(),
          primaryCategory,
          subcategories: selectedSubs,
          skills: skillsArr,
          yearsExperience: yearsNum,
          description: description.trim(),
          locality: formattedLocality || 'Location not set',
          lat: location.latitude,
          lng: location.longitude,
          formattedAddress: location.formattedAddress,
          city: location.city,
          state: location.state,
          postalCode: location.postalCode,
          placeId: location.placeId,
          eLoc: location.eLoc,
          visitCharge: chargeNum,
          workingDays,
          workingHours: workingHours.trim() || '09:00 – 19:00',
          termsAccepted: mode === 'SUBMIT' ? termsAccepted || termsStatus === 'ACCEPTED' : false,
        },
        mode
      );
      if (!res.ok) {
        setFormError(res.error || 'Could not save your application right now.');
        return;
      }
      setNotice(
        mode === 'SUBMIT' ? tr(lang, 'onbApplicationSubmitted') : tr(lang, 'onbDraftSaved')
      );
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-3 sm:px-6">
          <DurustoLogo variant="horizontal" size="sm" />
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openLanguagePicker}
              aria-label={tr(lang, 'language')}
              className="flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer sm:px-3"
            >
              <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline max-w-[80px] truncate">{langMeta.nativeLabel}</span>
            </button>
            <Button variant="secondary" size="sm" onClick={() => void signOut()}>
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden min-[420px]:inline">{tr(lang, 'signOut')}</span>
            </Button>
            <GlobalMenuTrigger />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
        <Card variant="default" padding="lg">
          {/* Header & Verified Identity Strip */}
          <div className="border-b border-[var(--line)] pb-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="success" label={tr(lang, 'onbGoogleConfirmedBadge')} />
              {proStageMeta && <StatusBadge tone={proStageMeta.tone} label={proStageMeta.label} />}
            </div>
            <h1 className="font-display mt-2 text-2xl font-bold text-[var(--ink)]">
              {isPro ? tr(lang, 'onbProTitle') : tr(lang, 'onbCustomerTitle')}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
              {isPro ? tr(lang, 'onbProSubtitle') : tr(lang, 'onbCustomerSubtitle')}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="font-medium text-[var(--ink)] truncate">
                  {firebaseUser?.email || currentUserProfile?.email || ''}
                </span>
                <span className="text-[var(--muted)] shrink-0">
                  {firebaseUser?.providerData?.some((p) => p.providerId === 'google.com')
                    ? '· Google'
                    : firebaseUser?.emailVerified
                      ? '· Email verified'
                      : '· Verification pending'}
                </span>
              </div>
              {firebaseUser && !firebaseUser.emailVerified && (
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={async () => {
                    setBusyMode('verify');
                    const res = await resendVerificationEmail();
                    setBusyMode(null);
                    if (res.ok) setNotice('Verification email sent. Check your inbox and spam folder.');
                    else setFormError(res.error || 'Could not send verification email right now.');
                  }}
                  className="shrink-0 font-semibold text-[var(--brand)] underline cursor-pointer disabled:opacity-60"
                >
                  {busyMode === 'verify' ? 'Sending…' : 'Resend email'}
                </button>
              )}
            </div>
          </div>

          {roleMismatchNotice && (
            <div
              role="status"
              className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-3.5 text-xs text-[var(--amber-ink)]"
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

          {/* Professional Application Lifecycle Tracker */}
          {isPro && proStage && (
            <div className="mt-5 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
              <p className="text-xs font-semibold text-[var(--ink)]">Application Lifecycle</p>
              <ol className="mt-2.5 flex flex-wrap items-center gap-2" aria-label="Application progress">
                {PRO_LIFECYCLE_STEPS.map((step, idx) => {
                  const stageOrder = ['DRAFT', 'SUBMITTED', 'VERIFICATION_PENDING', 'APPROVED', 'ACTIVE'];
                  const currentIdx = stageOrder.indexOf(
                    proStage === 'MORE_INFORMATION_REQUIRED' ? 'VERIFICATION_PENDING' : proStage
                  );
                  const reached = currentIdx >= idx;
                  return (
                    <li key={step.id} className="flex items-center gap-1.5 text-[11px]">
                      <span
                        className={`rounded-md px-2 py-1 font-semibold ${
                          reached
                            ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                            : 'bg-[var(--surface)] text-[var(--muted)] border border-[var(--line)]'
                        }`}
                      >
                        {step.label}
                      </span>
                      {idx < PRO_LIFECYCLE_STEPS.length - 1 && (
                        <ArrowRight className="h-3 w-3 text-[var(--muted)]" aria-hidden="true" />
                      )}
                    </li>
                  );
                })}
              </ol>
              {currentProProfile?.reviewNotes && (
                <div className="mt-3 rounded-lg border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-3 text-xs text-[var(--amber-ink)]">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{tr(lang, 'onbAdminReviewNoteTitle')}</span>
                  </p>
                  <p className="mt-1 leading-relaxed">{currentProProfile.reviewNotes}</p>
                </div>
              )}
            </div>
          )}

          {formError && (
            <ErrorState compact message={formError} onDismiss={() => setFormError('')} className="mt-5" />
          )}

          {notice && (
            <div
              role="status"
              className="mt-5 flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-50 p-3.5 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSave('SUBMIT');
            }}
            noValidate
            data-testid={isPro ? 'pro-onboarding-form' : 'customer-onboarding-form'}
            className="mt-6 space-y-5"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
              {!isPro ? (
                <div className="min-w-0">
                  <AssistedFieldHeader
                    fieldId="fullName"
                    lang={lang}
                    htmlFor="onb-name"
                    showMic
                    currentValue={displayName}
                    onValueChange={(next) => {
                      setDisplayName(next);
                      clearErr('fullName');
                    }}
                  />
                  <Input
                    id="onb-name"
                    value={displayName}
                    aria-invalid={fieldErrors.fullName ? true : undefined}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      clearErr('fullName');
                    }}
                    placeholder={tr(lang, 'authFullNamePlaceholder')}
                  />
                  {fieldErrors.fullName && (
                    <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                      {fieldErrors.fullName}
                    </p>
                  )}
                </div>
              ) : (
                <div>
                  <AssistedFieldHeader
                    fieldId="legalName"
                    lang={lang}
                    htmlFor="onb-legal-name"
                    showMic
                    currentValue={legalName}
                    onValueChange={(next) => {
                      setLegalName(next);
                      clearErr('legalName');
                    }}
                  />
                  <Input
                    id="onb-legal-name"
                    value={legalName}
                    aria-invalid={fieldErrors.legalName ? true : undefined}
                    onChange={(e) => {
                      setLegalName(e.target.value);
                      clearErr('legalName');
                    }}
                    placeholder={tr(lang, 'authLegalNamePlaceholder')}
                  />
                  {fieldErrors.legalName && (
                    <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                      {fieldErrors.legalName}
                    </p>
                  )}
                </div>
              )}

              <div>
                <AssistedFieldHeader
                  fieldId="mobile"
                  lang={lang}
                  htmlFor="onb-mobile"
                  showMic
                  currentValue={mobile}
                  onValueChange={(next) => {
                    setMobile(next);
                    clearErr('mobile');
                  }}
                />
                <Input
                  id="onb-mobile"
                  type="tel"
                  autoComplete="tel"
                  value={mobile}
                  aria-invalid={fieldErrors.mobile ? true : undefined}
                  onChange={(e) => {
                    setMobile(e.target.value);
                    clearErr('mobile');
                  }}
                  placeholder={tr(lang, 'authMobilePlaceholder')}
                />
                {fieldErrors.mobile && (
                  <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                    {fieldErrors.mobile}
                  </p>
                )}
              </div>

              {isPro && (
                <div>
                  <AssistedFieldHeader
                    fieldId="fullName"
                    lang={lang}
                    labelOverride={tr(lang, 'authPublicDisplayName')}
                    required={false}
                    htmlFor="onb-display-name"
                    showInlineHelp={false}
                    showMic
                    currentValue={displayName}
                    onValueChange={setDisplayName}
                  />
                  <Input
                    id="onb-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={tr(lang, 'authPublicDisplayNamePlaceholder')}
                  />
                </div>
              )}

              <div>
                <AssistedFieldHeader fieldId="preferredLanguage" lang={lang} showInlineHelp={false} />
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
            </div>

            <div>
              <AssistedFieldHeader
                fieldId={isPro ? 'operatingLocality' : 'preferredLocality'}
                lang={lang}
              />
              <LocationPicker
                lang={lang}
                value={location}
                onChange={(next) => {
                  setLocation(next);
                  clearErr('locality');
                }}
                title={isPro ? tr(lang, 'authOperatingLocality') : tr(lang, 'authPreferredLocality')}
                showStreetAddress={false}
                showDetailedAddressFields={!isPro}
                hideExactCoords={isPro}
                showConfirmButton
                mapHeightClass="h-[220px]"
              />
              {fieldErrors.locality && (
                <p role="alert" className="mt-1.5 text-xs font-medium text-[var(--danger-ink)]">
                  {fieldErrors.locality}
                </p>
              )}
            </div>

            {isPro && (
              <div className="space-y-5 border-t border-[var(--line)] pt-5">
                <h2 className="font-display text-base font-bold text-[var(--ink)]">
                  {tr(lang, 'authProSectionHeading')}
                </h2>

                <div>
                  <AssistedFieldHeader
                    fieldId="residentialAddress"
                    lang={lang}
                    htmlFor="onb-res-addr"
                    showMic
                    currentValue={residentialAddress}
                    onValueChange={(next) => {
                      setResidentialAddress(next);
                      clearErr('residentialAddress');
                    }}
                  />
                  <Textarea
                    id="onb-res-addr"
                    rows={2}
                    value={residentialAddress}
                    aria-invalid={fieldErrors.residentialAddress ? true : undefined}
                    onChange={(e) => {
                      setResidentialAddress(e.target.value);
                      clearErr('residentialAddress');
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
                    htmlFor="onb-license-ref"
                    showMic
                    currentValue={licenseRef}
                    onValueChange={setLicenseRef}
                  />
                  <Input
                    id="onb-license-ref"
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
                      htmlFor="onb-category"
                      showInlineHelp={false}
                    />
                    <Select
                      id="onb-category"
                      value={primaryCategory}
                      onChange={(e) => {
                        setPrimaryCategory(e.target.value);
                        setSelectedSubs([]);
                        clearErr('selectedSubs');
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
                      htmlFor="onb-years"
                      showInlineHelp={false}
                    />
                    <Input
                      id="onb-years"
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
                      htmlFor="onb-charge"
                      showInlineHelp={false}
                    />
                    <Input
                      id="onb-charge"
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
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={tr(lang, 'authSubcategoriesLabel')}>
                    {selectedCatObj.subcategories.map((sub) => {
                      const active = selectedSubs.includes(sub);
                      return (
                        <button
                          key={sub}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleSub(sub)}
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
                  <div>
                    <AssistedFieldHeader
                      fieldId="skills"
                      lang={lang}
                      htmlFor="onb-skills"
                      showMic
                      currentValue={skillsText}
                      onValueChange={setSkillsText}
                    />
                    <Input
                      id="onb-skills"
                      value={skillsText}
                      onChange={(e) => setSkillsText(e.target.value)}
                      placeholder="Leak detection, pipe fitting"
                    />
                  </div>
                  <div>
                    <AssistedFieldHeader
                      fieldId="workingHours"
                      lang={lang}
                      htmlFor="onb-hours"
                      showMic
                      currentValue={workingHours}
                      onValueChange={setWorkingHours}
                    />
                    <Input
                      id="onb-hours"
                      value={workingHours}
                      onChange={(e) => setWorkingHours(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <AssistedFieldHeader fieldId="workingDays" lang={lang} showInlineHelp={false} />
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={tr(lang, 'authWorkingDaysLabel')}>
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
                  {fieldErrors.workingDays && (
                    <p role="alert" className="mt-1 text-xs font-medium text-[var(--danger-ink)]">
                      {fieldErrors.workingDays}
                    </p>
                  )}
                </div>

                <div>
                  <AssistedFieldHeader
                    fieldId="proDescription"
                    lang={lang}
                    htmlFor="onb-description"
                    showMic
                    currentValue={description}
                    onValueChange={setDescription}
                  />
                  <Textarea
                    id="onb-description"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={tr(lang, 'authProDescPlaceholder')}
                  />
                </div>
              </div>
            )}

            {/* Terms Acceptance & Independent Optional AI Consent */}
            <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
              <div>
                <AssistedFieldHeader fieldId="termsAcceptance" lang={lang} showInlineHelp={false} />
                <label className="flex min-h-[40px] items-start gap-2.5 text-xs text-[var(--ink)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termsAccepted || termsStatus === 'ACCEPTED'}
                    disabled={termsStatus === 'ACCEPTED'}
                    aria-invalid={fieldErrors.termsAccepted ? true : undefined}
                    onChange={(e) => {
                      setTermsAccepted(e.target.checked);
                      clearErr('termsAccepted');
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
                    (v{TERMS_VERSION}) {tr(lang, 'authTermsCheckboxAnd')}{' '}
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
                    .{termsStatus === 'ACCEPTED' ? ` ${tr(lang, 'authAlreadyRecordedOnAccount')}` : ''}
                  </span>
                </label>
                {fieldErrors.termsAccepted && (
                  <p role="alert" className="mt-1 ps-6 text-xs font-medium text-[var(--danger-ink)]">
                    {fieldErrors.termsAccepted}
                  </p>
                )}
              </div>

              {!isPro && aiConsentStatus !== 'GRANTED' && (
                <div className="border-t border-[var(--line)] pt-3">
                  <AssistedFieldHeader fieldId="aiConsent" lang={lang} showInlineHelp={false} />
                  <label className="flex min-h-[40px] items-start gap-2.5 text-xs text-[var(--muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiConsentOptIn}
                      onChange={(e) => setAiConsentOptIn(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--brand)] shrink-0"
                    />
                    <span className="leading-relaxed">
                      <strong className="font-semibold text-[var(--ink)]">{tr(lang, 'authOptionalAiPrefix')}</strong>{' '}
                      {tr(lang, 'authOptionalAiBody')}
                    </span>
                  </label>
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={busyMode !== null}
                onClick={() => void handleSave('DRAFT')}
              >
                {busyMode === 'draft' ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{tr(lang, 'onbSaveDraft')}</span>
              </Button>

              <Button type="submit" variant="primary" size="lg" disabled={busyMode !== null}>
                {busyMode === 'submit' ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isPro
                    ? proStage === 'MORE_INFORMATION_REQUIRED'
                      ? tr(lang, 'onbResubmitForReview')
                      : tr(lang, 'onbSubmitForReview')
                    : tr(lang, 'onbCompleteRegistration')}
                </span>
              </Button>
            </div>
          </form>
        </Card>
      </main>
    </div>
  );
};
