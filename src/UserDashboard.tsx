import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileText,
  Globe,
  HelpCircle,
  Home,
  LogOut,
  MapPin,
  Mic,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { getCategoryName, PHASE_META, SERVICE_CATEGORIES } from '../data/categories';
import { SUPPORTED_LANGUAGES, tr } from '../data/i18n';
import { fallbackClassifyProblem } from '../data/sampleData';
import type { AiClassificationResult, ProfessionalProfile } from '../types';
import { SafeImage } from './SafeImage';
import { LocalityMap } from './LocalityMap';
import { RepairCardView } from './RepairCardView';
import { BookingWorkspace } from './BookingWorkspace';
import { LocationPicker, type LocationPickerValue } from './LocationPicker';
import { PrivacyRightsPanel } from './PrivacyRightsPanel';
import { HelpSupportPanel } from './HelpSupportPanel';
import { SlotPickerCard } from './SlotPickerCard';
import { DEFAULT_APP_TIMEZONE, getDefaultAppointmentDate, validateOneHourSlot } from '../lib/scheduling';
import { fetchProviderAvailabilityApi, MAX_DISPATCH_PROS } from '../lib/firestoreService';
import { computeFairLocationMatchScore, formatDistanceKm, formatDurationMinutes, isValidLatLng } from '../lib/geo';
import { mapplsApi, type MapplsDistanceEntry } from '../lib/mapplsClient';
import { authorizedFetch, hasAiConsentOptInHint } from '../lib/apiClient';
import { PRIVACY_NOTICE_VERSION } from '../data/complianceRegistry';
import type { AddressLabelType, GeoCoordinates, ProviderAvailabilitySchedule, TimeSlotWindow } from '../types';

type UserTab = 'discover' | 'categories' | 'bookings' | 'cards' | 'addresses' | 'notifications' | 'profile' | 'privacy' | 'support';

