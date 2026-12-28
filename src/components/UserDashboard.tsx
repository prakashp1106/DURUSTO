import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  ClipboardList,
  Compass,
  FileText,
  Globe,
  Heart,
  HelpCircle,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  User as UserIcon,
  Volume2,
  VolumeX,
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
import { FindProfessionalsPanel } from './FindProfessionalsPanel';
import { ServiceHistoryPanel } from './ServiceHistoryPanel';
import { DEFAULT_APP_TIMEZONE, getDefaultAppointmentDate, validateOneHourSlot } from '../lib/scheduling';
import { fetchProviderAvailabilityApi, MAX_DISPATCH_PROS } from '../lib/firestoreService';
import { computeFairLocationMatchScore, formatDistanceKm, formatDurationMinutes, isValidLatLng } from '../lib/geo';
import { mapplsApi, type MapplsDistanceEntry } from '../lib/mapplsClient';
import { authorizedFetch } from '../lib/apiClient';
import { computeCustomerOverviewMetrics, formatStatusLabel } from '../lib/accountMetrics';
import { mergeTranscriptWithExistingText, useVoiceAssistance } from '../lib/voiceAssist';
import { AiConsentDialog } from './AiConsentDialog';
import { GlobalMenuTrigger } from './GlobalMenuTrigger';
import { DurustoLogo } from './DurustoLogo';
import { Button, Card, Dialog, EmptyState, ErrorState, FormField, Input, SkeletonCard, StatusBadge, Textarea } from './ui';
import { useRouteTab } from '../lib/routing';
import type { AddressLabelType, GeoCoordinates, ProviderAvailabilitySchedule, TimeSlotWindow } from '../types';

type UserTab =
  | 'overview'
  | 'find-pros'
  | 'discover'
  | 'categories'
  | 'bookings'
  | 'history'
  | 'saved'
  | 'messages'
  | 'cards'
  | 'addresses'
  | 'notifications'
  | 'profile'
  | 'privacy'
  | 'support';