export const UserDashboard: React.FC = () => {
  const {
    lang,
    setLang,
    isDark,
    toggleDark,
    isSandboxMode,
    dbError,
    clearDbError,
    dbLoading,
    currentUserProfile,
    professionals,
    requests,
    repairCards,
    complaints,
    notifications,
    providerAvailabilityMap,
    signOut,
    updateUserProfile,
    addSavedAddress,
    removeSavedAddress,
    setDefaultSavedAddress,
    createAndDispatchRequest,
    markNotificationRead,
    resetSandboxData,
  } = useDurusto();

  const [tab, setTab] = useState<UserTab>('discover');
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  // Discovery flow state
  const [problemText, setProblemText] = useState('');
  const [voiceNote, setVoiceNote] = useState('');
  const [mediaPreview, setMediaPreview] = useState<{ name: string; url: string; type: 'image' | 'video'; base64?: string; mime?: string } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<AiClassificationResult | null>(null);
  const [followUpInput, setFollowUpInput] = useState('');
  const [confirmedCategory, setConfirmedCategory] = useState<string | null>(null);
  const [confirmedSubcategory, setConfirmedSubcategory] = useState<string>('');
  const [sortMode, setSortMode] = useState<'fair' | 'near' | 'rating'>('fair');
  const [selectedProIds, setSelectedProIds] = useState<string[]>([]);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [detailPro, setDetailPro] = useState<ProfessionalProfile | null>(null);
  const [preferredDate, setPreferredDate] = useState(() => getDefaultAppointmentDate(new Date(), DEFAULT_APP_TIMEZONE));
  const [preferredStartTime, setPreferredStartTime] = useState('10:00');
  const [preferredSlot, setPreferredSlot] = useState<TimeSlotWindow | null>(() => {
    const res = validateOneHourSlot({
      date: getDefaultAppointmentDate(new Date(), DEFAULT_APP_TIMEZONE),
      startTime: '10:00',
      endTime: '11:00',
      timezone: DEFAULT_APP_TIMEZONE,
    });
    return res.valid && res.slot ? res.slot : null;
  });
  const [livePickerSchedule, setLivePickerSchedule] = useState<ProviderAvailabilitySchedule | null>(null);
  const [livePickerLocks, setLivePickerLocks] = useState<Array<{ startUtc: string; endUtc: string; requestId: string; status: 'LOCKED' }>>([]);
  const [livePickerNote, setLivePickerNote] = useState('');

  useEffect(() => {
    if (isSandboxMode || selectedProIds.length === 0) {
      setLivePickerSchedule(null);
      setLivePickerLocks([]);
      setLivePickerNote('');
      return;
    }
    const targetProId = selectedProIds[0];
    let cancelled = false;
    setLivePickerNote('');
    fetchProviderAvailabilityApi(targetProId, preferredDate)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setLivePickerSchedule(res.data.schedule);
          setLivePickerLocks(
            res.data.bookedSlots.map((b, idx) => ({
              requestId: `busy_${idx}`,
              startUtc: b.startUtc,
              endUtc: b.endUtc,
              status: 'LOCKED' as const,
            }))
          );
        } else {
          setLivePickerSchedule(null);
          setLivePickerLocks([]);
          setLivePickerNote(res.message || 'Live availability preview unavailable right now; slots are re-checked on acceptance.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLivePickerSchedule(null);
          setLivePickerLocks([]);
          setLivePickerNote('Live availability preview unavailable right now; slots are re-checked on acceptance.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isSandboxMode, selectedProIds, preferredDate]);

  // Address form (structured Mappls-ready location)
  const [addrLabelType, setAddrLabelType] = useState<AddressLabelType>('Home');
  const [addrCustomLabel, setAddrCustomLabel] = useState('Home');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrMakeDefault, setAddrMakeDefault] = useState(true);
  const [addrPicker, setAddrPicker] = useState<LocationPickerValue>({ locality: '', fullAddress: '' });

  // Customer discovery location state (never forces GPS)
  const [showDiscoveryPicker, setShowDiscoveryPicker] = useState(false);
  const [customerLocation, setCustomerLocation] = useState<LocationPickerValue>({ locality: '' });
  const [drivingMatrix, setDrivingMatrix] = useState<Record<string, MapplsDistanceEntry>>({});
  const [matrixNote, setMatrixNote] = useState('');
  const [discoveryRoute, setDiscoveryRoute] = useState<Array<[number, number]>>([]);

  // Complaint preset when jumping from a booking
  const [complaintPreset, setComplaintPreset] = useState<{ requestId: string; repairId: string } | null>(null);

  const myRequests = useMemo(
    () => requests.filter((r) => isSandboxMode || !currentUserProfile || r.userId === currentUserProfile.uid),
    [requests, currentUserProfile, isSandboxMode]
  );
  const myNotifications = notifications.filter((n) => n.recipientRole === 'USER');
  const unreadCount = myNotifications.filter((n) => !n.read).length;

  const defaultSavedAddress = useMemo(
    () => (currentUserProfile?.savedAddresses || []).find((a) => a.isDefault) ?? (currentUserProfile?.savedAddresses || [])[0] ?? null,
    [currentUserProfile?.savedAddresses]
  );

  const effectiveCustomerCoords: GeoCoordinates | null = useMemo(() => {
    if (isValidLatLng(customerLocation.latitude, customerLocation.longitude)) {
      return { latitude: customerLocation.latitude!, longitude: customerLocation.longitude! };
    }
    if (defaultSavedAddress && isValidLatLng(defaultSavedAddress.latitude, defaultSavedAddress.longitude)) {
      return { latitude: defaultSavedAddress.latitude!, longitude: defaultSavedAddress.longitude! };
    }
    return null;
  }, [customerLocation, defaultSavedAddress]);

  const effectiveCustomerLocality = customerLocation.locality || defaultSavedAddress?.locality || currentUserProfile?.preferredLocality || '';

  const matchingProsMeta = useMemo(() => {
    if (!confirmedCategory) return [];
    const list = professionals.filter(
      (p) => p.isEligible && (p.primaryCategory === confirmedCategory || p.secondaryCategories.includes(confirmedCategory))
    );
    const pool = list.length > 0 ? list : professionals.filter((p) => p.isEligible);
    const drivingDistKm: Record<string, number | undefined> = {};
    Object.entries(drivingMatrix).forEach(([pid, entry]) => {
      if (typeof entry.distanceMeters === 'number') drivingDistKm[pid] = entry.distanceMeters / 1000;
    });

    const scored = pool.map((pro) => ({
      pro,
      meta: computeFairLocationMatchScore(pro, {
        categoryId: confirmedCategory,
        subcategory: confirmedSubcategory,
        customerCoords: effectiveCustomerCoords,
        customerLocality: effectiveCustomerLocality,
        drivingDistancesKm: drivingDistKm,
      }),
    }));

    return scored.sort((a, b) => {
      if (sortMode === 'near') {
        const da = drivingDistKm[a.pro.uid] ?? a.meta.aerialKm ?? a.pro.distanceKm;
        const db = drivingDistKm[b.pro.uid] ?? b.meta.aerialKm ?? b.pro.distanceKm;
        return da - db;
      }
      if (sortMode === 'rating') return b.pro.rating - a.pro.rating;
      return b.meta.score - a.meta.score;
    });
  }, [professionals, confirmedCategory, confirmedSubcategory, sortMode, effectiveCustomerCoords, effectiveCustomerLocality, drivingMatrix]);

  const matchingPros = useMemo(() => matchingProsMeta.map((item) => item.pro), [matchingProsMeta]);

  // Fetch Mappls Distance Matrix ETA when customer coords & eligible pros exist
  React.useEffect(() => {
    if (!confirmedCategory || !effectiveCustomerCoords || matchingPros.length === 0) {
      setDrivingMatrix({});
      setMatrixNote('');
      return;
    }
    let active = true;
    const validPros = matchingPros.filter((p) => isValidLatLng(p.lat, p.lng)).slice(0, 12);
    if (validPros.length === 0) return;

    mapplsApi
      .getDistanceMatrix(
        effectiveCustomerCoords,
        validPros.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        true
      )
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data?.entries) {
          const map: Record<string, MapplsDistanceEntry> = {};
          res.data.entries.forEach((entry, idx) => {
            const p = validPros[idx];
            if (p) map[p.uid] = entry;
          });
          setDrivingMatrix(map);
          setMatrixNote('Driving distance & ETA via Mappls Distance Matrix ETA.');
        } else {
          setDrivingMatrix({});
          setMatrixNote(
            res.code === 'MAPPLS_NOT_CONFIGURED'
              ? 'Showing straight-line aerial distance only (NOT driving ETA — configure Mappls server credentials for live traffic ETA).'
              : 'Live driving ETA unavailable; showing straight-line aerial distance only.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [confirmedCategory, effectiveCustomerCoords, matchingPros.length]);

  const handlePreviewRouteToPro = async (pro: ProfessionalProfile) => {
    if (!effectiveCustomerCoords || !isValidLatLng(pro.lat, pro.lng)) {
      setMatrixNote('Set your location first to preview a driving route.');
      return;
    }
    const res = await mapplsApi.getRoute(
      effectiveCustomerCoords,
      { latitude: pro.lat, longitude: pro.lng },
      true
    );
    if (res.ok && res.data?.coordinates?.length) {
      setDiscoveryRoute(res.data.coordinates);
      setMatrixNote(`Route to ${pro.displayName}: ${formatDistanceKm(res.data.distanceMeters / 1000)} · ${formatDurationMinutes(res.data.durationSeconds)} (Mappls Route ETA).`);
    } else {
      setDiscoveryRoute([]);
      setMatrixNote(
        res.code === 'MAPPLS_NOT_CONFIGURED'
          ? 'Route preview requires Mappls backend credentials.'
          : res.error || 'Could not compute route preview right now.'
      );
    }
  };

  const handleVoiceInput = () => {
    interface BrowserSpeechRecognition {
      lang: string;
      onstart: (() => void) | null;
      onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
      onerror: (() => void) | null;
      start: () => void;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceNote('Voice recognition is not supported in this browser. You can type or use your keyboard microphone.');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'en' ? 'en-IN' : `${lang}-IN`;
      rec.onstart = () => setVoiceNote('Listening — speak your problem clearly...');
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        setProblemText((prev) => (prev ? `${prev} ${transcript}` : transcript));
        setVoiceNote('Voice captured.');
      };
      rec.onerror = () => setVoiceNote('Could not capture voice. Please check microphone permissions or type.');
      rec.start();
    } catch {
      setVoiceNote('Unable to start voice capture here.');
    }
  };

  const handleDiscoveryMedia = (file: File) => {
    const allowedImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    const isVideo = file.type.startsWith('video/');
    if (!allowedImage && !isVideo) {
      setAiError('Unsupported file format. Please choose a JPEG, PNG, WebP image, or video file.');
      return;
    }
    if (file.size > 25_000_000) {
      setAiError('File exceeds the 25 MB zero-cost preview limit. Please choose a smaller file.');
      return;
    }
    setAiError('');
    if (mediaPreview?.url) {
      URL.revokeObjectURL(mediaPreview.url);
    }
    const url = URL.createObjectURL(file);
    if (allowedImage && file.size <= 3_500_000) {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const base64 = res.split(',')[1];
        setMediaPreview({ name: file.name, url, type: 'image', base64, mime: file.type });
      };
      reader.readAsDataURL(file);
    } else {
      setMediaPreview({ name: file.name, url, type: isVideo ? 'video' : 'image' });
    }
  };

  const handleAnalyzeProblem = async (extraAnswer?: string) => {
    const text = problemText.trim();
    if (!text) {
      setAiError('Please describe your problem first.');
      return;
    }

    // Strict opt-in UX pre-check (NEVER authoritative — backend verifies Firestore consentRecords independently!)
    if (!hasAiConsentOptInHint(currentUserProfile?.uid, PRIVACY_NOTICE_VERSION)) {
      setAiResult(null);
      setConfirmedCategory(null);
      setSelectedProIds([]);
      setAiError(
        `Optional AI classification requires explicit consent under notice ${PRIVACY_NOTICE_VERSION}. No text or photo was sent to Gemini. Enable AI_PROBLEM_CLASSIFICATION in Privacy Rights or select a service category manually.`
      );
      return;
    }

    setAiError('');
    setAnalyzing(true);
    setConfirmedCategory(null);
    setSelectedProIds([]);

    try {
      // Never send spoofable client consent headers — server verifies authoritative consentRecords
      const res = await authorizedFetch('/api/ai/classify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          problemText: text,
          language: lang,
          followUpAnswers: extraAnswer ? [extraAnswer] : [],
          imageBase64: mediaPreview?.base64,
          imageMimeType:
            mediaPreview?.mime && ['image/jpeg', 'image/png', 'image/webp'].includes(mediaPreview.mime)
              ? mediaPreview.mime
              : undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setAiResult({ ...data.result, source: 'GEMINI_BACKEND' });
      } else {
        let code = '';
        let serverMsg = '';
        try {
          const errBody = await res.json();
          code = errBody?.code || '';
          serverMsg = typeof errBody?.error === 'string' ? errBody.error : '';
        } catch {
          // ignore non-JSON error bodies
        }
        if (
          res.status === 403 &&
          (code === 'CONSENT_REQUIRED' || code === 'CONSENT_WITHDRAWN' || code === 'CONSENT_NOTICE_OUTDATED')
        ) {
          setAiResult(null);
          setAiError(
            serverMsg ||
              'Optional AI classification is blocked until active consent is recorded for the current privacy notice. Browse Categories manually.'
          );
          return;
        }
        if (res.status === 503 && (code === 'CONSENT_STORE_UNAVAILABLE' || code === 'AUTHORITY_STORE_UNAVAILABLE')) {
          setAiResult(null);
          setAiError(
            'Optional AI processing is temporarily unavailable because server-side consent verification cannot reach authoritative storage. Please select a service category manually.'
          );
          return;
        }
        const fb = fallbackClassifyProblem(extraAnswer ? `${text}. ${extraAnswer}` : text);
        setAiResult(fb);
        setAiError(
          res.status === 401
            ? 'Live Gemini AI requires a verified signed-in account. Showing clearly labeled DEMO_FALLBACK keyword suggestion.'
            : res.status === 429 && code === 'AI_DAILY_QUOTA_REACHED'
              ? 'Daily free AI classification limit reached; showing clearly labeled DEMO_FALLBACK keyword suggestion. You can also browse categories directly.'
              : res.status === 503 && code === 'GEMINI_NOT_CONFIGURED'
                ? 'Live Gemini AI requires GEMINI_API_KEY to be configured on the server. Showing clearly labeled DEMO_FALLBACK keyword suggestion.'
                : res.status === 504 && code === 'GEMINI_TIMEOUT'
                  ? 'Gemini AI request timed out; showing clearly labeled DEMO_FALLBACK keyword suggestion.'
                  : 'Gemini backend is temporarily unavailable; showing clearly labeled DEMO_FALLBACK keyword suggestion.'
        );
      }
    } catch {
      const fb = fallbackClassifyProblem(extraAnswer ? `${text}. ${extraAnswer}` : text);
      setAiResult(fb);
      setAiError('Network issue reaching AI route; showing clearly labeled demo fallback classification.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConfirmAiAndFind = () => {
    if (!aiResult?.categoryId) return;
    setConfirmedCategory(aiResult.categoryId);
    setConfirmedSubcategory(aiResult.subcategory);
    setSelectedProIds([]);
  };

  const handlePickCategoryDirect = (catId: string, sub?: string) => {
    const cat = SERVICE_CATEGORIES.find((c) => c.id === catId);
    if (!cat) return;
    const chosenSub = sub || cat.subcategories[0];
    setConfirmedCategory(catId);
    setConfirmedSubcategory(chosenSub);
    setProblemText((prev) => prev || `${cat.nameEn}: ${chosenSub}`);
    setTab('discover');
    setSelectedProIds([]);
  };

  const toggleSelectPro = (pid: string) => {
    setDispatchError('');
    setSelectedProIds((prev) => {
      if (prev.includes(pid)) return prev.filter((id) => id !== pid);
      if (prev.length >= MAX_DISPATCH_PROS) {
        setDispatchError(`Maximum ${MAX_DISPATCH_PROS} professionals per single request batch.`);
        return prev;
      }
      return [...prev, pid];
    });
  };

  const handleDispatchSelected = async () => {
    if (!confirmedCategory || selectedProIds.length === 0 || dispatching) return;
    setDispatchError('');
    setDispatching(true);
    try {
      const created = await createAndDispatchRequest({
        categoryId: confirmedCategory,
        subcategory: confirmedSubcategory || 'General',
        problemText: problemText.trim() || `${getCategoryName(confirmedCategory, lang)} request`,
        aiSummary: aiResult?.structuredSummary,
        aiRecommendedCategory: aiResult?.categoryName,
        discoveryMediaName: mediaPreview?.name,
        selectedProIds: selectedProIds.slice(0, MAX_DISPATCH_PROS),
        requestedSlot: preferredSlot || undefined,
      });
      if (!created) {
        setDispatchError('Could not confirm dispatch with Firestore. Your request was NOT sent — please check your connection or permissions and try again.');
        return;
      }
      setActiveRequestId(created.id);
      setTab('bookings');
    } finally {
      setDispatching(false);
    }
  };

  const activeBooking = myRequests.find((r) => r.id === activeRequestId) ?? myRequests[0] ?? null;

  const navItems: Array<{ id: UserTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'categories', label: 'Categories', icon: Search },
    { id: 'bookings', label: `Bookings (${myRequests.length})`, icon: ClipboardList },
    { id: 'cards', label: 'Repair Cards', icon: FileText },
    { id: 'addresses', label: 'Addresses', icon: MapPin },
    { id: 'notifications', label: unreadCount ? `Alerts (${unreadCount})` : 'Alerts', icon: Bell },
    { id: 'profile', label: 'Profile', icon: UserIcon },
    { id: 'privacy', label: 'Privacy & Rights', icon: ShieldCheck },
    { id: 'support', label: 'Support', icon: HelpCircle },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--line)] bg-[var(--surface)] lg:flex">
        <div>
          <div className="border-b border-[var(--line)] px-5 py-4">
            <span className="font-display text-lg font-extrabold tracking-tight text-[var(--brand)]">DURUSTO</span>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              User Portal{isSandboxMode ? ' · Sandbox' : ''}
            </p>
          </div>
          <nav className="space-y-1 p-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-[var(--line)] p-4 space-y-3">
          <div className="flex items-center gap-2.5">
            <SafeImage
              src={currentUserProfile?.photoUrl || ''}
              alt={currentUserProfile?.displayName || 'User avatar'}
              className="h-9 w-9 rounded-full object-cover border border-[var(--line)]"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--ink)]">{currentUserProfile?.displayName}</p>
              <p className="truncate text-[11px] text-[var(--muted)]">{currentUserProfile?.verificationStatus}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleDark}
              className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] text-xs text-[var(--ink)] cursor-pointer"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{isDark ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] text-xs text-[var(--danger)] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{tr(lang, 'signOut')}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-8">
        {/* Compact Mobile Top Header */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface)]/95 px-4 py-3 backdrop-blur-md lg:hidden">
          <span className="font-display text-base font-extrabold text-[var(--brand)]">DURUSTO</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleDark} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)]" aria-label="Toggle theme">
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button type="button" onClick={signOut} className="flex h-9 items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 text-xs font-medium">
              <LogOut className="h-3.5 w-3.5" /> Exit
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
          {dbError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-4 py-3 text-xs text-[var(--danger)]" role="alert">
              <span>{dbError}</span>
              <button type="button" onClick={clearDbError} className="font-semibold underline cursor-pointer">
                Dismiss
              </button>
            </div>
          )}
          {!isSandboxMode && dbLoading && (
            <p className="mb-4 text-xs text-[var(--muted)]" role="status">Syncing records from Firestore...</p>
          )}
          {/* DISCOVER TAB */}
          {tab === 'discover' && (
            <div className="space-y-8">
              <div>
                <p className="text-xs font-medium text-[var(--brand)]">
                  Welcome, {currentUserProfile?.displayName} · {currentUserProfile?.preferredLocality}
                </p>
                <h1 className="font-display mt-1 text-2xl font-extrabold text-[var(--ink)] sm:text-3xl">
                  {tr(lang, 'describeHeading')}
                </h1>
                <p className="mt-1.5 text-sm text-[var(--muted)]">
                  Explain the issue in your own words. We suggest a service category and ask for your confirmation before finding professionals.
                </p>
              </div>

              <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6">
                <textarea
                  rows={3}
                  value={problemText}
                  onChange={(e) => setProblemText(e.target.value)}
                  placeholder={tr(lang, 'describePlaceholder')}
                  className="w-full resize-none rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 text-sm leading-relaxed text-[var(--ink)] focus:border-[var(--brand)]"
                />

                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleVoiceInput}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                  >
                    <Mic className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                    <span>{tr(lang, 'voiceButton')}</span>
                  </button>

                  <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)]">
                    <Camera className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                    <span>{tr(lang, 'mediaButton')}</span>
                    <input
                      type="file"
                      accept="image/*,video/*"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleDiscoveryMedia(f);
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => handleAnalyzeProblem()}
                    className="ml-auto flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-60 cursor-pointer"
                  >
                    <span>{analyzing ? 'Analyzing...' : tr(lang, 'analyzeButton')}</span>
                  </button>
                </div>

                {voiceNote && <p className="mt-2.5 text-xs text-[var(--muted)]">{voiceNote}</p>}
                {aiError && <p className="mt-2.5 text-xs text-[var(--amber-ink)] bg-[var(--amber-soft)] rounded-lg px-3 py-2">{aiError}</p>}

                {mediaPreview && (
                  <div className="mt-4 flex items-start gap-3 rounded-xl border border-[var(--line)] p-3">
                    {mediaPreview.type === 'video' ? (
                      <video controls src={mediaPreview.url} className="max-h-40 rounded-lg" />
                    ) : (
                      <img src={mediaPreview.url} alt="Uploaded problem preview" className="h-24 w-24 rounded-lg object-cover" />
                    )}
                    <div className="flex-1 text-xs">
                      <p className="font-medium text-[var(--ink)]">{mediaPreview.name}</p>
                      <p className="mt-0.5 text-[var(--muted)]">Local preview attached to your discovery draft.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMediaPreview(null)}
                      className="p-1.5 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                      aria-label="Remove attachment"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </section>

              {/* AI Recommendation (Requires Explicit User Confirmation!) */}
              {aiResult && !confirmedCategory && (
                <section className="rounded-2xl border border-[var(--brand)]/40 bg-[var(--surface)] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-[var(--brand)]">
                        {aiResult.source === 'GEMINI_BACKEND' ? 'Gemini AI suggestion' : 'Demo fallback keyword suggestion'} · Confidence: {aiResult.confidence}
                      </p>
                      <h2 className="font-display mt-1 text-xl font-bold text-[var(--ink)]">
                        {aiResult.categoryId ? `Recommended: ${aiResult.categoryName}` : 'Could not determine category yet'}
                      </h2>
                      <p className="text-sm text-[var(--muted)]">{aiResult.subcategory}</p>
                    </div>
                  </div>

                  <p className="text-sm text-[var(--ink)]">{aiResult.reason}</p>
                  {aiResult.safetyNote && (
                    <p className="rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--amber-ink)]">
                      Safety note: {aiResult.safetyNote}
                    </p>
                  )}

                  {aiResult.followUpQuestions.length > 0 && (
                    <div className="border-t border-[var(--line)] pt-3">
                      <p className="text-xs font-semibold text-[var(--ink)]">Optional follow-up questions</p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-[var(--muted)]">
                        {aiResult.followUpQuestions.map((q) => (
                          <li key={q}>{q}</li>
                        ))}
                      </ul>
                      <div className="mt-3 flex gap-2">
                        <input
                          type="text"
                          value={followUpInput}
                          onChange={(e) => setFollowUpInput(e.target.value)}
                          placeholder="Add details to refine the recommendation..."
                          className="min-h-[40px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (followUpInput.trim()) {
                              handleAnalyzeProblem(followUpInput.trim());
                              setFollowUpInput('');
                            }
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--line)] px-3 text-xs font-semibold cursor-pointer"
                        >
                          Refine
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-4">
                    {aiResult.categoryId ? (
                      <button
                        type="button"
                        onClick={handleConfirmAiAndFind}
                        className="min-h-[44px] rounded-xl bg-[var(--brand)] px-5 text-sm font-semibold text-[var(--brand-ink)] cursor-pointer"
                      >
                        {tr(lang, 'findProsButton')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab('categories')}
                        className="min-h-[44px] rounded-xl bg-[var(--brand)] px-5 text-sm font-semibold text-[var(--brand-ink)] cursor-pointer"
                      >
                        Browse categories manually
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAiResult(null)}
                      className="min-h-[44px] rounded-xl border border-[var(--line)] px-4 text-sm font-medium text-[var(--muted)] cursor-pointer"
                    >
                      {tr(lang, 'editProblem')}
                    </button>
                  </div>
                </section>
              )}

              {/* Professional Discovery (Only shown AFTER customer confirms recommendation!) */}
              {confirmedCategory && (
                <section className="space-y-5">
                  <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[var(--line)] pt-6">
                    <div>
                      <p className="text-xs text-[var(--brand)] font-medium">
                        Confirmed service: {getCategoryName(confirmedCategory, lang)} · {confirmedSubcategory}
                      </p>
                      <h2 className="font-display mt-1 text-xl font-bold text-[var(--ink)]">
                        Eligible nearby professionals ({matchingPros.length})
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        Paid placement never overrides eligibility. Select one or multiple professionals to send your request.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
                      {(['fair', 'near', 'rating'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSortMode(m)}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                            sortMode === m ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm' : 'text-[var(--muted)]'
                          }`}
                        >
                          {m === 'fair' ? 'Fair match' : m === 'near' ? 'Nearest' : 'Top rated'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Optional Customer Location Bar (never forces GPS) */}
                  <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-[var(--ink)]">
                        <MapPin className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                        <span>
                          Matching near: <strong>{effectiveCustomerLocality || 'All local areas'}</strong>
                          {effectiveCustomerCoords
                            ? ` (${effectiveCustomerCoords.latitude.toFixed(3)}, ${effectiveCustomerCoords.longitude.toFixed(3)})`
                            : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDiscoveryPicker((prev) => !prev)}
                        className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                      >
                        {showDiscoveryPicker ? 'Hide location picker' : 'Change location / GPS'}
                      </button>
                    </div>
                    {matrixNote && <p className="text-[11px] text-[var(--muted)]">{matrixNote}</p>}
                    {showDiscoveryPicker && (
                      <LocationPicker
                        title="Set your service locality (approximate for matching)"
                        value={customerLocation}
                        onChange={(next) => setCustomerLocation(next)}
                        showAddressFields={false}
                        mapHeightClass="h-[220px]"
                        privacyNote="Exact street address is never shared during discovery."
                      />
                    )}
                  </div>

                  <LocalityMap
                    professionals={matchingPros}
                    selectedIds={selectedProIds}
                    onSelectPro={toggleSelectPro}
                    customerLocation={effectiveCustomerCoords}
                    routeCoordinates={discoveryRoute}
                  />

                  <div className="grid gap-4 md:grid-cols-2">
                    {matchingProsMeta.map(({ pro, meta }) => {
                      const isSel = selectedProIds.includes(pro.uid);
                      const dm = drivingMatrix[pro.uid];
                      const distanceLabel =
                        dm && typeof dm.distanceMeters === 'number'
                          ? `${formatDistanceKm(dm.distanceMeters / 1000)} drive · ${formatDurationMinutes(dm.durationSeconds)}`
                          : meta.aerialKm !== null
                          ? `${formatDistanceKm(meta.aerialKm)} aerial`
                          : null;
                      return (
                        <article
                          key={pro.uid}
                          className={`flex flex-col justify-between rounded-2xl border p-5 transition-colors bg-[var(--surface)] ${
                            isSel ? 'border-[var(--brand)] ring-1 ring-[var(--brand)]' : 'border-[var(--line)]'
                          }`}
                        >
                          <div>
                            <div className="flex items-start gap-3.5">
                              <SafeImage
                                src={pro.photoUrl}
                                alt={pro.displayName}
                                className="h-14 w-14 rounded-xl object-cover shrink-0 border border-[var(--line)]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <h3 className="truncate font-display text-base font-bold text-[var(--ink)]">{pro.displayName}</h3>
                                  <span className="font-mono-data text-sm font-semibold text-[var(--ink)]">₹{pro.visitCharge}</span>
                                </div>
                                <p className="text-xs text-[var(--muted)]">
                                  {getCategoryName(pro.primaryCategory, lang)} · {pro.locality}
                                </p>
                                <p className="mt-1 text-xs font-medium text-[var(--brand)]">
                                  {pro.verificationStatus}
                                  {pro.isDemo ? ' (Sample)' : ''}
                                </p>
                              </div>
                            </div>

                            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--muted)] font-mono-data">
                              <span>{pro.yearsExperience} yrs exp</span>
                              <span>{pro.completedJobs} jobs</span>
                              <span>{pro.confirmedResolutions} resolved</span>
                              <span>{pro.rating}/5 feedback</span>
                              {distanceLabel ? (
                                <span className={dm ? 'text-[var(--brand)] font-semibold' : ''}>{distanceLabel}</span>
                              ) : (
                                <span>~{pro.expectedArrivalMin} min est.</span>
                              )}
                              {!meta.withinRadius && effectiveCustomerCoords && (
                                <span className="text-[var(--amber-ink)]">Outside radius</span>
                              )}
                            </div>

                            <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
                              Skills: {pro.skills.slice(0, 3).join(', ')}
                            </p>
                          </div>

                          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                            <button
                              type="button"
                              onClick={() => toggleSelectPro(pro.uid)}
                              className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                                isSel
                                  ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                                  : 'border border-[var(--brand)] text-[var(--brand)] hover:bg-[var(--surface-subtle)]'
                              }`}
                            >
                              {isSel && <CheckCircle2 className="h-3.5 w-3.5" />}
                              <span>{isSel ? 'Selected' : 'Select'}</span>
                            </button>
                            {effectiveCustomerCoords && (
                              <button
                                type="button"
                                onClick={() => handlePreviewRouteToPro(pro)}
                                className="min-h-[40px] rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                              >
                                Route
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDetailPro(pro)}
                              className="min-h-[40px] rounded-xl border border-[var(--line)] px-3.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                            >
                              View profile
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {dispatchError && (
                    <p className="rounded-xl bg-[var(--amber-soft)] px-4 py-2.5 text-xs font-medium text-[var(--amber-ink)]">
                      {dispatchError}
                    </p>
                  )}

                  {selectedProIds.length > 0 && (() => {
                    const previewProId = selectedProIds[0];
                    const previewPro = professionals.find((p) => p.uid === previewProId);
                    const previewSchedule = isSandboxMode
                      ? providerAvailabilityMap[previewProId] || null
                      : livePickerSchedule?.proId === previewProId
                        ? livePickerSchedule
                        : null;
                    const previewLocks = isSandboxMode
                      ? requests
                          .filter((r) => r.assignedProId === previewProId && r.scheduledSlot?.status === 'CONFIRMED')
                          .map((r) => ({
                            requestId: r.id,
                            startUtc: r.scheduledSlot!.startUtc,
                            endUtc: r.scheduledSlot!.endUtc,
                            status: 'LOCKED' as const,
                          }))
                      : livePickerLocks;
                    return (
                    <div className="space-y-4">
                      {livePickerNote && !isSandboxMode && (
                        <p className="rounded-xl bg-[var(--amber-soft)] px-4 py-2 text-xs text-[var(--amber-ink)]">
                          {livePickerNote}
                        </p>
                      )}
                      {selectedProIds.length > 1 && (
                        <p className="text-xs text-[var(--muted)]">
                          Showing availability preview for {previewPro?.displayName || 'first selected professional'}. Each invited professional confirms slot availability when accepting.
                        </p>
                      )}
                      <SlotPickerCard
                        title="Choose preferred 1-hour appointment slot"
                        subtitle="Professionals can accept this slot or propose an alternate 1-hour window before final confirmation."
                        timezone={previewSchedule?.timezone || DEFAULT_APP_TIMEZONE}
                        selectedDate={preferredDate}
                        selectedStartTime={preferredStartTime}
                        availabilitySchedule={previewSchedule}
                        availabilityStatus={previewPro?.availability || 'AVAILABLE'}
                        existingLocks={previewLocks}
                        onChangeDate={setPreferredDate}
                        onChangeStartTime={setPreferredStartTime}
                        onSelectValidSlot={setPreferredSlot}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--brand)] bg-[var(--surface)] p-4">
                        <p className="text-sm font-medium text-[var(--ink)]">
                          {selectedProIds.length}/{MAX_DISPATCH_PROS} professional(s) selected. First eligible acceptance enters slot &amp; agreement negotiation.
                        </p>
                        <button
                          type="button"
                          disabled={dispatching}
                          onClick={handleDispatchSelected}
                          className="min-h-[46px] rounded-xl bg-[var(--brand)] px-6 text-sm font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-60 cursor-pointer"
                        >
                          {dispatching ? 'Dispatching...' : tr(lang, 'sendRequest')}
                        </button>
                      </div>
                    </div>
                    );
                  })()}
                </section>
              )}
            </div>
          )}

          {/* CATEGORIES TAB (ALL 4 PHASES) */}
          {tab === 'categories' && (
            <div className="space-y-8">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Browse all four service phases</h1>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Select a category and subcategory to discover eligible professionals in your locality.
                </p>
              </div>
              {([1, 2, 3, 4] as const).map((phase) => (
                <section key={phase} className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] pb-2">
                    <h2 className="font-display text-lg font-bold text-[var(--ink)]">{PHASE_META[phase].title}</h2>
                    <span className="text-xs text-[var(--muted)]">{PHASE_META[phase].rollout}</span>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {SERVICE_CATEGORIES.filter((c) => c.phase === phase).map((cat) => (
                      <div key={cat.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-display text-base font-bold text-[var(--ink)]">{getCategoryName(cat.id, lang)}</h3>
                          <span className="text-[11px] text-[var(--muted)]">{cat.pilotActive ? 'Pilot active' : 'Expanding'}</span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--muted)]">{cat.shortDesc}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {cat.subcategories.slice(0, 5).map((sub) => (
                            <button
                              key={sub}
                              type="button"
                              onClick={() => handlePickCategoryDirect(cat.id, sub)}
                              className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                            >
                              {sub}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* BOOKINGS TAB */}
          {tab === 'bookings' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Current requests &amp; active bookings</h1>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Track provisional reservations, negotiate terms privately, verify OTPs, and confirm actual resolution.
                </p>
              </div>
              {myRequests.length === 0 ? (
                <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center">
                  <p className="text-sm text-[var(--muted)]">No active requests yet. Describe a problem to match with eligible professionals.</p>
                  <button
                    type="button"
                    onClick={() => setTab('discover')}
                    className="mt-4 min-h-[42px] rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                  >
                    Describe a problem
                  </button>
                </div>
              ) : (
                <>
                  {myRequests.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {myRequests.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setActiveRequestId(r.id)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-mono-data cursor-pointer ${
                            activeBooking?.id === r.id
                              ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                              : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
                          }`}
                        >
                          {r.repairId}
                        </button>
                      ))}
                    </div>
                  )}
                  {activeBooking && (
                    <BookingWorkspace
                      request={activeBooking}
                      viewerRole="USER"
                      onOpenRepairCard={() => setTab('cards')}
                      onRaiseComplaint={(requestId, repairId) => {
                        setComplaintPreset({ requestId, repairId });
                        setTab('support');
                      }}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {/* REPAIR CARDS TAB */}
          {tab === 'cards' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Repair Cards &amp; history</h1>
                <p className="mt-1 text-sm text-[var(--muted)]">{tr(lang, 'brandTagline')}</p>
              </div>
              {repairCards.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">No Repair Cards yet.</p>
              ) : (
                <div className="space-y-5">
                  {repairCards.map((card) => (
                    <RepairCardView key={card.id} card={card} />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ADDRESSES TAB */}
          {tab === 'addresses' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Saved addresses</h1>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Exact addresses are stored privately and never shown to professionals before mutual agreement confirmation.
                </p>
              </div>
              <div className="space-y-3">
                {(currentUserProfile?.savedAddresses || []).length === 0 && (
                  <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">
                    No saved addresses yet. Use the map picker below or enter details manually.
                  </p>
                )}
                {(currentUserProfile?.savedAddresses || []).map((a) => (
                  <div key={a.id} className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-[var(--ink)]">{a.label} · {a.locality}</p>
                        {a.isDefault && (
                          <span className="rounded-full bg-[var(--brand)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--brand)]">Default</span>
                        )}
                      </div>
                      <p className="text-[var(--muted)]">{a.fullAddress}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {[a.city, a.state, a.postalCode].filter(Boolean).join(', ')}
                        {a.landmark ? ` · Landmark: ${a.landmark}` : ''}
                        {a.eLoc ? ` · eLoc: ${a.eLoc}` : ''}
                      </p>
                      {isValidLatLng(a.latitude, a.longitude) && (
                        <p className="font-mono-data text-[11px] text-[var(--muted)]">
                          {a.latitude!.toFixed(5)}, {a.longitude!.toFixed(5)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {!a.isDefault && (
                        <button
                          type="button"
                          onClick={() => setDefaultSavedAddress(a.id)}
                          className="rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                        >
                          Set default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeSavedAddress(a.id)}
                        className="p-2 text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer"
                        aria-label="Remove address"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const full = (addrPicker.fullAddress || addrPicker.formattedAddress || '').trim();
                  const loc = addrPicker.locality.trim();
                  if (!full || !loc) return;
                  addSavedAddress({
                    label: addrLabelType === 'Other' ? (addrCustomLabel.trim() || 'Other') : addrLabelType,
                    addressLabel: addrLabelType,
                    fullAddress: full,
                    formattedAddress: addrPicker.formattedAddress || full,
                    landmark: addrLandmark.trim() || undefined,
                    locality: loc,
                    city: addrPicker.city,
                    state: addrPicker.state,
                    postalCode: addrPicker.postalCode,
                    eLoc: addrPicker.eLoc,
                    placeId: addrPicker.placeId,
                    latitude: addrPicker.latitude,
                    longitude: addrPicker.longitude,
                    isDefault: addrMakeDefault,
                    locationUpdatedAt: new Date().toISOString(),
                  });
                  setAddrPicker({ locality: '', fullAddress: '' });
                  setAddrLandmark('');
                }}
                className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
              >
                <h2 className="font-display text-base font-bold text-[var(--ink)]">Add new address</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {(['Home', 'Work', 'Other'] as AddressLabelType[]).map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        setAddrLabelType(lbl);
                        if (lbl !== 'Other') setAddrCustomLabel(lbl);
                      }}
                      className={`min-h-[36px] rounded-lg border px-3.5 text-xs font-semibold cursor-pointer ${
                        addrLabelType === lbl
                          ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                          : 'border-[var(--line)] text-[var(--muted)]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                  {addrLabelType === 'Other' && (
                    <input
                      value={addrCustomLabel}
                      onChange={(e) => setAddrCustomLabel(e.target.value)}
                      placeholder="Custom label"
                      className="min-h-[36px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                    />
                  )}
                </div>

                <LocationPicker
                  title="Search, detect GPS, or pin address on map"
                  value={addrPicker}
                  onChange={setAddrPicker}
                  privacyNote="GPS permission is optional — manual input always works."
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <input
                    value={addrLandmark}
                    onChange={(e) => setAddrLandmark(e.target.value)}
                    placeholder="Landmark (optional)"
                    className="min-h-[40px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  />
                  <label className="flex items-center gap-2 text-xs text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={addrMakeDefault}
                      onChange={(e) => setAddrMakeDefault(e.target.checked)}
                    />
                    Set as default address
                  </label>
                </div>

                <button type="submit" className="min-h-[42px] rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer">
                  Save address
                </button>
              </form>
            </div>
          )}

          {/* NOTIFICATIONS TAB */}
          {tab === 'notifications' && (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Notifications</h1>
              {myNotifications.length === 0 ? (
                <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">
                  No alerts yet. Booking updates, agreement changes, and complaint updates appear here.
                </p>
              ) : (
                myNotifications.map((n) => (
                  <div key={n.id} className="flex items-start justify-between gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-sm">
                    <div>
                      <p className={`font-semibold ${n.read ? 'text-[var(--muted)]' : 'text-[var(--ink)]'}`}>{n.title}</p>
                      <p className="mt-1 text-xs text-[var(--muted)]">{n.body}</p>
                    </div>
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => markNotificationRead(n.id)}
                        className="text-xs font-semibold text-[var(--brand)] cursor-pointer shrink-0"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* PROFILE & LANGUAGE SETTINGS */}
          {tab === 'profile' && (
            <div className="space-y-6">
              <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Profile &amp; language settings</h1>
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 space-y-4">
                <p className="text-xs text-[var(--brand)] font-medium">
                  Customer verification status: {currentUserProfile?.verificationStatus}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Full Name</span>
                    <input
                      value={currentUserProfile?.displayName || ''}
                      onChange={(e) => updateUserProfile({ displayName: e.target.value })}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium text-[var(--ink)]">Preferred Locality</span>
                    <input
                      value={currentUserProfile?.preferredLocality || ''}
                      onChange={(e) => updateUserProfile({ preferredLocality: e.target.value })}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                  </label>
                  <label className="block text-sm sm:col-span-2">
                    <span className="flex items-center gap-1.5 font-medium text-[var(--ink)]">
                      <Globe className="h-4 w-4 text-[var(--brand)]" /> Preferred Language (14-language architecture)
                    </span>
                    <select
                      value={lang}
                      onChange={(e) => setLang(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.nativeLabel} ({l.englishLabel}) — {l.coverage === 'COMPLETE' ? 'Full' : 'Core UI + EN fallback'}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {isSandboxMode && (
                  <div className="border-t border-[var(--line)] pt-4">
                    <button
                      type="button"
                      onClick={resetSandboxData}
                      className="min-h-[40px] rounded-xl border border-[var(--line)] px-4 text-xs font-medium text-[var(--danger)] cursor-pointer"
                    >
                      Reset sandbox demo data
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PRIVACY & DATA RIGHTS */}
          {tab === 'privacy' && <PrivacyRightsPanel role="USER" />}

          {/* SUPPORT & COMPLAINTS */}
          {tab === 'support' && (
            <HelpSupportPanel
              role="USER"
              bookings={myRequests}
              defaultBookingId={complaintPreset?.requestId || activeBooking?.id || ''}
              defaultRepairId={complaintPreset?.repairId || activeBooking?.repairId || ''}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav (Compact, <=15% combined sticky height) */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md lg:hidden">
        {[
          { id: 'discover' as UserTab, label: 'Discover', icon: Home },
          { id: 'categories' as UserTab, label: 'Services', icon: Search },
          { id: 'bookings' as UserTab, label: 'Bookings', icon: ClipboardList },
          { id: 'cards' as UserTab, label: 'Cards', icon: FileText },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-[var(--brand)]' : 'text-[var(--muted)]'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Professional Detailed Profile Modal (Excludes sensitive verification docs!) */}
      {detailPro && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <SafeImage src={detailPro.photoUrl} alt={detailPro.displayName} className="h-16 w-16 rounded-xl object-cover border border-[var(--line)]" />
                <div>
                  <h2 className="font-display text-xl font-bold text-[var(--ink)]">{detailPro.displayName}</h2>
                  <p className="text-xs text-[var(--muted)]">{getCategoryName(detailPro.primaryCategory, lang)} · {detailPro.locality}</p>
                </div>
              </div>
              <button type="button" onClick={() => setDetailPro(null)} className="p-2 text-[var(--muted)] cursor-pointer" aria-label="Close profile">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--surface-subtle)] p-3 text-xs text-[var(--ink)]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>{detailPro.verificationSnapshotLabel} — Sensitive identity documents are never shown publicly.</span>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-[var(--muted)]">{detailPro.description}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--line)] pt-4 text-xs">
              <div>
                <dt className="text-[var(--muted)]">Visit charge</dt>
                <dd className="font-mono-data text-sm font-semibold text-[var(--ink)]">₹{detailPro.visitCharge}</dd>
              </div>
              <div>
                <dt className="text-[var(--muted)]">Confirmed resolutions</dt>
                <dd className="font-mono-data text-sm font-semibold text-[var(--ink)]">{detailPro.confirmedResolutions} / {detailPro.completedJobs}</dd>
              </div>
              <div>
                <dt className="text-[var(--muted)]">Response rate</dt>
                <dd className="font-mono-data text-sm font-semibold text-[var(--ink)]">{detailPro.responseRate}%</dd>
              </div>
              <div>
                <dt className="text-[var(--muted)]">Working hours</dt>
                <dd className="text-sm text-[var(--ink)]">{detailPro.workingHours}</dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-[var(--line)] pt-4">
              <p className="text-xs font-semibold text-[var(--ink)]">Verified service subcategories</p>
              <p className="mt-1 text-xs text-[var(--muted)]">{detailPro.subcategories.join(' · ')}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!selectedProIds.includes(detailPro.uid)) setSelectedProIds((prev) => [...prev, detailPro.uid]);
                setDetailPro(null);
              }}
              className="mt-6 min-h-[44px] w-full rounded-xl bg-[var(--brand)] text-sm font-semibold text-[var(--brand-ink)] cursor-pointer"
            >
              Select {detailPro.displayName}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