const USER_TABS: readonly UserTab[] = [
  'overview',
  'find-pros',
  'discover',
  'categories',
  'bookings',
  'history',
  'saved',
  'messages',
  'cards',
  'addresses',
  'notifications',
  'profile',
  'privacy',
  'support',
];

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
    toggleSavedProfessional,
    addSavedAddress,
    removeSavedAddress,
    setDefaultSavedAddress,
    createAndDispatchRequest,
    markNotificationRead,
    resetSandboxData,
    aiConsentStatus,
    retryConsentSync,
  } = useDurusto();

  const [tab, setTab] = useRouteTab<UserTab>('USER', USER_TABS, 'overview');
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  // Discovery flow state
  const [problemText, setProblemText] = useState('');
  const voice = useVoiceAssistance({
    lang,
    onFinalTranscript: (transcript) => {
      setProblemText((prev) => mergeTranscriptWithExistingText(prev, transcript));
    },
  });
  const [mediaPreview, setMediaPreview] = useState<{ name: string; url: string; type: 'image' | 'video'; base64?: string; mime?: string } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<AiClassificationResult | null>(null);
  const [aiConsentDialogOpen, setAiConsentDialogOpen] = useState(false);
  const [aiConsentJustEnabled, setAiConsentJustEnabled] = useState(false);
  const [followUpInput, setFollowUpInput] = useState('');
  const [confirmedCategory, setConfirmedCategory] = useState<string | null>(null);
  const [confirmedSubcategory, setConfirmedSubcategory] = useState<string>('');

  // Clear the "consent enabled — retry" prompt immediately if permission is revoked or unavailable.
  useEffect(() => {
    if (aiConsentStatus !== 'GRANTED') {
      setAiConsentJustEnabled(false);
    }
  }, [aiConsentStatus]);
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
  const [livePickerLoading, setLivePickerLoading] = useState(false);

  useEffect(() => {
    if (isSandboxMode || selectedProIds.length === 0) {
      setLivePickerSchedule(null);
      setLivePickerLocks([]);
      setLivePickerNote('');
      setLivePickerLoading(false);
      return;
    }
    const targetProId = selectedProIds[0];
    let cancelled = false;
    setLivePickerNote('');
    setLivePickerLoading(true);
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
      })
      .finally(() => {
        if (!cancelled) setLivePickerLoading(false);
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

  const handleDirectRequestPro = (pro: ProfessionalProfile) => {
    setConfirmedCategory(pro.primaryCategory);
    setConfirmedSubcategory(pro.subcategories[0] || 'General service');
    setSelectedProIds([pro.uid]);
    setProblemText((prev) =>
      prev.trim()
        ? prev
        : `${getCategoryName(pro.primaryCategory, lang)} request for ${pro.displayName}`
    );
    setTab('discover');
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

    // In Demo Experience, immediately use the deterministic local classifier
    // without triggering a signed-in-only API call or alarming error banner.
    if (isSandboxMode) {
      setAiConsentJustEnabled(false);
      setAiError('');
      setConfirmedCategory(null);
      setSelectedProIds([]);
      const demoSuggestion = fallbackClassifyProblem(extraAnswer ? `${text}. ${extraAnswer}` : text);
      setAiResult(demoSuggestion);
      return;
    }

    // Check authoritative global consent state (backend verifies independently)
    if (aiConsentStatus === 'LOADING') {
      setAiError('Checking your saved privacy preferences. Please try again in a moment.');
      return;
    }
    if (aiConsentStatus === 'ERROR') {
      setAiError('Could not verify your automated assistance permission right now. Retry preference sync or choose a category manually.');
      return;
    }
    if (aiConsentStatus !== 'GRANTED') {
      // Preserve user's entered text & media preview and offer clear inline opt-in (NO auto-submit!)
      setAiResult(null);
      setConfirmedCategory(null);
      setSelectedProIds([]);
      setAiError('');
      setAiConsentDialogOpen(true);
      return;
    }

    setAiConsentJustEnabled(false);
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
          setAiConsentJustEnabled(false);
          setAiError(
            serverMsg ||
              'Optional automated problem assistance requires active permission under the current privacy notice. You can enable it below or browse categories manually.'
          );
          setAiConsentDialogOpen(true);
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
            ? 'Showing a quick category suggestion below. Sign in anytime for enhanced assistance.'
            : res.status === 429 && code === 'AI_DAILY_QUOTA_REACHED'
              ? 'Daily assistance limit reached. Showing a category suggestion below, or browse categories directly.'
              : res.status === 503 && code === 'GEMINI_NOT_CONFIGURED'
                ? 'Showing a category suggestion below — you can also browse all service categories directly.'
                : res.status === 504 && code === 'GEMINI_TIMEOUT'
                  ? 'Assistance took longer than expected. Showing a quick category suggestion below.'
                  : 'Showing a quick category suggestion below — you can also choose a category manually.'
        );
      }
    } catch {
      const fb = fallbackClassifyProblem(extraAnswer ? `${text}. ${extraAnswer}` : text);
      setAiResult(fb);
      setAiError('Showing a quick category suggestion below — you can also choose a category manually.');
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
        setDispatchError('Could not confirm your request right now. Your request was NOT sent — please check your connection and try again.');
        return;
      }
      setActiveRequestId(created.id);
      setTab('bookings');
    } finally {
      setDispatching(false);
    }
  };

  const activeBooking = myRequests.find((r) => r.id === activeRequestId) ?? myRequests[0] ?? null;
  const savedProIds = currentUserProfile?.savedProfessionalIds || [];
  const savedPros = useMemo(
    () => professionals.filter((p) => savedProIds.includes(p.uid)),
    [professionals, savedProIds]
  );
  const overviewMetrics = useMemo(
    () => computeCustomerOverviewMetrics(myRequests, repairCards, complaints, savedProIds),
    [complaints, myRequests, repairCards, savedProIds]
  );
  const messageThreads = useMemo(
    () => myRequests.filter((r) => r.messages && r.messages.length > 0),
    [myRequests]
  );

  const navItems: Array<{ id: UserTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'find-pros', label: 'Find Professionals', icon: Search },
    { id: 'discover', label: 'Guided Request', icon: Compass },
    { id: 'categories', label: 'Browse Services', icon: Home },
    { id: 'bookings', label: `My Bookings (${myRequests.length})`, icon: ClipboardList },
    { id: 'history', label: 'Service History', icon: History },
    { id: 'saved', label: `Saved Pros (${savedPros.length})`, icon: Heart },
    { id: 'messages', label: `Messages (${messageThreads.length})`, icon: MessageSquare },
    { id: 'cards', label: 'Service Cards', icon: FileText },
    { id: 'addresses', label: 'My Addresses', icon: MapPin },
    { id: 'notifications', label: unreadCount ? `Alerts (${unreadCount})` : 'Alerts', icon: Bell },
    { id: 'profile', label: 'Profile & Settings', icon: UserIcon },
    { id: 'privacy', label: 'Privacy & Rights', icon: ShieldCheck },
    { id: 'support', label: 'Complaints & Support', icon: HelpCircle },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-[var(--line)] bg-[var(--surface)] lg:flex">
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-4">
            <button
              type="button"
              onClick={() => setTab('overview')}
              className="min-w-0 text-left cursor-pointer rounded-lg focus-visible:outline-none"
              aria-label="Go to customer overview"
            >
              <DurustoLogo
                variant="horizontal"
                size="md"
                showSublabel={`Customer Account${isSandboxMode ? ' · Demo' : ''}`}
              />
            </button>
            <GlobalMenuTrigger />
          </div>
          <nav aria-label="Customer portal navigation" className="space-y-1 p-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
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
              className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] text-xs text-[var(--ink)] cursor-pointer"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{isDark ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--line)] text-xs text-[var(--danger)] cursor-pointer"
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
          <button
            type="button"
            onClick={() => setTab('overview')}
            className="inline-flex min-h-[40px] items-center rounded-lg cursor-pointer"
            aria-label="Go to customer overview"
          >
            <DurustoLogo variant="mobile" />
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleDark} className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--line)] cursor-pointer" aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
              {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>
            <button type="button" onClick={signOut} className="flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--line)] px-3 text-xs font-medium cursor-pointer">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Exit
            </button>
            <GlobalMenuTrigger />
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
          {dbError && (
            <ErrorState compact message={dbError} onDismiss={clearDbError} className="mb-4" />
          )}
          {!isSandboxMode && dbLoading && (
            <p className="mb-4 text-xs text-[var(--muted)]" role="status">Refreshing your account records...</p>
          )}

          {/* OVERVIEW TAB */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[var(--brand)]">
                    Welcome back, {currentUserProfile?.displayName}
                    {currentUserProfile?.preferredLocality ? ` · ${currentUserProfile.preferredLocality}` : ''}
                  </p>
                  <h1 className="font-display mt-1 text-2xl font-extrabold text-[var(--ink)] sm:text-3xl">
                    Your Service Account
                  </h1>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    Track bookings, search professionals directly, and keep every completed repair documented.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" size="md" onClick={() => setTab('find-pros')}>
                    <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Find Professionals</span>
                  </Button>
                  <Button variant="secondary" size="md" onClick={() => setTab('discover')}>
                    Describe a Problem
                  </Button>
                </div>
              </div>

              {isSandboxMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--amber)]/40 bg-[var(--amber-soft)] px-4 py-2.5 text-xs text-[var(--amber-ink)]">
                  <span>
                    You are exploring the <strong>Demo Experience</strong> with sample professionals and records stored only in this browser.
                  </span>
                  <button
                    type="button"
                    onClick={resetSandboxData}
                    className="font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Reset sample data
                  </button>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: 'Total Bookings', value: overviewMetrics.totalBookings, target: 'bookings' as UserTab },
                  { label: 'Active Bookings', value: overviewMetrics.activeBookings, target: 'bookings' as UserTab },
                  { label: 'Completed Services', value: overviewMetrics.completedServices, target: 'history' as UserTab },
                  { label: 'Pending Actions', value: overviewMetrics.pendingActions, target: 'bookings' as UserTab },
                ].map((stat) => (
                  <button
                    key={stat.label}
                    type="button"
                    onClick={() => setTab(stat.target)}
                    className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--brand)] cursor-pointer"
                  >
                    <p className="text-xs font-medium text-[var(--muted)]">{stat.label}</p>
                    <p className="font-display mt-1 text-2xl font-extrabold text-[var(--ink)] tabular-nums">
                      {stat.value}
                    </p>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <Card padding="md" className="lg:col-span-2 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-[var(--ink)]">Recent Activity</h2>
                    <button
                      type="button"
                      onClick={() => setTab('history')}
                      className="text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      View full history
                    </button>
                  </div>
                  {overviewMetrics.recentActivity.length === 0 ? (
                    <p className="text-sm text-[var(--muted)]">
                      No service activity yet. Start by finding a professional or browsing categories.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {overviewMetrics.recentActivity.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-[var(--ink)]">{item.title}</p>
                            <p className="truncate text-xs text-[var(--muted)]">{item.subtitle}</p>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (item.requestId) setActiveRequestId(item.requestId);
                              setTab(item.kind === 'complaint' ? 'support' : item.kind === 'card' ? 'history' : 'bookings');
                            }}
                          >
                            Open
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card padding="md" className="space-y-3">
                  <h2 className="font-display text-base font-bold text-[var(--ink)]">Quick Shortcuts</h2>
                  <div className="space-y-2">
                    {[
                      { label: `Saved Professionals (${savedPros.length})`, tab: 'saved' as UserTab },
                      { label: `Messages (${messageThreads.length})`, tab: 'messages' as UserTab },
                      { label: `Service History (${repairCards.length})`, tab: 'history' as UserTab },
                      { label: `My Addresses (${currentUserProfile?.savedAddresses?.length || 0})`, tab: 'addresses' as UserTab },
                      { label: `Complaints & Disputes (${overviewMetrics.openComplaintsCount})`, tab: 'support' as UserTab },
                    ].map((link) => (
                      <button
                        key={link.label}
                        type="button"
                        onClick={() => setTab(link.tab)}
                        className="flex min-h-[40px] w-full items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-left text-xs font-semibold text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
                      >
                        <span>{link.label}</span>
                        <span className="text-[var(--brand)]">Open</span>
                      </button>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* FIND PROFESSIONALS TAB (Direct Search — No AI Required) */}
          {tab === 'find-pros' && (
            <FindProfessionalsPanel
              professionals={professionals}
              mode="customer"
              isDemoData={isSandboxMode}
              savedIds={savedProIds}
              onToggleSave={toggleSavedProfessional}
              onSelectForRequest={handleDirectRequestPro}
            />
          )}

          {/* SERVICE HISTORY TAB */}
          {tab === 'history' && (
            <ServiceHistoryPanel
              mode="customer"
              ownerUid={isSandboxMode ? undefined : currentUserProfile?.uid}
              repairCards={repairCards}
              requests={myRequests}
              onViewCard={() => setTab('cards')}
              onOpenRequest={(reqId) => {
                setActiveRequestId(reqId);
                setTab('bookings');
              }}
            />
          )}

          {/* SAVED PROFESSIONALS TAB */}
          {tab === 'saved' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Saved Professionals</h1>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Keep your trusted professionals handy for quick repeat bookings. Stored privately in your account.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setTab('find-pros')}>
                  Browse More
                </Button>
              </div>
              {savedPros.length === 0 ? (
                <EmptyState
                  title="No saved professionals yet"
                  description="Tap the heart icon on any professional profile to save them here."
                  actionLabel="Find Professionals"
                  onAction={() => setTab('find-pros')}
                />
              ) : (
                <FindProfessionalsPanel
                  professionals={savedPros}
                  mode="customer"
                  isDemoData={isSandboxMode}
                  savedIds={savedProIds}
                  onToggleSave={toggleSavedProfessional}
                  onSelectForRequest={handleDirectRequestPro}
                />
              )}
            </div>
          )}

          {/* MESSAGES TAB */}
          {tab === 'messages' && (
            <div className="space-y-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--ink)]">Messages</h1>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Booking-scoped conversations with your assigned professionals.
                </p>
              </div>
              {messageThreads.length === 0 ? (
                <EmptyState
                  title="No messages yet"
                  description="Once you request a service, messages with your professional appear inside your booking."
                  actionLabel="Open My Bookings"
                  onAction={() => setTab('bookings')}
                />
              ) : (
                <div className="space-y-3">
                  {messageThreads.map((req) => {
                    const lastMsg = req.messages[req.messages.length - 1];
                    return (
                      <Card key={req.id} padding="md" className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[var(--brand)]">{req.repairId}</span>
                            <StatusBadge tone="info" label={formatStatusLabel(req.status)} />
                          </div>
                          <p className="text-sm font-semibold text-[var(--ink)]">
                            {req.assignedProName || 'Assigned Professional'} · {req.subcategory}
                          </p>
                          <p className="truncate text-xs text-[var(--muted)]">
                            {lastMsg.senderName}: {lastMsg.body}
                          </p>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setActiveRequestId(req.id);
                            setTab('bookings');
                          }}
                        >
                          Open Chat
                        </Button>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* DISCOVER TAB */}
          {tab === 'discover' && (() => {
            const aiConsentGranted = aiConsentStatus === 'GRANTED';
            return (
            <div className="space-y-8">
              <div>
                <p className="text-xs font-medium text-[var(--brand)]">
                  Welcome, {currentUserProfile?.displayName} · {currentUserProfile?.preferredLocality}
                </p>
                <h1 className="font-display mt-1 text-2xl font-extrabold text-[var(--ink)] sm:text-3xl text-balance">
                  {tr(lang, 'describeHeading')}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                  Explain the issue in your own words. We suggest a service category and ask for your confirmation before finding professionals.
                </p>
              </div>

              <Card variant="default" padding="md">
                <FormField
                  label="Describe your issue"
                  hint="Include room, symptom, or urgency. You can also browse categories directly."
                >
                  {(fp) => (
                    <Textarea
                      {...fp}
                      rows={3}
                      value={problemText}
                      onChange={(e) => setProblemText(e.target.value)}
                      placeholder={tr(lang, 'describePlaceholder')}
                      className="resize-none p-4 leading-relaxed"
                    />
                  )}
                </FormField>

                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  <Button
                    variant={voice.isListening ? 'primary' : 'secondary'}
                    size="md"
                    onClick={voice.isListening ? voice.stopListening : voice.startListening}
                    aria-pressed={voice.isListening}
                  >
                    {voice.isListening ? (
                      <MicOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <Mic className="h-4 w-4 text-[var(--brand)] shrink-0" aria-hidden="true" />
                    )}
                    <span>{voice.isListening ? 'Stop Listening' : tr(lang, 'voiceButton')}</span>
                  </Button>

                  <Button
                    variant="outline"
                    size="md"
                    onClick={() =>
                      voice.isSpeaking
                        ? voice.stopSpeaking()
                        : voice.speakText(
                            problemText.trim() ||
                              'Describe your repair or maintenance issue clearly, then review the text before continuing.'
                          )
                    }
                  >
                    {voice.isSpeaking ? (
                      <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                    )}
                    <span>{voice.isSpeaking ? 'Stop Audio' : 'Read Aloud'}</span>
                  </Button>

                  <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2 text-sm font-semibold text-[var(--ink)] hover:border-[var(--brand)] transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--brand)]">
                    <Camera className="h-4 w-4 text-[var(--brand)] shrink-0" aria-hidden="true" />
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

                  <Button
                    variant="primary"
                    size="md"
                    loading={analyzing}
                    onClick={() => handleAnalyzeProblem()}
                    className="sm:ml-auto"
                  >
                    <span>{analyzing ? 'Analyzing...' : tr(lang, 'analyzeButton')}</span>
                  </Button>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3 text-xs">
                  <StatusBadge
                    tone={
                      aiConsentGranted
                        ? 'success'
                        : aiConsentStatus === 'ERROR'
                          ? 'warning'
                          : 'neutral'
                    }
                    label={
                      aiConsentGranted
                        ? 'Optional AI assistance enabled'
                        : aiConsentStatus === 'LOADING'
                          ? 'Checking AI preference...'
                          : aiConsentStatus === 'ERROR'
                            ? 'Could not verify AI preference'
                            : 'Optional AI off — manual selection ready'
                    }
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    {aiConsentStatus === 'ERROR' && (
                      <button
                        type="button"
                        onClick={retryConsentSync}
                        className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                      >
                        Retry sync
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => (aiConsentGranted ? setTab('privacy') : setAiConsentDialogOpen(true))}
                      className="inline-flex min-h-[40px] items-center font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      {aiConsentGranted ? 'Manage in Privacy & Rights' : 'Enable optional AI'}
                    </button>
                  </div>
                </div>

                {aiConsentJustEnabled && aiConsentGranted && (
                  <div
                    role="status"
                    className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100"
                  >
                    <p className="leading-relaxed">
                      Automated problem assistance is now enabled. Nothing was sent automatically — click below when you are ready to analyze your draft.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setTab('categories')}
                      >
                        Browse categories
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={analyzing}
                        onClick={() => handleAnalyzeProblem()}
                      >
                        Try AI classification again
                      </Button>
                    </div>
                  </div>
                )}

                {(voice.isListening || voice.interimText || voice.feedback) && (
                  <div
                    role="status"
                    className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      voice.status === 'error'
                        ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger-ink)]'
                        : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink)]'
                    }`}
                  >
                    <p className="leading-snug">
                      {voice.isListening
                        ? voice.interimText
                          ? `Listening: "${voice.interimText}"`
                          : 'Listening — speak your issue clearly. Tap Stop Listening when finished.'
                        : voice.feedback}
                    </p>
                    {voice.feedback && !voice.isListening && (
                      <button
                        type="button"
                        onClick={voice.clearFeedback}
                        className="font-semibold text-[var(--brand)] hover:underline cursor-pointer shrink-0"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                )}
                {aiError && (
                  <ErrorState
                    compact
                    message={aiError}
                    onDismiss={() => setAiError('')}
                    className="mt-3"
                  />
                )}

                <AiConsentDialog
                  open={aiConsentDialogOpen}
                  onClose={() => setAiConsentDialogOpen(false)}
                  onEnabled={() => {
                    setAiConsentDialogOpen(false);
                    setAiConsentJustEnabled(true);
                  }}
                />

                {mediaPreview && (
                  <div className="mt-4 flex items-start gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3">
                    {mediaPreview.type === 'video' ? (
                      <video controls src={mediaPreview.url} className="max-h-40 rounded-lg" />
                    ) : (
                      <img src={mediaPreview.url} alt="Uploaded problem preview" className="h-24 w-24 shrink-0 rounded-lg object-cover" />
                    )}
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate font-medium text-[var(--ink)]">{mediaPreview.name}</p>
                      <p className="mt-0.5 text-[var(--muted)]">Local preview attached to your discovery draft.</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setMediaPreview(null)}
                      aria-label="Remove attachment"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </Card>

              {/* AI Recommendation (Requires Explicit User Confirmation!) */}
              {aiResult && !confirmedCategory && (
                <section className="space-y-4 rounded-2xl border border-[var(--brand)]/40 bg-[var(--surface)] p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <StatusBadge
                          tone={aiResult.source === 'GEMINI_BACKEND' ? 'brand' : 'info'}
                          label={aiResult.source === 'GEMINI_BACKEND' ? 'Automated suggestion' : isSandboxMode ? 'Demo suggestion' : 'Category suggestion'}
                        />
                        <span className="font-mono-data text-xs text-[var(--muted)] tabular-nums">
                          Confidence: {aiResult.confidence}
                        </span>
                      </div>
                      <h2 className="font-display mt-2 text-xl font-bold text-[var(--ink)]">
                        {aiResult.categoryId ? `Recommended: ${aiResult.categoryName}` : 'Could not determine category yet'}
                      </h2>
                      <p className="text-sm text-[var(--muted)]">{aiResult.subcategory}</p>
                    </div>
                  </div>

                  <p className="text-sm leading-relaxed text-[var(--ink)]">{aiResult.reason}</p>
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
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                        <FormField label="Add details to refine" className="flex-1">
                          {(fp) => (
                            <Input
                              {...fp}
                              type="text"
                              value={followUpInput}
                              onChange={(e) => setFollowUpInput(e.target.value)}
                              placeholder="Add details to refine the recommendation..."
                              className="text-xs"
                            />
                          )}
                        </FormField>
                        <Button
                          variant="secondary"
                          size="md"
                          disabled={analyzing || !followUpInput.trim()}
                          onClick={() => {
                            if (followUpInput.trim()) {
                              handleAnalyzeProblem(followUpInput.trim());
                              setFollowUpInput('');
                            }
                          }}
                        >
                          Refine
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-4">
                    {aiResult.categoryId ? (
                      <Button variant="primary" size="md" onClick={handleConfirmAiAndFind}>
                        {tr(lang, 'findProsButton')}
                      </Button>
                    ) : (
                      <Button variant="primary" size="md" onClick={() => setTab('categories')}>
                        Browse categories manually
                      </Button>
                    )}
                    <Button variant="secondary" size="md" onClick={() => setAiResult(null)}>
                      {tr(lang, 'editProblem')}
                    </Button>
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
                      <h2 className="font-display mt-1 text-xl font-bold text-[var(--ink)] tabular-nums">
                        Eligible nearby professionals ({matchingPros.length})
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        Paid placement never overrides eligibility. Select one or multiple professionals to send your request.
                      </p>
                    </div>
                    <div
                      className="flex items-center gap-1 rounded-xl bg-[var(--surface-subtle)] p-1"
                      role="group"
                      aria-label="Sort professionals"
                    >
                      {(['fair', 'near', 'rating'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={sortMode === m}
                          onClick={() => setSortMode(m)}
                          className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            sortMode === m
                              ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                              : 'text-[var(--muted)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {m === 'fair' ? 'Fair match' : m === 'near' ? 'Nearest' : 'Top rated'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Optional Customer Location Bar (never forces GPS) */}
                  <Card variant="default" padding="sm" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2 text-[var(--ink)]">
                        <MapPin className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                        <span className="break-words">
                          Matching near: <strong>{effectiveCustomerLocality || 'All local areas'}</strong>
                          {effectiveCustomerCoords
                            ? ` (${effectiveCustomerCoords.latitude.toFixed(3)}, ${effectiveCustomerCoords.longitude.toFixed(3)})`
                            : ''}
                        </span>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowDiscoveryPicker((prev) => !prev)}
                      >
                        {showDiscoveryPicker ? 'Hide location picker' : 'Change location / GPS'}
                      </Button>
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
                  </Card>

                  <LocalityMap
                    professionals={matchingPros}
                    selectedIds={selectedProIds}
                    onSelectPro={toggleSelectPro}
                    customerLocation={effectiveCustomerCoords}
                    routeCoordinates={discoveryRoute}
                  />

                  {matchingProsMeta.length === 0 ? (
                    <EmptyState
                      title="No eligible professionals found yet"
                      description="Active availability depends on verified professionals in your locality. Try another service category or adjust your location."
                      actionLabel="Browse all categories"
                      onAction={() => setTab('categories')}
                    />
                  ) : (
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
                                    <span className="font-mono-data text-sm font-semibold text-[var(--ink)] tabular-nums shrink-0">₹{pro.visitCharge}</span>
                                  </div>
                                  <p className="text-xs text-[var(--muted)]">
                                    {getCategoryName(pro.primaryCategory, lang)} · {pro.locality}
                                  </p>
                                  <div className="mt-1.5">
                                    <StatusBadge
                                      tone={pro.isDemo ? 'warning' : 'brand'}
                                      label={`${pro.verificationStatus}${pro.isDemo ? ' (Sample)' : ''}`}
                                      showIcon={!pro.isDemo}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--muted)] font-mono-data tabular-nums">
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
                              <Button
                                variant={isSel ? 'primary' : 'outline'}
                                size="sm"
                                aria-pressed={isSel}
                                onClick={() => toggleSelectPro(pro.uid)}
                                className="flex-1"
                              >
                                {isSel && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                                <span>{isSel ? 'Selected' : 'Select'}</span>
                              </Button>
                              {effectiveCustomerCoords && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => handlePreviewRouteToPro(pro)}
                                >
                                  Route
                                </Button>
                              )}
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setDetailPro(pro)}
                              >
                                View profile
                              </Button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {dispatchError && (
                    <ErrorState
                      compact
                      message={dispatchError}
                      onDismiss={() => setDispatchError('')}
                    />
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
                        <p role="status" className="rounded-xl bg-[var(--amber-soft)] px-4 py-2.5 text-xs text-[var(--amber-ink)]">
                          {livePickerNote}
                        </p>
                      )}
                      {selectedProIds.length > 1 && (
                        <p className="text-xs text-[var(--muted)]">
                          Showing availability preview for {previewPro?.displayName || 'first selected professional'}. Each invited professional confirms slot availability when accepting.
                        </p>
                      )}
                      {!isSandboxMode && livePickerLoading && !previewSchedule ? (
                        <SkeletonCard lines={4} />
                      ) : (
                        <>
                          {!isSandboxMode && livePickerLoading && (
                            <p role="status" className="text-xs text-[var(--muted)]">
                              Refreshing live availability for {preferredDate}...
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
                        </>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--brand)] bg-[var(--surface)] p-4">
                        <p className="text-sm font-medium text-[var(--ink)] tabular-nums">
                          {selectedProIds.length}/{MAX_DISPATCH_PROS} professional(s) selected. First eligible acceptance enters slot &amp; agreement negotiation.
                        </p>
                        <Button
                          variant="primary"
                          size="lg"
                          loading={dispatching}
                          onClick={handleDispatchSelected}
                        >
                          {dispatching ? 'Dispatching...' : tr(lang, 'sendRequest')}
                        </Button>
                      </div>
                    </div>
                    );
                  })()}
                </section>
              )}
            </div>
            );
          })()}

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
                      <Card key={cat.id} variant="default" padding="md">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="font-display text-base font-bold text-[var(--ink)]">{getCategoryName(cat.id, lang)}</h3>
                          <StatusBadge
                            tone={cat.pilotActive ? 'brand' : 'neutral'}
                            label={cat.pilotActive ? 'Pilot active' : 'Expanding'}
                            showIcon={false}
                          />
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">{cat.shortDesc}</p>
                        <div className="mt-4 flex flex-wrap gap-2">
                          {cat.subcategories.slice(0, 5).map((sub) => (
                            <button
                              key={sub}
                              type="button"
                              onClick={() => handlePickCategoryDirect(cat.id, sub)}
                              className="min-h-[40px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] transition-colors cursor-pointer"
                            >
                              {sub}
                            </button>
                          ))}
                        </div>
                      </Card>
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
                      Reset sample demo data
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
      <nav aria-label="Mobile customer navigation" className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md durusto-mobile-nav-safe lg:hidden">
        {[
          { id: 'overview' as UserTab, label: 'Overview', icon: LayoutDashboard },
          { id: 'find-pros' as UserTab, label: 'Find Pros', icon: Search },
          { id: 'bookings' as UserTab, label: 'Bookings', icon: ClipboardList },
          { id: 'history' as UserTab, label: 'History', icon: History },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setTab(item.id)}
              className={`flex min-h-[54px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-[var(--brand)]' : 'text-[var(--muted)]'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <Dialog
        open={Boolean(detailPro)}
        onClose={() => setDetailPro(null)}
        title={detailPro?.displayName || 'Professional profile'}
        description={
          detailPro
            ? `${getCategoryName(detailPro.primaryCategory, lang)} · ${detailPro.locality}`
            : undefined
        }
        closeLabel="Close profile"
        variant="fullscreen-mobile"
      >
        {detailPro && (
          <div>
            <div className="flex items-start gap-3.5">
              <SafeImage src={detailPro.photoUrl} alt={detailPro.displayName} className="h-16 w-16 shrink-0 rounded-xl object-cover border border-[var(--line)]" />
              <div className="flex min-w-0 flex-1 items-start gap-2 rounded-xl bg-[var(--surface-subtle)] p-3 text-xs text-[var(--ink)]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="break-words">{detailPro.verificationSnapshotLabel} — Sensitive identity documents are never shown publicly.</span>
              </div>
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
            <Button
              variant="primary"
              size="lg"
              fullWidth
              className="mt-6"
              onClick={() => {
                if (!selectedProIds.includes(detailPro.uid)) setSelectedProIds((prev) => [...prev, detailPro.uid]);
                setDetailPro(null);
              }}
            >
              Select {detailPro.displayName}
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
};
