import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  MessageSquare,
  Navigation,
  Send,
  ShieldCheck,
  Unlock,
  Upload,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { canRevealExactAddress, getProgressPercent, getStatusLabel } from '../lib/bookingStateMachine';
import {
  DEFAULT_APP_TIMEZONE,
  formatSlotSummary,
  getDefaultAppointmentDate,
  HOURLY_SLOTS,
  isSchedulingEligibleStatus,
} from '../lib/scheduling';
import { getCategoryName } from '../data/categories';
import { tr } from '../data/i18n';
import { formatDistanceKm, formatDurationMinutes, haversineAerialKm, isValidLatLng } from '../lib/geo';
import { mapplsApi, type MapplsPlaceSuggestion, type MapplsRouteResult } from '../lib/mapplsClient';
import { addressPrivacyApi, type DisclosedAddressData } from '../lib/addressPrivacyClient';
import { authorizedFetch } from '../lib/apiClient';
import { fetchProviderAvailabilityApi } from '../lib/firestoreService';
import { LocationPicker, type LocationPickerValue } from './LocationPicker';
import { MapplsMapCanvas, type MapMarkerItem } from './MapplsMapCanvas';
import { SlotPickerCard } from './SlotPickerCard';
import type { ProviderAvailabilitySchedule, ServiceRequestRecord } from '../types';

interface BookingWorkspaceProps {
  request: ServiceRequestRecord;
  viewerRole: 'USER' | 'SERVICE_PROFESSIONAL';
  onOpenRepairCard?: (cardId: string) => void;
  onRaiseComplaint?: (requestId: string, repairId: string) => void;
}

export const BookingWorkspace: React.FC<BookingWorkspaceProps> = ({
  request,
  viewerRole,
  onOpenRepairCard,
  onRaiseComplaint,
}) => {
  const {
    lang,
    professionals,
    dbError,
    clearDbError,
    setActiveRequestId,
    acceptInvitation,
    rejectInvitation,
    sendChatMessage,
    proposeSlot,
    respondSlotProposal,
    confirmScheduledBooking,
    providerAvailabilityMap,
    requests: allRequests,
    proposeAgreement,
    confirmAgreementVersion,
    savePrivateAddress,
    cancelRequest,
    markProviderArrived,
    verifyStartOtp,
    addEvidenceRecord,
    submitEstimate,
    respondToEstimate,
    startWorkInProgress,
    advanceToCompletionOtp,
    verifyCompletionAndReport,
    confirmCustomerResolution,
    raiseComplaint,
  } = useDurusto();

  const [chatInput, setChatInput] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [slotPickerOpen, setSlotPickerOpen] = useState(false);
  const [slotDate, setSlotDate] = useState(() => request.scheduledSlot?.date || request.requestedSlot?.date || getDefaultAppointmentDate(new Date(), DEFAULT_APP_TIMEZONE));
  const [slotStartTime, setSlotStartTime] = useState(() => request.scheduledSlot?.startTime || request.requestedSlot?.startTime || '10:00');
  const [slotNote, setSlotNote] = useState('');
  const [slotBusy, setSlotBusy] = useState(false);
  const [liveProSchedule, setLiveProSchedule] = useState<ProviderAvailabilitySchedule | null>(null);
  const [liveBookedSlots, setLiveBookedSlots] = useState<Array<{ startUtc: string; endUtc: string; requestId: string; status: 'LOCKED' }>>([]);
  const [liveAvailWarning, setLiveAvailWarning] = useState('');

  // Keep active request subcollections (messages, agreements, invitations, evidence, private address) synced
  useEffect(() => {
    setActiveRequestId(request.id);
  }, [request.id, setActiveRequestId]);

  useEffect(() => {
    if (!slotPickerOpen || request.isDemo || !request.assignedProId) {
      setLiveAvailWarning('');
      return;
    }
    let cancelled = false;
    setLiveAvailWarning('');
    fetchProviderAvailabilityApi(request.assignedProId, slotDate)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setLiveProSchedule(res.data.schedule);
          setLiveBookedSlots(
            res.data.bookedSlots.map((b, idx) => ({
              requestId: `busy_${idx}`,
              startUtc: b.startUtc,
              endUtc: b.endUtc,
              status: 'LOCKED' as const,
            }))
          );
        } else {
          setLiveAvailWarning(res.message || 'Live busy slots could not be loaded right now; final confirmation is still checked on the server.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLiveAvailWarning('Live busy slots could not be loaded right now; final confirmation is still checked on the server.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slotPickerOpen, request.isDemo, request.assignedProId, slotDate]);

  // Negotiation form
  const latestAgreement = request.agreements[0];
  const [editTermsOpen, setEditTermsOpen] = useState(false);
  const [termVisit, setTermVisit] = useState(String(latestAgreement?.visitCharge ?? request.visitCharge));
  const [termEstimate, setTermEstimate] = useState(String(latestAgreement?.initialEstimate ?? request.initialEstimate));
  const [termArrival, setTermArrival] = useState(latestAgreement?.expectedArrival ?? 'Approx. 35 minutes after confirmation');
  const [termParts, setTermParts] = useState(latestAgreement?.materialPartsTerms ?? 'Parts billed transparently with prior approval.');
  const [termAdditional, setTermAdditional] = useState(latestAgreement?.additionalConditions ?? 'Exact address is revealed only after mutual confirmation.');
  const [termNotes, setTermNotes] = useState(latestAgreement?.notes ?? '');

  useEffect(() => {
    if (editTermsOpen) return;
    setTermVisit(String(latestAgreement?.visitCharge ?? request.visitCharge));
    setTermEstimate(String(latestAgreement?.initialEstimate ?? request.initialEstimate));
    setTermArrival(latestAgreement?.expectedArrival ?? 'Approx. 35 minutes after confirmation');
    setTermParts(latestAgreement?.materialPartsTerms ?? 'Parts billed transparently with prior approval.');
    setTermAdditional(latestAgreement?.additionalConditions ?? 'Exact address is revealed only after mutual confirmation.');
    setTermNotes(latestAgreement?.notes ?? '');
  }, [editTermsOpen, latestAgreement?.version, request.id]);

  // Address form (strictly gated post-CONFIRMED)
  const [addrInput, setAddrInput] = useState(request.privateAddress?.fullAddress || '');
  const [landmarkInput, setLandmarkInput] = useState(request.privateAddress?.landmark || '');
  const [showAddrMapPicker, setShowAddrMapPicker] = useState(false);
  const [addrPicker, setAddrPicker] = useState<LocationPickerValue>({
    locality: request.privateAddress?.locality || '',
    city: request.privateAddress?.city,
    state: request.privateAddress?.state,
    postalCode: request.privateAddress?.postalCode,
    eLoc: request.privateAddress?.eLoc,
    placeId: request.privateAddress?.placeId,
    latitude: request.privateAddress?.latitude,
    longitude: request.privateAddress?.longitude,
    fullAddress: request.privateAddress?.fullAddress || '',
  });
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentNotice, setConsentNotice] = useState('');
  const [disclosedAddress, setDisclosedAddress] = useState<DisclosedAddressData | null>(null);
  const [disclosureLoading, setDisclosureLoading] = useState(false);
  const [disclosureError, setDisclosureError] = useState('');

  // Clear disclosed address whenever booking slot/agreement version or status changes
  useEffect(() => {
    setDisclosedAddress(null);
    setDisclosureError('');
  }, [request.id, request.status, request.scheduledSlot?.version, request.agreementVersion, request.addressShareConsent?.status]);

  // Post-CONFIRMED Route & POI Along Route state
  const [routeTrafficEta, setRouteTrafficEta] = useState(true);
  const [routeResult, setRouteResult] = useState<MapplsRouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeNote, setRouteNote] = useState('');
  const [poiCategory, setPoiCategory] = useState('hardware');
  const [routePois, setRoutePois] = useState<MapplsPlaceSuggestion[]>([]);
  const [poiLoading, setPoiLoading] = useState(false);
  const [poiNote, setPoiNote] = useState('');

  useEffect(() => {
    if (request.privateAddress?.fullAddress && !addrInput) {
      setAddrInput(request.privateAddress.fullAddress);
    }
    if (request.privateAddress?.landmark && !landmarkInput) {
      setLandmarkInput(request.privateAddress.landmark);
    }
    if (request.privateAddress && !isValidLatLng(addrPicker.latitude, addrPicker.longitude) && isValidLatLng(request.privateAddress.latitude, request.privateAddress.longitude)) {
      setAddrPicker({
        locality: request.privateAddress.locality || '',
        city: request.privateAddress.city,
        state: request.privateAddress.state,
        postalCode: request.privateAddress.postalCode,
        eLoc: request.privateAddress.eLoc,
        placeId: request.privateAddress.placeId,
        latitude: request.privateAddress.latitude,
        longitude: request.privateAddress.longitude,
        fullAddress: request.privateAddress.fullAddress || '',
      });
    }
  }, [request.privateAddress?.fullAddress, request.privateAddress?.landmark, request.privateAddress?.latitude, request.privateAddress?.longitude]);

  // Verification Code inputs & server-authoritative state
  const [startOtpInput, setStartOtpInput] = useState('');
  const [completionOtpInput, setCompletionOtpInput] = useState('');
  const [codeLoading, setCodeLoading] = useState(false);
  const [customerStartCode, setCustomerStartCode] = useState<{ code: string; warning: string; expiresAt?: string } | null>(null);
  const [customerCompletionCode, setCustomerCompletionCode] = useState<{ code: string; warning: string; expiresAt?: string } | null>(null);
  const [proStartHint, setProStartHint] = useState<{ masked: string; expiresAt?: string; attemptsRemaining?: number } | null>(null);
  const [proCompletionHint, setProCompletionHint] = useState<{ masked: string; expiresAt?: string; attemptsRemaining?: number } | null>(null);
  const [codeStatusNote, setCodeStatusNote] = useState('');

  const loadVerificationCodeState = async (purpose: 'START_SERVICE' | 'COMPLETE_SERVICE') => {
    if (request.isDemo) return;
    try {
      const endpoint =
        viewerRole === 'USER'
          ? `/api/verification-codes/${encodeURIComponent(request.repairId)}/${purpose}/customer`
          : `/api/verification-codes/${encodeURIComponent(request.repairId)}/${purpose}/provider-hint`;
      const res = await authorizedFetch(endpoint);
      if (!res.ok) {
        if (res.status === 503) {
          setCodeStatusNote('Live verification-code service is temporarily unavailable while server Admin IAM is unconfigured.');
        } else if (res.status === 401 || res.status === 403) {
          setCodeStatusNote('You are not authorized to view this verification code.');
        } else if (res.status !== 404) {
          setCodeStatusNote(`Could not check verification code status (HTTP ${res.status}).`);
        } else {
          setCodeStatusNote('');
        }
        return;
      }
      setCodeStatusNote('');
      const data = (await res.json()) as {
        verificationCode?: string;
        warning?: string;
        masked?: string;
        expiresAt?: string;
        attemptsRemaining?: number;
      };
      if (viewerRole === 'USER' && data.verificationCode) {
        const entry = {
          code: data.verificationCode,
          warning:
            data.warning ||
            'Share this code with your assigned service professional only when you are ready to begin the service.',
          expiresAt: data.expiresAt,
        };
        if (purpose === 'START_SERVICE') setCustomerStartCode(entry);
        else setCustomerCompletionCode(entry);
      } else if (viewerRole === 'SERVICE_PROFESSIONAL' && data.masked) {
        const hint = {
          masked: data.masked,
          expiresAt: data.expiresAt,
          attemptsRemaining: data.attemptsRemaining,
        };
        if (purpose === 'START_SERVICE') setProStartHint(hint);
        else setProCompletionHint(hint);
      }
    } catch {
      setCodeStatusNote(tr(lang, 'addrCodeStatusRetry'));
    }
  };

  useEffect(() => {
    if (request.isDemo) return;
    if (request.status === 'PROVIDER_ARRIVED') {
      loadVerificationCodeState('START_SERVICE');
    } else if (request.status === 'COMPLETION_PENDING') {
      loadVerificationCodeState('COMPLETE_SERVICE');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id, request.status, request.isDemo, viewerRole]);

  const handleIssueCode = async (purpose: 'START_SERVICE' | 'COMPLETE_SERVICE', regenerate = false) => {
    setErrorMsg('');
    setFeedbackMsg('');
    setCodeLoading(true);
    try {
      const res = await authorizedFetch('/api/verification-codes/issue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `${request.repairId}_${purpose}_${regenerate ? Date.now() : 'init'}`.slice(0, 64),
        },
        body: JSON.stringify({ repairId: request.repairId, purpose, regenerate }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        masked?: string;
        expiresAt?: string;
        attemptsRemaining?: number;
      };
      if (!res.ok) {
        setErrorMsg(data.message || data.error || 'Could not generate verification code.');
        return;
      }
      if (data.masked) {
        const hint = {
          masked: data.masked,
          expiresAt: data.expiresAt,
          attemptsRemaining: data.attemptsRemaining,
        };
        if (purpose === 'START_SERVICE') setProStartHint(hint);
        else setProCompletionHint(hint);
      }
      setFeedbackMsg(
        regenerate
          ? 'New 6-digit verification code generated. Previous code is now invalid.'
          : '6-digit verification code generated and sent to the customer in-app.'
      );
    } catch {
      setErrorMsg('Network error while requesting verification code.');
    } finally {
      setCodeLoading(false);
    }
  };

  const handleVerifyLiveCode = async (purpose: 'START_SERVICE' | 'COMPLETE_SERVICE') => {
    const entered = (purpose === 'START_SERVICE' ? startOtpInput : completionOtpInput).trim();
    setErrorMsg('');
    setFeedbackMsg('');
    if (!/^\d{6}$/.test(entered)) {
      setErrorMsg('Incorrect verification code. Please check with the customer.');
      return;
    }
    setCodeLoading(true);
    try {
      const res = await authorizedFetch('/api/verification-codes/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repairId: request.repairId,
          purpose,
          enteredCode: entered,
          ...(purpose === 'COMPLETE_SERVICE'
            ? {
                finalReportedPrice: Math.max(0, Number(finalPriceInput) || 0),
                warrantyNote: warrantyInput.trim(),
              }
            : {}),
        }),
      });
      const data = (await res.json()) as { verified?: boolean; message?: string };
      if (!res.ok || !data.verified) {
        setErrorMsg(data.message || 'Incorrect verification code. Please check with the customer.');
        return;
      }
      setFeedbackMsg(
        data.message ||
          (purpose === 'START_SERVICE'
            ? 'Start code verified. Proceed to before-service evidence.'
            : 'Completion handover code verified. Awaiting customer resolution decision.')
      );
    } catch {
      setErrorMsg('Network error while verifying code.');
    } finally {
      setCodeLoading(false);
    }
  };

  // Estimate form
  const [estAmount, setEstAmount] = useState('450');
  const [estDesc, setEstDesc] = useState('Standard parts & labour after inspection');
  const [estKind, setEstKind] = useState<'INITIAL' | 'ADDITIONAL'>('INITIAL');

  // Evidence state
  const [evidenceStatus, setEvidenceStatus] = useState('');
  const [skipReason, setSkipReason] = useState('');

  // Completion & Resolution
  const [finalPriceInput, setFinalPriceInput] = useState(String(request.visitCharge + (request.approvedEstimate || 450)));
  const [warrantyInput, setWarrantyInput] = useState('30-day workmanship warranty');
  const [paidInput, setPaidInput] = useState(String(request.finalReportedPrice ?? request.visitCharge + request.approvedEstimate));
  const [resRating, setResRating] = useState(5);
  const [resComment, setResComment] = useState('');
  const [concernReason, setConcernReason] = useState('');

  const isAssignedPro = viewerRole === 'SERVICE_PROFESSIONAL';
  const addressVisible = canRevealExactAddress(request.status, isAssignedPro, viewerRole === 'USER');
  const progress = getProgressPercent(request.status);

  const assignedPro = professionals.find((p) => p.uid === request.assignedProId) || null;
  const hasProCoords = Boolean(assignedPro && isValidLatLng(assignedPro.lat, assignedPro.lng));
  const authorizedCustomerCoords = isAssignedPro
    ? isValidLatLng(disclosedAddress?.latitude, disclosedAddress?.longitude)
      ? { latitude: disclosedAddress!.latitude!, longitude: disclosedAddress!.longitude! }
      : null
    : isValidLatLng(request.privateAddress?.latitude, request.privateAddress?.longitude)
      ? { latitude: request.privateAddress!.latitude!, longitude: request.privateAddress!.longitude! }
      : null;
  const hasCustomerCoords = Boolean(authorizedCustomerCoords);
  const canShowAuthorizedRoute = isAssignedPro ? Boolean(disclosedAddress && hasCustomerCoords) : addressVisible && hasCustomerCoords;
  const aerialDistanceKm =
    canShowAuthorizedRoute && hasProCoords && authorizedCustomerCoords
      ? haversineAerialKm(
          { latitude: assignedPro!.lat!, longitude: assignedPro!.lng! },
          authorizedCustomerCoords
        )
      : null;

  const handleLoadRoute = async (useTrafficEta: boolean) => {
    if (!canShowAuthorizedRoute || !hasProCoords || !authorizedCustomerCoords) return;
    setRouteLoading(true);
    setRouteNote('');
    setPoiNote('');
    setRoutePois([]);
    const res = await mapplsApi.getRoute(
      { latitude: assignedPro!.lat!, longitude: assignedPro!.lng! },
      authorizedCustomerCoords,
      useTrafficEta
    );
    setRouteLoading(false);
    if (res.ok && res.data) {
      setRouteResult(res.data);
      setRouteNote(
        res.data.mode === 'ROUTE_ETA_TRAFFIC'
          ? 'Live Mappls Route ETA (traffic-aware).'
          : 'Live Mappls Route ADV (non-traffic).'
      );
      return;
    }
    setRouteResult(null);
    if (res.code === 'MAPPLS_NOT_CONFIGURED') {
      setRouteNote(
        aerialDistanceKm !== null
          ? `Mappls routing credentials not configured — showing ${formatDistanceKm(aerialDistanceKm)} straight-line aerial distance (NOT driving ETA).`
          : 'Mappls routing credentials not configured on server.'
      );
    } else {
      setRouteNote(res.error || 'Could not load driving route right now.');
    }
  };

  const handleLoadPoiAlongRoute = async () => {
    if (!addressVisible || !routeResult?.geometryEncoded) return;
    setPoiLoading(true);
    setPoiNote('');
    const res = await mapplsApi.poiAlongRoute(routeResult.geometryEncoded, poiCategory, 600);
    setPoiLoading(false);
    if (res.ok && res.data?.results) {
      setRoutePois(res.data.results);
      setPoiNote(
        res.data.results.length > 0
          ? `Found ${res.data.results.length} nearby places along route.`
          : 'No matching places returned along this route.'
      );
      return;
    }
    setRoutePois([]);
    setPoiNote(res.error || 'POI along route is currently unavailable.');
  };

  const routeMarkers: MapMarkerItem[] = [];
  if (canShowAuthorizedRoute && hasProCoords) {
    routeMarkers.push({
      id: 'assigned-pro',
      lat: assignedPro!.lat!,
      lng: assignedPro!.lng!,
      label: assignedPro!.displayName,
      sublabel: 'Professional operating area',
      color: '#1A365D',
      eLoc: assignedPro!.eLoc,
    });
  }
  if (canShowAuthorizedRoute && authorizedCustomerCoords) {
    routeMarkers.push({
      id: 'customer-exact',
      lat: authorizedCustomerCoords.latitude,
      lng: authorizedCustomerCoords.longitude,
      label: 'Confirmed service address',
      sublabel: isAssignedPro
        ? disclosedAddress?.locality || disclosedAddress?.city
        : request.privateAddress?.locality || request.privateAddress?.city,
      color: '#0D9488',
      eLoc: isAssignedPro ? undefined : request.privateAddress?.eLoc,
      selected: true,
    });
  }
  if (addressVisible && routePois.length > 0) {
    routePois.slice(0, 6).forEach((poi, idx) => {
      if (isValidLatLng(poi.latitude, poi.longitude)) {
        routeMarkers.push({
          id: `poi-${idx}`,
          lat: poi.latitude!,
          lng: poi.longitude!,
          label: poi.placeName,
          sublabel: poi.placeAddress,
          color: '#D97706',
          eLoc: poi.eLoc,
        });
      }
    });
  }

  const handleAcceptPro = async (proId: string) => {
    setErrorMsg('');
    const res = await acceptInvitation(request.id, proId);
    if (!res.ok) setErrorMsg(res.reason || 'Could not accept request.');
    else setFeedbackMsg('Provisional reservation created! Competing invitations closed.');
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sendChatMessage(request.id, chatInput, viewerRole);
    setChatInput('');
  };

  const handleProposeTerms = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setFeedbackMsg('');
    const res = await proposeAgreement(
      request.id,
      {
        visitCharge: Math.max(0, Number(termVisit) || 0),
        initialEstimate: Math.max(0, Number(termEstimate) || 0),
        inspectionTerms: 'Visit charge covers inspection; repair starts only after approved estimate.',
        expectedArrival: termArrival.trim() || 'To be coordinated',
        materialPartsTerms: termParts.trim(),
        additionalRequirements: 'Ensure safe access to the service area.',
        additionalConditions: termAdditional.trim(),
        notes: termNotes.trim(),
      },
      viewerRole
    );
    if (res.ok) {
      setEditTermsOpen(false);
      setFeedbackMsg(res.message || 'Agreement updated to a new version. Both parties must reconfirm before confirmation.');
    } else {
      setErrorMsg(res.message || 'Could not update agreement terms.');
    }
  };

  const handleEvidenceFile = async (stage: 'BEFORE' | 'AFTER', file: File) => {
    setErrorMsg('');
    setEvidenceStatus('Inspecting video metadata...');
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please select a video file (MP4/WebM/MOV) for evidence capture.');
      setEvidenceStatus('');
      return;
    }
    if (file.size > 25_000_000) {
      setErrorMsg('Video exceeds the 25 MB zero-cost upload limit. Please record a shorter or compressed clip.');
      setEvidenceStatus('');
      return;
    }

    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = async () => {
      const durationSec = Math.round(probe.duration || 0);
      if (durationSec < 30) {
        URL.revokeObjectURL(url);
        setErrorMsg(`Video is ${durationSec}s. At least 30 seconds is recommended — record longer or log an unsafe/impractical exception.`);
        setEvidenceStatus('');
        return;
      }

      // Check server Cloudinary configuration honestly (never claim cloud upload before provider confirmation)
      setEvidenceStatus('Checking cloud upload authorization...');
      let storageProvider: 'CLOUDINARY' | 'LOCAL_PREVIEW_ONLY' = 'LOCAL_PREVIEW_ONLY';
      let evidenceUrl = url;
      const isDevMode = Boolean(import.meta.env?.DEV);
      try {
        const res = await authorizedFetch('/api/media/upload-signature', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repairId: request.repairId,
            stage,
            fileName: file.name,
            mimeType: file.type,
            durationSec,
            sizeBytes: file.size,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.configured && data.mode === 'SIGNATURE_READY') {
            const expectedPrefix = 'https://api.cloudinary.com/v1_1/';
            const targetUploadUrl =
              typeof data.uploadUrl === 'string' && data.uploadUrl.startsWith(expectedPrefix)
                ? data.uploadUrl
                : '';
            if (!targetUploadUrl) {
              URL.revokeObjectURL(url);
              setErrorMsg('Cloud media upload endpoint validation failed. Evidence was not saved as uploaded.');
              setEvidenceStatus('');
              return;
            }
            setEvidenceStatus('Uploading evidence directly to Cloudinary over HTTPS...');
            const formData = new FormData();
            formData.append('file', file);
            formData.append('api_key', String(data.apiKey || ''));
            formData.append('timestamp', String(data.timestamp || ''));
            formData.append('signature', String(data.signature || ''));
            formData.append('folder', String(data.folder || ''));
            formData.append('public_id', String(data.publicId || ''));
            formData.append('type', String(data.type || 'authenticated'));
            formData.append('upload_preset', String(data.uploadPreset || ''));
            const uploadRes = await fetch(targetUploadUrl, {
              method: 'POST',
              body: formData,
            });
            if (!uploadRes.ok) {
              URL.revokeObjectURL(url);
              setErrorMsg(`Cloudinary upload failed (HTTP ${uploadRes.status}). Evidence was not saved as uploaded.`);
              setEvidenceStatus('');
              return;
            }
            const uploaded = await uploadRes.json();
            const secureUrl = typeof uploaded?.secure_url === 'string' ? uploaded.secure_url : '';
            if (!secureUrl.startsWith('https://res.cloudinary.com/')) {
              URL.revokeObjectURL(url);
              setErrorMsg('Cloudinary returned an invalid asset URL. Evidence was not saved as uploaded.');
              setEvidenceStatus('');
              return;
            }
            URL.revokeObjectURL(url);
            storageProvider = 'CLOUDINARY';
            evidenceUrl = secureUrl;
          } else {
            if (!isDevMode) {
              URL.revokeObjectURL(url);
              setErrorMsg('Cloud media upload is currently unavailable in production.');
              setEvidenceStatus('');
              return;
            }
            storageProvider = 'LOCAL_PREVIEW_ONLY';
            setEvidenceStatus('Cloud media upload unavailable (Cloudinary not configured). Local dev preview only.');
          }
        } else {
          if (!isDevMode) {
            URL.revokeObjectURL(url);
            setErrorMsg(
              res.status === 403
                ? 'You are not authorized to upload evidence for this booking.'
                : res.status === 413
                  ? 'Video exceeds the server zero-cost size cap (25 MB). Please compress or trim the clip.'
                  : res.status === 429
                    ? 'Daily free-tier cloud media upload limit reached. Please retry tomorrow or log an exception.'
                    : res.status === 503
                      ? 'Cloud media upload is currently unavailable in production until Cloudinary credentials and authoritative ownership verification are configured.'
                      : `Upload authorization failed (HTTP ${res.status}).`
            );
            setEvidenceStatus('');
            return;
          }
          setEvidenceStatus(`Cloud upload unavailable (HTTP ${res.status}); kept strictly as local dev preview.`);
        }
      } catch {
        if (!isDevMode) {
          URL.revokeObjectURL(url);
          setErrorMsg('Cloud media upload failed due to a network error. Please try again.');
          setEvidenceStatus('');
          return;
        }
        setEvidenceStatus('Upload authorization unreachable; kept strictly as local dev preview.');
      }

      addEvidenceRecord(request.id, {
        stage,
        mediaType: 'video',
        fileName: file.name,
        durationSec,
        storageProvider,
        url: evidenceUrl,
      });
      setEvidenceStatus(
        storageProvider === 'CLOUDINARY'
          ? `${stage === 'BEFORE' ? 'Before' : 'After'} video uploaded to Cloudinary (${durationSec}s · authenticated).`
          : `${stage === 'BEFORE' ? 'Before' : 'After'} video metadata saved (${durationSec}s · ${storageProvider} — NOT cloud uploaded).`
      );
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      setErrorMsg('Unable to read video file metadata.');
      setEvidenceStatus('');
    };
    probe.src = url;
  };

  const handleSkipEvidence = (stage: 'BEFORE' | 'AFTER') => {
    const reason = skipReason.trim() || 'Unsafe or impractical to record on-site';
    addEvidenceRecord(request.id, {
      stage,
      mediaType: 'skipped',
      storageProvider: 'EXCEPTION_LOGGED',
      skippedReason: reason,
    });
    setSkipReason('');
    setFeedbackMsg(`Recorded ${stage.toLowerCase()}-service evidence exception.`);
  };

  const handleResolution = (outcome: 'RESOLVED' | 'PARTIALLY_RESOLVED' | 'NOT_RESOLVED' | 'CONCERN_RAISED') => {
    const paid = Number(paidInput);
    if (Number.isNaN(paid) || paid < 0) {
      setErrorMsg('Enter the valid amount paid (₹).');
      return;
    }
    const card = confirmCustomerResolution(request.id, outcome, paid, {
      rating: resRating,
      comment: resComment.trim(),
    });
    if (outcome === 'CONCERN_RAISED' || outcome === 'NOT_RESOLVED') {
      raiseComplaint({
        requestId: request.id,
        repairId: request.repairId,
        againstProId: request.assignedProId || 'unknown',
        againstProName: request.assignedProName || 'Assigned Professional',
        reason: concernReason.trim() || outcome.replace(/_/g, ' '),
        details: resComment.trim() || 'Customer flagged issue during outcome confirmation.',
      });
    }
    if (card) {
      setFeedbackMsg(`Repair Card ${card.id} recorded in your permanent history.`);
      onOpenRepairCard?.(card.id);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Progress Bar */}
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono-data text-xs text-[var(--muted)]">
              {request.repairId} · {getCategoryName(request.categoryId, lang)} · {request.subcategory}
              {request.isDemo ? ' · Sample Demo' : ''}
            </p>
            <h2 className="font-display mt-1 text-xl font-bold text-[var(--ink)]">{getStatusLabel(request.status)}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{request.problemText}</p>
          </div>
          {request.status !== 'CANCELLED' && request.status !== 'CLOSED' && request.status !== 'USER_CONFIRMED_RESOLVED' && (
            <button
              type="button"
              onClick={() => cancelRequest(request.id, 'Cancelled from booking workspace')}
              className="min-h-[38px] rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:border-[var(--danger)] cursor-pointer"
            >
              Cancel request
            </button>
          )}
        </div>

        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
          <div
            className="h-full rounded-full bg-[var(--brand)] transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        {feedbackMsg && (
          <p className="mt-3 flex items-center gap-2 text-xs font-medium text-[var(--success)]" role="status">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedbackMsg}</span>
          </p>
        )}
        {(errorMsg || dbError) && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-[var(--danger)]/10 px-3 py-2 text-xs font-medium text-[var(--danger)]" role="alert">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg || dbError}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                clearDbError();
              }}
              className="underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Step 1-2: Explicit Provider Invitations & Concurrency-Safe Acceptance */}
      {request.status === 'SENT_TO_PROVIDERS' && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6">
          <h3 className="font-display text-base font-bold text-[var(--ink)]">
            Selected professionals — awaiting real acceptance
          </h3>
          <p className="mt-1 text-xs text-[var(--muted)]">
            No random timeout is used. The first eligible professional to accept gets a provisional reservation; all other invitations close automatically.
          </p>
          <div className="mt-4 divide-y divide-[var(--line)]">
            {request.invitations.map((inv) => {
              const pro = professionals.find((p) => p.uid === inv.proId);
              return (
                <div key={inv.proId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-[var(--ink)]">{inv.proName}</p>
                    <p className="text-xs text-[var(--muted)]">
                      Visit charge ₹{inv.visitCharge} · {inv.status.replace(/_/g, ' ')}
                      {pro?.isDemo ? ' · Simulated control' : ''}
                    </p>
                  </div>
                  {inv.status === 'PENDING' && (request.isDemo || viewerRole === 'SERVICE_PROFESSIONAL') && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleAcceptPro(inv.proId)}
                        className="min-h-[38px] rounded-lg bg-[var(--brand)] px-3 py-1.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] cursor-pointer"
                      >
                        {viewerRole === 'USER' ? 'Simulate accept (Demo)' : 'Accept request'}
                      </button>
                      <button
                        type="button"
                        onClick={() => rejectInvitation(request.id, inv.proId)}
                        className="min-h-[38px] rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Step 3-4: Appointment Scheduling, Private Chat & Versioned Mutual Agreement */}
      {request.assignedProId && (() => {
        const assignedPro = professionals.find((p) => p.uid === request.assignedProId);
        const proSchedule =
          (!request.isDemo && liveProSchedule?.proId === request.assignedProId ? liveProSchedule : null) ||
          providerAvailabilityMap[request.assignedProId] ||
          null;
        const confirmedOtherLocks = request.isDemo
          ? allRequests
              .filter((other) => other.id !== request.id && other.assignedProId === request.assignedProId && other.scheduledSlot?.status === 'CONFIRMED')
              .map((other) => ({
                requestId: other.id,
                startUtc: other.scheduledSlot!.startUtc,
                endUtc: other.scheduledSlot!.endUtc,
                status: 'LOCKED' as const,
              }))
          : liveBookedSlots;
        const latestProposal = (request.slotProposals || [])[0];
        const scheduledSlot = request.scheduledSlot;
        const agreementMutuallyConfirmed =
          Boolean(latestAgreement) &&
          request.agreementVersion > 0 &&
          request.userAgreedVersion === request.agreementVersion &&
          request.proAgreedVersion === request.agreementVersion;
        const slotMutuallyAccepted = scheduledSlot?.status === 'MUTUAL_ACCEPTED';
        const canFinalizeBooking =
          slotMutuallyAccepted &&
          agreementMutuallyConfirmed &&
          request.status !== 'CONFIRMED' &&
          request.status !== 'CLOSED' &&
          request.status !== 'CANCELLED';
        const isTerminalBooking = request.status === 'CLOSED' || request.status === 'CANCELLED';
        const canModifySlots = isSchedulingEligibleStatus(request.status);
        const canRespondToProposal = (prop: { version: number; status: string; proposedByRole: string }) =>
          prop.status === 'PENDING' &&
          prop.version === (request.slotProposalVersion || prop.version) &&
          prop.proposedByRole !== viewerRole &&
          canModifySlots &&
          request.status !== 'CONFIRMED';

        const handleSendSlotProposal = async () => {
          const def = HOURLY_SLOTS.find((s) => s.startTime === slotStartTime);
          if (!def) {
            setErrorMsg('Please select a valid 1-hour appointment slot.');
            return;
          }
          setSlotBusy(true);
          setErrorMsg('');
          setFeedbackMsg('');
          const res = await proposeSlot(
            request.id,
            {
              date: slotDate,
              startTime: def.startTime,
              endTime: def.endTime,
              timezone: proSchedule?.timezone || DEFAULT_APP_TIMEZONE,
              note: slotNote,
            },
            viewerRole
          );
          setSlotBusy(false);
          if (res.ok) {
            setFeedbackMsg(res.message || 'Slot proposal sent.');
            setSlotNote('');
            setSlotPickerOpen(false);
          } else {
            setErrorMsg(res.message || 'Could not propose slot.');
          }
        };

        const handleRespondSlot = async (proposalId: string, version: number, decision: 'ACCEPT' | 'REJECT', roleOverride?: 'USER' | 'SERVICE_PROFESSIONAL') => {
          setSlotBusy(true);
          setErrorMsg('');
          setFeedbackMsg('');
          const res = await respondSlotProposal(request.id, proposalId, decision, version, roleOverride || viewerRole);
          setSlotBusy(false);
          if (res.ok) setFeedbackMsg(res.message || (decision === 'ACCEPT' ? 'Slot accepted.' : 'Slot rejected.'));
          else setErrorMsg(res.message || 'Could not respond to slot proposal.');
        };

        const handleFinalConfirmBooking = async () => {
          if (!scheduledSlot || !latestAgreement) return;
          setSlotBusy(true);
          setErrorMsg('');
          setFeedbackMsg('');
          const res = await confirmScheduledBooking(request.id, scheduledSlot.version, latestAgreement.version, viewerRole);
          setSlotBusy(false);
          if (res.ok) setFeedbackMsg(res.message || 'Appointment confirmed!');
          else setErrorMsg(res.message || 'Could not confirm appointment.');
        };

        return (
        <div className="space-y-6">
          {/* Appointment Scheduling Panel */}
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-[var(--ink)] flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-[var(--brand)]" />
                  Appointment scheduling
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Both customer and professional must accept the same 1-hour slot and agreement version before address access unlocks.
                </p>
              </div>
              {canModifySlots && (
                <button
                  type="button"
                  onClick={() => setSlotPickerOpen((v) => !v)}
                  className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                >
                  {slotPickerOpen ? 'Close picker' : scheduledSlot ? 'Propose alternate slot' : 'Propose 1-hour slot'}
                </button>
              )}
            </div>

            {scheduledSlot ? (
              <div
                className={`rounded-xl border p-4 flex flex-wrap items-start justify-between gap-3 ${
                  scheduledSlot.status === 'CONFIRMED'
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : scheduledSlot.status === 'MUTUAL_ACCEPTED'
                      ? 'border-teal-500/40 bg-teal-500/10'
                      : 'border-amber-500/35 bg-amber-500/10'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                    <Clock className="h-4 w-4 text-[var(--brand)]" />
                    <span>
                      {scheduledSlot.status === 'CONFIRMED'
                        ? `Confirmed Appointment (Slot v${scheduledSlot.version})`
                        : scheduledSlot.status === 'MUTUAL_ACCEPTED'
                          ? `Mutually Accepted Slot (v${scheduledSlot.version})`
                          : `Proposed Slot (v${scheduledSlot.version}) — Awaiting Response`}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-[var(--ink)]">{formatSlotSummary(scheduledSlot)}</p>
                  <p className="font-mono-data text-[11px] text-[var(--muted)]">
                    UTC: {scheduledSlot.startUtc} → {scheduledSlot.endUtc}
                  </p>
                </div>

                {latestProposal && canRespondToProposal(latestProposal) && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={slotBusy}
                      onClick={() => handleRespondSlot(latestProposal.id, latestProposal.version, 'ACCEPT')}
                      className="min-h-[38px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer disabled:opacity-60"
                    >
                      Accept slot v{latestProposal.version}
                    </button>
                    <button
                      type="button"
                      disabled={slotBusy}
                      onClick={() => handleRespondSlot(latestProposal.id, latestProposal.version, 'REJECT')}
                      className="min-h-[38px] rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] cursor-pointer disabled:opacity-60"
                    >
                      Reject
                    </button>
                  </div>
                )}

                {request.isDemo && latestProposal && latestProposal.status === 'PENDING' && latestProposal.proposedByRole === viewerRole && !isTerminalBooking && (
                  <button
                    type="button"
                    disabled={slotBusy}
                    onClick={() =>
                      handleRespondSlot(
                        latestProposal.id,
                        latestProposal.version,
                        'ACCEPT',
                        viewerRole === 'USER' ? 'SERVICE_PROFESSIONAL' : 'USER'
                      )
                    }
                    className="min-h-[36px] rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] cursor-pointer"
                  >
                    Simulate {viewerRole === 'USER' ? 'Pro' : 'Customer'} accept (Demo)
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--muted)]">
                No appointment time slot proposed yet. Choose a 1-hour window between 6:00 AM and 9:00 PM to start scheduling.
              </p>
            )}

            {canFinalizeBooking && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5">
                <p className="text-xs font-medium text-emerald-900 dark:text-emerald-100">
                  Both slot <strong>v{scheduledSlot.version}</strong> and agreement <strong>v{latestAgreement.version}</strong> are mutually confirmed. Ready to lock the slot and confirm booking!
                </p>
                <button
                  type="button"
                  disabled={slotBusy}
                  onClick={handleFinalConfirmBooking}
                  className="min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {slotBusy ? 'Confirming...' : 'Confirm Appointment'}
                </button>
              </div>
            )}

            {slotPickerOpen && canModifySlots && (
              <div className="space-y-3 pt-1">
                {liveAvailWarning && (
                  <p className="rounded-xl bg-[var(--amber-soft)] px-3.5 py-2 text-xs text-[var(--amber-ink)]">
                    {liveAvailWarning}
                  </p>
                )}
                <SlotPickerCard
                  title="Propose a 1-hour appointment slot"
                  subtitle="Any change to date or time creates a new version and resets prior confirmations."
                  timezone={proSchedule?.timezone || DEFAULT_APP_TIMEZONE}
                  selectedDate={slotDate}
                  selectedStartTime={slotStartTime}
                  note={slotNote}
                  showNoteInput
                  availabilitySchedule={proSchedule}
                  availabilityStatus={assignedPro?.availability || 'AVAILABLE'}
                  existingLocks={confirmedOtherLocks}
                  ignoreRequestId={request.id}
                  onChangeDate={setSlotDate}
                  onChangeStartTime={setSlotStartTime}
                  onChangeNote={setSlotNote}
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={slotBusy}
                    onClick={handleSendSlotProposal}
                    className="min-h-[40px] rounded-xl bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer disabled:opacity-60"
                  >
                    {slotBusy ? 'Sending...' : 'Send Slot Proposal to Chat'}
                  </button>
                </div>
              </div>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
          {/* Private Conversation */}
          <section className="flex flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <MessageSquare className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
              <h3 className="font-display text-base font-bold text-[var(--ink)]">
                Private conversation ({request.assignedProName})
              </h3>
            </div>
            <div className="mt-3 max-h-80 flex-1 space-y-2.5 overflow-y-auto pr-1 text-sm">
              {request.messages.map((m) => {
                if (m.messageType === 'SLOT_PROPOSAL' && m.slotProposal) {
                  const sp = m.slotProposal;
                  const canAct = canRespondToProposal(sp);
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl border border-teal-500/35 bg-[var(--surface-subtle)] p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 text-[var(--brand)]" />
                          Slot Proposal v{sp.version} · {request.repairId}
                        </span>
                        <span className="rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                          {sp.status}
                        </span>
                      </div>
                      <p className="font-semibold text-[var(--ink)]">
                        {formatSlotSummary(sp)}
                      </p>
                      <p className="text-[11px] text-[var(--muted)]">
                        Proposed by {sp.proposedByName} ({sp.proposedByRole === 'USER' ? 'Customer' : 'Professional'})
                      </p>
                      {sp.note && <p className="text-[11px] text-[var(--muted)] italic">&ldquo;{sp.note}&rdquo;</p>}
                      {canAct && (
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            disabled={slotBusy}
                            onClick={() => handleRespondSlot(sp.proposalId, sp.version, 'ACCEPT')}
                            className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[11px] font-semibold text-[var(--brand-ink)] cursor-pointer disabled:opacity-60"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={slotBusy}
                            onClick={() => handleRespondSlot(sp.proposalId, sp.version, 'REJECT')}
                            className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--ink)] cursor-pointer disabled:opacity-60"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }
                return (
                <div
                  key={m.id}
                  className={`rounded-xl px-3.5 py-2.5 ${
                    m.senderRole === 'SYSTEM'
                      ? 'bg-[var(--amber-soft)] text-xs text-[var(--amber-ink)]'
                      : m.senderRole === viewerRole
                        ? 'ml-6 bg-[var(--brand)] text-[var(--brand-ink)]'
                        : 'mr-6 bg-[var(--surface-subtle)] text-[var(--ink)]'
                  }`}
                >
                  <p className="text-[11px] opacity-75">{m.senderName}</p>
                  <p className="mt-0.5">{m.body}</p>
                </div>
                );
              })}
            </div>
            <form onSubmit={handleSendChat} className="mt-3 flex gap-2 border-t border-[var(--line)] pt-3">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Discuss parts, timing, or inspection..."
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <button
                type="submit"
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send</span>
              </button>
            </form>
          </section>

          {/* Versioned Mutual Agreement Panel */}
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
              <h3 className="font-display text-base font-bold text-[var(--ink)]">
                Mutual agreement {latestAgreement ? `(v${latestAgreement.version})` : ''}
              </h3>
              {request.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => setEditTermsOpen((v) => !v)}
                  className="text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  {editTermsOpen ? 'Close editor' : 'Revise terms'}
                </button>
              )}
            </div>

            {latestAgreement && !editTermsOpen && (
              <div className="mt-4 space-y-3 text-sm">
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-[var(--muted)]">Visit charge</dt>
                    <dd className="font-mono-data text-sm font-semibold text-[var(--ink)]">₹{latestAgreement.visitCharge}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted)]">Initial estimate</dt>
                    <dd className="font-mono-data text-sm font-semibold text-[var(--ink)]">₹{latestAgreement.initialEstimate}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[var(--muted)]">Expected arrival</dt>
                    <dd className="text-[var(--ink)]">{latestAgreement.expectedArrival}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[var(--muted)]">Inspection terms</dt>
                    <dd className="text-[var(--ink)]">{latestAgreement.inspectionTerms}</dd>
                  </div>
                  {latestAgreement.materialPartsTerms && (
                    <div className="col-span-2">
                      <dt className="text-[var(--muted)]">Materials &amp; parts terms</dt>
                      <dd className="text-[var(--ink)]">{latestAgreement.materialPartsTerms}</dd>
                    </div>
                  )}
                  {latestAgreement.additionalConditions && (
                    <div className="col-span-2">
                      <dt className="text-[var(--muted)]">Additional conditions</dt>
                      <dd className="text-[var(--ink)]">{latestAgreement.additionalConditions}</dd>
                    </div>
                  )}
                </dl>

                <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-[var(--line)] pt-3 text-xs">
                  <span className={latestAgreement.userConfirmed ? 'text-[var(--success)] font-medium' : 'text-[var(--muted)]'}>
                    Customer: {latestAgreement.userConfirmed ? `Confirmed v${latestAgreement.version}` : 'Pending confirmation'}
                  </span>
                  <span className={latestAgreement.proConfirmed ? 'text-[var(--success)] font-medium' : 'text-[var(--muted)]'}>
                    Professional: {latestAgreement.proConfirmed ? `Confirmed v${latestAgreement.version}` : 'Pending confirmation'}
                  </span>
                </div>

                {['MUTUAL_AGREEMENT_PENDING', 'SLOT_NEGOTIATION', 'MUTUAL_SLOT_ACCEPTED', 'AGREEMENT_CONFIRMATION'].includes(request.status) && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {!(viewerRole === 'USER' ? latestAgreement.userConfirmed : latestAgreement.proConfirmed) && (
                      <button
                        type="button"
                        onClick={() => confirmAgreementVersion(request.id, latestAgreement.version, viewerRole)}
                        className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                      >
                        Confirm v{latestAgreement.version} as {viewerRole === 'USER' ? 'Customer' : 'Professional'}
                      </button>
                    )}
                    {request.isDemo && !latestAgreement.proConfirmed && viewerRole === 'USER' && (
                      <button
                        type="button"
                        onClick={() => confirmAgreementVersion(request.id, latestAgreement.version, 'SERVICE_PROFESSIONAL')}
                        className="min-h-[42px] rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--ink)] cursor-pointer"
                      >
                        Simulate Pro confirm (Demo)
                      </button>
                    )}
                    {request.isDemo && !latestAgreement.userConfirmed && viewerRole === 'SERVICE_PROFESSIONAL' && (
                      <button
                        type="button"
                        onClick={() => confirmAgreementVersion(request.id, latestAgreement.version, 'USER')}
                        className="min-h-[42px] rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--ink)] cursor-pointer"
                      >
                        Simulate Customer confirm (Demo)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {editTermsOpen && (
              <form onSubmit={handleProposeTerms} className="mt-4 space-y-3 text-xs">
                <p className="text-[var(--amber-ink)] bg-[var(--amber-soft)] rounded-lg p-2.5">
                  Editing creates agreement v{request.agreementVersion + 1} and resets both confirmations.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-medium text-[var(--ink)]">Visit charge (₹)</span>
                    <input
                      type="number"
                      min={0}
                      value={termVisit}
                      onChange={(e) => setTermVisit(e.target.value)}
                      className="font-mono-data mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[var(--ink)]">Initial estimate (₹)</span>
                    <input
                      type="number"
                      min={0}
                      value={termEstimate}
                      onChange={(e) => setTermEstimate(e.target.value)}
                      className="font-mono-data mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="font-medium text-[var(--ink)]">Expected arrival</span>
                  <input
                    type="text"
                    value={termArrival}
                    onChange={(e) => setTermArrival(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ink)]">Materials &amp; parts terms</span>
                  <input
                    type="text"
                    value={termParts}
                    onChange={(e) => setTermParts(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ink)]">Additional conditions</span>
                  <input
                    type="text"
                    value={termAdditional}
                    onChange={(e) => setTermAdditional(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </label>
                <label className="block">
                  <span className="font-medium text-[var(--ink)]">Notes</span>
                  <input
                    type="text"
                    value={termNotes}
                    onChange={(e) => setTermNotes(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-sm"
                  />
                </label>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-[var(--surface)] cursor-pointer"
                >
                  Propose new version (v{request.agreementVersion + 1})
                </button>
              </form>
            )}
          </section>
          </div>
        </div>
        );
      })()}

      {/* Address Privacy Gate */}
      {request.assignedProId && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6">
          <div className="flex items-center gap-2">
            {addressVisible ? (
              <Unlock className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4 text-[var(--amber)]" aria-hidden="true" />
            )}
            <h3 className="font-display text-base font-bold text-[var(--ink)]">Exact service address privacy</h3>
          </div>

          {!addressVisible ? (
            <p className="mt-2 text-sm text-[var(--muted)]">
              Hidden from the professional until both parties confirm the same appointment slot and agreement v{request.agreementVersion}. Exact coordinates and driving route remain locked until confirmation; only approximate locality is visible.
            </p>
          ) : (
            <div className="mt-3 space-y-4">
              {viewerRole === 'USER' ? (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={addrInput}
                      onChange={(e) => setAddrInput(e.target.value)}
                      placeholder="Enter exact flat, building, street, PIN"
                      className="min-h-[44px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                    />
                    <input
                      type="text"
                      value={landmarkInput}
                      onChange={(e) => setLandmarkInput(e.target.value)}
                      placeholder="Nearby landmark (optional)"
                      className="min-h-[44px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddrMapPicker((v) => !v)}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
                      <span>{showAddrMapPicker ? 'Hide map pin picker' : 'Pin exact location on map'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const finalAddress = addrInput.trim() || addrPicker.completeAddress?.trim() || addrPicker.fullAddress?.trim() || '';
                        if (!finalAddress) return setErrorMsg('Enter an address to save.');
                        // Prefer immutable versioned booking address snapshot when 8 detailed fields are present
                        if (
                          addrPicker.locality?.trim() &&
                          addrPicker.city?.trim() &&
                          addrPicker.state?.trim() &&
                          /^[1-9][0-9]{5}$/.test((addrPicker.postalCode || '').trim()) &&
                          addrPicker.buildingNumber?.trim() &&
                          addrPicker.streetRoad?.trim() &&
                          (landmarkInput.trim() || addrPicker.landmark?.trim())
                        ) {
                          const snapRes = await addressPrivacyApi.saveBookingAddressSnapshot(request.id, {
                            locality: addrPicker.locality.trim(),
                            city: addrPicker.city.trim(),
                            state: addrPicker.state.trim(),
                            postalCode: (addrPicker.postalCode || '').trim(),
                            buildingNumber: addrPicker.buildingNumber.trim(),
                            streetRoad: addrPicker.streetRoad.trim(),
                            landmark: (landmarkInput.trim() || addrPicker.landmark || '').trim(),
                            completeAddress: finalAddress,
                            latitude: addrPicker.latitude,
                            longitude: addrPicker.longitude,
                            eLoc: addrPicker.eLoc,
                            placeId: addrPicker.placeId,
                            localityVerified: addrPicker.localityVerified,
                            locationSource: addrPicker.locationSource,
                          });
                          if (!snapRes.ok) {
                            setErrorMsg(snapRes.message);
                            return;
                          }
                          setFeedbackMsg(snapRes.message);
                          return;
                        }
                        savePrivateAddress(request.id, {
                          fullAddress: finalAddress,
                          landmark: landmarkInput.trim(),
                          latitude: addrPicker.latitude,
                          longitude: addrPicker.longitude,
                          locality: addrPicker.locality || undefined,
                          city: addrPicker.city,
                          state: addrPicker.state,
                          postalCode: addrPicker.postalCode,
                          eLoc: addrPicker.eLoc,
                          placeId: addrPicker.placeId,
                        });
                        setFeedbackMsg('Exact address saved for the confirmed professional only.');
                      }}
                      className="min-h-[40px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                    >
                      Save exact address
                    </button>
                  </div>

                  {showAddrMapPicker && (
                    <LocationPicker
                      title="Confirmed service address pin"
                      showDetailedAddressFields
                      value={{ ...addrPicker, fullAddress: addrInput || addrPicker.fullAddress }}
                      onChange={(next) => {
                        setAddrPicker(next);
                        if (next.fullAddress && !addrInput.trim()) {
                          setAddrInput(next.fullAddress);
                        }
                      }}
                      privacyNote={tr(lang, 'addrPrivacyNotice')}
                      mapHeightClass="h-[220px]"
                    />
                  )}

                  {/* Separate explicit customer consent control bound to current slot + agreement version */}
                  <div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[var(--ink)]">
                          {tr(lang, 'addrConsentHeading')}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          {request.addressShareConsent?.status === 'GRANTED' &&
                          request.addressShareConsent.slotVersion === request.scheduledSlot?.version &&
                          request.addressShareConsent.agreementVersion === request.agreementVersion
                            ? `Active for ${request.assignedProName || 'your assigned professional'} (slot v${request.addressShareConsent.slotVersion}, agreement v${request.addressShareConsent.agreementVersion}).`
                            : 'Not shared yet. Only your approximate locality is visible until you explicitly consent for this confirmed slot.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {request.addressShareConsent?.status === 'GRANTED' ? (
                          <button
                            type="button"
                            disabled={consentBusy}
                            onClick={async () => {
                              setConsentBusy(true);
                              setConsentNotice('');
                              setErrorMsg('');
                              const res = await addressPrivacyApi.setBookingAddressConsent(request.id, {
                                action: 'REVOKE',
                              });
                              setConsentBusy(false);
                              if (!res.ok) setErrorMsg(res.message);
                              else setConsentNotice('Address sharing revoked immediately.');
                            }}
                            className="min-h-[38px] rounded-xl border border-[var(--danger)] px-3.5 text-xs font-semibold text-[var(--danger-ink)] hover:bg-[var(--danger-soft)] disabled:opacity-60 cursor-pointer"
                          >
                            {consentBusy ? tr(lang, 'addrConsentUpdating') : tr(lang, 'addrConsentRevokeBtn')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={consentBusy}
                            onClick={async () => {
                              setConsentBusy(true);
                              setConsentNotice('');
                              setErrorMsg('');
                              const res = await addressPrivacyApi.setBookingAddressConsent(request.id, {
                                action: 'GRANT',
                                expectedSlotVersion: request.scheduledSlot?.version,
                                expectedAgreementVersion: request.agreementVersion,
                              });
                              setConsentBusy(false);
                              if (!res.ok) setErrorMsg(res.message);
                              else setConsentNotice('Address sharing authorized for this confirmed booking.');
                            }}
                            className="min-h-[38px] rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-60 cursor-pointer"
                          >
                            {consentBusy ? tr(lang, 'addrConsentAuthorizing') : tr(lang, 'addrConsentShareBtn')}
                          </button>
                        )}
                      </div>
                    </div>
                    {consentNotice && (
                      <p className="text-xs font-medium text-[var(--success)]" role="status">
                        {consentNotice}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 text-sm text-[var(--ink)]">
                  {disclosedAddress ? (
                    <div className="space-y-1.5 rounded-xl border border-[var(--success)]/40 bg-[var(--surface-subtle)] p-4">
                      <p className="font-semibold text-[var(--ink)]">
                        {disclosedAddress.completeAddress}
                      </p>
                      <p className="text-xs text-[var(--muted)]">
                        {[
                          disclosedAddress.buildingNumber,
                          disclosedAddress.streetRoad,
                          disclosedAddress.landmark ? `Near ${disclosedAddress.landmark}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="text-xs text-[var(--muted)]">
                        {[disclosedAddress.locality, disclosedAddress.city, disclosedAddress.state, disclosedAddress.postalCode]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                      <p className="text-[11px] text-[var(--muted)]">
                        Authorized for this booking only (slot v{disclosedAddress.slotVersion}, agreement v{disclosedAddress.agreementVersion}).
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                      <p className="text-xs text-[var(--muted)]">
                        {request.approxLocality || request.approxCity
                          ? `Approximate area: ${[request.approxLocality, request.approxCity, request.approxState].filter(Boolean).join(', ')}. `
                          : ''}
                        Complete address is released only after mutual confirmation and explicit customer consent.
                      </p>
                      {disclosureError && (
                        <p className="text-xs font-medium text-[var(--amber-ink)]" role="alert">
                          {disclosureError}
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={disclosureLoading}
                        onClick={async () => {
                          setDisclosureLoading(true);
                          setDisclosureError('');
                          const res = await addressPrivacyApi.discloseBookingAddress(request.id);
                          setDisclosureLoading(false);
                          if (res.ok && res.data) {
                            setDisclosedAddress(res.data);
                          } else {
                            setDisclosureError(res.message);
                          }
                        }}
                        className="min-h-[38px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-60 cursor-pointer"
                      >
                        {disclosureLoading ? tr(lang, 'addrDiscloseChecking') : tr(lang, 'addrDiscloseCheckBtn')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Post-CONFIRMED Route & POI Along Route (authorized disclosure coords only for pros) */}
              {canShowAuthorizedRoute && hasProCoords && authorizedCustomerCoords && (
                <div className="space-y-3 border-t border-[var(--line)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
                        <Navigation className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                        <span>Post-confirmation route preview</span>
                      </h4>
                      <p className="text-xs text-[var(--muted)]">
                        {routeResult
                          ? `${formatDistanceKm(routeResult.distanceMeters / 1000)} · ${formatDurationMinutes(routeResult.durationSeconds)} (${routeResult.mode === 'ROUTE_ETA_TRAFFIC' ? 'traffic ETA' : 'non-traffic ADV'})`
                          : aerialDistanceKm !== null
                            ? `${formatDistanceKm(aerialDistanceKm)} straight-line aerial distance (NOT driving ETA)`
                            : 'Select a route mode to calculate distance and ETA.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
                        <input
                          type="checkbox"
                          checked={routeTrafficEta}
                          onChange={(e) => setRouteTrafficEta(e.target.checked)}
                        />
                        <span>Traffic ETA</span>
                      </label>
                      <button
                        type="button"
                        disabled={routeLoading}
                        onClick={() => handleLoadRoute(routeTrafficEta)}
                        className="min-h-[36px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-60 cursor-pointer"
                      >
                        {routeLoading ? 'Loading route...' : 'Load route'}
                      </button>
                    </div>
                  </div>

                  {routeNote && (
                    <p className="text-xs text-[var(--muted)]" role="status">
                      {routeNote}
                    </p>
                  )}

                  {routeResult?.geometryEncoded && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={poiCategory}
                        onChange={(e) => setPoiCategory(e.target.value)}
                        aria-label="POI category along route"
                        className="min-h-[36px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-xs text-[var(--ink)]"
                      >
                        <option value="hardware">Hardware stores</option>
                        <option value="pharmacy">Pharmacies</option>
                        <option value="fuel">Fuel stations</option>
                        <option value="atm">ATMs</option>
                      </select>
                      <button
                        type="button"
                        disabled={poiLoading}
                        onClick={handleLoadPoiAlongRoute}
                        className="min-h-[36px] rounded-lg border border-[var(--line)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--brand)] disabled:opacity-60 cursor-pointer"
                      >
                        {poiLoading ? 'Searching POIs...' : 'Find POIs along route'}
                      </button>
                      {poiNote && <span className="text-xs text-[var(--muted)]">{poiNote}</span>}
                    </div>
                  )}

                  <MapplsMapCanvas
                    center={[request.privateAddress!.latitude!, request.privateAddress!.longitude!]}
                    zoom={13}
                    heightClass="h-[220px]"
                    ariaLabel="Confirmed booking route map"
                    headerLeft="Confirmed service route"
                    headerRight={routeResult ? `${formatDistanceKm(routeResult.distanceMeters / 1000)}` : 'Aerial preview'}
                    markers={routeMarkers}
                    routeCoordinates={routeResult?.coordinates || []}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Service Execution Pipeline (Arrival -> OTP -> Evidence -> Estimate -> Resolution) */}
      {['CONFIRMED', 'PROVIDER_ARRIVED', 'START_OTP_VERIFIED', 'BEFORE_EVIDENCE_PENDING', 'INSPECTION', 'ESTIMATE_PENDING', 'ESTIMATE_APPROVED', 'IN_PROGRESS', 'AFTER_EVIDENCE_PENDING', 'COMPLETION_PENDING', 'COMPLETED_PROVIDER_REPORTED'].includes(request.status) && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
            <h3 className="font-display text-base font-bold text-[var(--ink)]">Service execution &amp; records</h3>
            <span className="text-xs text-[var(--muted)]">
              Media storage: Server-verified Cloudinary upload (max 25 MB video in zero-cost mode; dev preview fallback)
            </span>
          </div>

          {/* 1. Arrival */}
          {request.status === 'CONFIRMED' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[var(--muted)]">
                Professional is en route. When arrived, request the 6-digit Start Code so the customer can share it in-app.
              </p>
              {(request.isDemo || viewerRole === 'SERVICE_PROFESSIONAL') && (
                <button
                  type="button"
                  disabled={codeLoading}
                  onClick={() => {
                    if (request.isDemo) markProviderArrived(request.id);
                    else handleIssueCode('START_SERVICE', false);
                  }}
                  className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-60 cursor-pointer"
                >
                  {viewerRole === 'USER' ? 'Simulate arrival (Demo)' : 'Mark arrived & request Start Code'}
                </button>
              )}
            </div>
          )}

          {/* 2. Start Verification Code (In-app 6-digit; zero SMS dependency) */}
          {request.status === 'PROVIDER_ARRIVED' && (
            <div className="space-y-3">
              {request.isDemo ? (
                <>
                  <div className="rounded-xl border border-[var(--brand)]/30 bg-[var(--surface-subtle)] p-3.5 text-xs space-y-1.5">
                    <p className="font-semibold text-[var(--ink)]">
                      {viewerRole === 'USER'
                        ? `Your 6-digit Start Code (Sample Demo): ${request.startOtp || '------'}`
                        : `Start Code hint (Sample Demo): ${(request.startOtp || '00').slice(0, 2)} ••••`}
                    </p>
                    <p className="text-[var(--muted)]">
                      {viewerRole === 'USER'
                        ? 'Share this code with your assigned service professional only when you are ready to begin the service.'
                        : 'Ask the customer for the remaining 4 digits only when ready to begin the service.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      inputMode="numeric"
                      value={startOtpInput}
                      onChange={(e) => setStartOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit code"
                      className="font-mono-data min-h-[42px] w-44 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!verifyStartOtp(request.id, startOtpInput))
                          setErrorMsg('Incorrect verification code. Please check with the customer.');
                        else setFeedbackMsg('Start code verified. Proceed to before-service evidence.');
                      }}
                      className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                    >
                      Verify start code
                    </button>
                  </div>
                </>
              ) : viewerRole === 'USER' ? (
                <div className="rounded-xl border border-[var(--brand)]/40 bg-[var(--surface-subtle)] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink)]">Your Start Service Verification Code</span>
                    <button
                      type="button"
                      onClick={() => loadVerificationCodeState('START_SERVICE')}
                      className="text-xs font-semibold text-[var(--brand)] underline cursor-pointer"
                    >
                      Refresh code
                    </button>
                  </div>
                  {customerStartCode ? (
                    <>
                      <p className="font-mono-data text-3xl font-bold tracking-[0.25em] text-[var(--ink)]">
                        {customerStartCode.code}
                      </p>
                      <p className="text-xs text-[var(--amber-ink)] bg-[var(--amber-soft)] rounded-lg p-2.5">
                        {customerStartCode.warning}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">
                      {codeStatusNote ||
                        'Waiting for the server to provide your active 6-digit start code. Click refresh once your professional requests arrival verification.'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--ink)]">
                      Customer Start Code:{' '}
                      <span className="font-mono-data text-sm text-[var(--brand)]">
                        {proStartHint ? proStartHint.masked : '•• ••••'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={codeLoading}
                      onClick={() => handleIssueCode('START_SERVICE', Boolean(proStartHint))}
                      className="text-xs font-semibold text-[var(--brand)] underline disabled:opacity-60 cursor-pointer"
                    >
                      {proStartHint ? 'Regenerate code' : 'Request start code'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      inputMode="numeric"
                      value={startOtpInput}
                      onChange={(e) => setStartOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit code"
                      className="font-mono-data min-h-[42px] w-40 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <button
                      type="button"
                      disabled={codeLoading}
                      onClick={() => handleVerifyLiveCode('START_SERVICE')}
                      className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-60 cursor-pointer"
                    >
                      Verify start code
                    </button>
                  </div>
                  {proStartHint?.attemptsRemaining !== undefined && (
                    <p className="text-[11px] text-[var(--muted)]">
                      Attempts remaining: {proStartHint.attemptsRemaining}
                    </p>
                  )}
                  {codeStatusNote && !proStartHint && (
                    <p className="text-xs text-[var(--amber-ink)]" role="status">
                      {codeStatusNote}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. Before Evidence */}
          {(request.status === 'BEFORE_EVIDENCE_PENDING' || request.status === 'START_OTP_VERIFIED') && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--ink)]">Before-service evidence video (at least 30 seconds recommended)</p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand)] hover:bg-[var(--surface-subtle)]">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>Select before video</span>
                  <input
                    type="file"
                    accept="video/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleEvidenceFile('BEFORE', f);
                    }}
                  />
                </label>
                <input
                  type="text"
                  value={skipReason}
                  onChange={(e) => setSkipReason(e.target.value)}
                  placeholder="Exception reason (if unsafe)"
                  className="min-h-[42px] flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => handleSkipEvidence('BEFORE')}
                  className="min-h-[42px] rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--muted)] cursor-pointer"
                >
                  Skip with exception
                </button>
              </div>
              {evidenceStatus && <p className="text-xs text-[var(--brand)]">{evidenceStatus}</p>}
            </div>
          )}

          {/* 4. Inspection, Estimates & Additional Work */}
          {['INSPECTION', 'ESTIMATE_PENDING', 'ESTIMATE_APPROVED', 'IN_PROGRESS'].includes(request.status) && (
            <div className="space-y-4">
              {request.additionalWork.length > 0 && (
                <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
                  {request.additionalWork.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                      <div>
                        <p className="font-medium text-[var(--ink)]">
                          {item.kind === 'ADDITIONAL' ? 'Additional work: ' : 'Initial estimate: '}
                          {item.description}
                        </p>
                        <p className="font-mono-data text-xs text-[var(--muted)]">
                          ₹{item.amount} · {item.status}
                        </p>
                      </div>
                      {item.status === 'PENDING' && viewerRole === 'USER' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => respondToEstimate(request.id, item.id, 'APPROVED')}
                            className="min-h-[36px] rounded-lg bg-[var(--brand)] px-3 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => respondToEstimate(request.id, item.id, 'REJECTED')}
                            className="min-h-[36px] rounded-lg border border-[var(--line)] px-3 text-xs font-medium text-[var(--danger)] cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-4">
                <select
                  value={estKind}
                  onChange={(e) => setEstKind(e.target.value as 'INITIAL' | 'ADDITIONAL')}
                  className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-xs"
                >
                  <option value="INITIAL">Initial estimate</option>
                  <option value="ADDITIONAL">Additional work</option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={estAmount}
                  onChange={(e) => setEstAmount(e.target.value)}
                  placeholder="Amount ₹"
                  className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                />
                <input
                  type="text"
                  value={estDesc}
                  onChange={(e) => setEstDesc(e.target.value)}
                  placeholder="Work scope description"
                  className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm sm:col-span-2"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {(request.isDemo || viewerRole === 'SERVICE_PROFESSIONAL') && (
                  <button
                    type="button"
                    onClick={() => {
                      submitEstimate(request.id, Math.max(0, Number(estAmount) || 0), estDesc.trim() || 'Inspection estimate', estKind);
                      setFeedbackMsg('Estimate submitted for customer approval.');
                    }}
                    className="min-h-[40px] rounded-xl border border-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand)] cursor-pointer"
                  >
                    {viewerRole === 'USER' ? 'Simulate pro estimate (Demo)' : 'Submit estimate'}
                  </button>
                )}
                {request.status === 'ESTIMATE_APPROVED' && (
                  <button
                    type="button"
                    onClick={() => startWorkInProgress(request.id)}
                    className="min-h-[40px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                  >
                    Start repair work
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 5. After Evidence */}
          {request.status === 'IN_PROGRESS' && (
            <div className="space-y-3 border-t border-[var(--line)] pt-4">
              <p className="text-sm text-[var(--ink)]">After-service evidence video (30 sec recommended)</p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand)] hover:bg-[var(--surface-subtle)]">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>Select after video</span>
                  <input
                    type="file"
                    accept="video/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleEvidenceFile('AFTER', f);
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => handleSkipEvidence('AFTER')}
                  className="min-h-[42px] rounded-xl border border-[var(--line)] px-3 text-xs font-medium text-[var(--muted)] cursor-pointer"
                >
                  Skip with exception
                </button>
                <button
                  type="button"
                  onClick={() => advanceToCompletionOtp(request.id)}
                  className="min-h-[42px] rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-[var(--surface)] cursor-pointer"
                >
                  Proceed to completion OTP
                </button>
              </div>
            </div>
          )}

          {/* 6. Completion Verification Code (Handover only — NEVER auto-certifies resolution!) */}
          {request.status === 'COMPLETION_PENDING' && (
            <div className="space-y-3">
              {request.isDemo ? (
                <>
                  <p className="text-sm text-[var(--muted)]">
                    Completion Code acknowledges handover only—it does not automatically mark the repair resolved.{' '}
                    {viewerRole === 'USER' && request.completionOtp ? (
                      <strong className="font-mono-data text-[var(--ink)]">Your Sample Demo Code: {request.completionOtp}</strong>
                    ) : request.completionOtp ? (
                      <strong className="font-mono-data text-[var(--ink)]">Hint: {request.completionOtp.slice(0, 2)} ••••</strong>
                    ) : null}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      maxLength={6}
                      inputMode="numeric"
                      value={completionOtpInput}
                      onChange={(e) => setCompletionOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit code"
                      className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <input
                      type="number"
                      min={0}
                      value={finalPriceInput}
                      onChange={(e) => setFinalPriceInput(e.target.value)}
                      placeholder="Final reported ₹"
                      className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={warrantyInput}
                      onChange={(e) => setWarrantyInput(e.target.value)}
                      placeholder="Warranty note (if offered)"
                      className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!verifyCompletionAndReport(request.id, completionOtpInput, Math.max(0, Number(finalPriceInput) || 0), warrantyInput.trim())) {
                        setErrorMsg('Incorrect verification code. Please check with the customer.');
                      } else {
                        setFeedbackMsg('Completion reported. Waiting for customer to confirm actual resolution.');
                      }
                    }}
                    className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                  >
                    Verify completion code &amp; report done
                  </button>
                </>
              ) : viewerRole === 'USER' ? (
                <div className="rounded-xl border border-[var(--brand)]/40 bg-[var(--surface-subtle)] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ink)]">Your Completion Handover Code</span>
                    <button
                      type="button"
                      onClick={() => loadVerificationCodeState('COMPLETE_SERVICE')}
                      className="text-xs font-semibold text-[var(--brand)] underline cursor-pointer"
                    >
                      Refresh code
                    </button>
                  </div>
                  {customerCompletionCode ? (
                    <>
                      <p className="font-mono-data text-3xl font-bold tracking-[0.25em] text-[var(--ink)]">
                        {customerCompletionCode.code}
                      </p>
                      <p className="text-xs text-[var(--amber-ink)] bg-[var(--amber-soft)] rounded-lg p-2.5">
                        {customerCompletionCode.warning}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--muted)]">
                      {codeStatusNote ||
                        'Waiting for your assigned professional to submit the completion handover request.'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--ink)]">
                      Customer Completion Code:{' '}
                      <span className="font-mono-data text-sm text-[var(--brand)]">
                        {proCompletionHint ? proCompletionHint.masked : '•• ••••'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={codeLoading}
                      onClick={() => handleIssueCode('COMPLETE_SERVICE', Boolean(proCompletionHint))}
                      className="text-xs font-semibold text-[var(--brand)] underline disabled:opacity-60 cursor-pointer"
                    >
                      {proCompletionHint ? 'Regenerate code' : 'Request completion code'}
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      maxLength={6}
                      inputMode="numeric"
                      value={completionOtpInput}
                      onChange={(e) => setCompletionOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit code"
                      className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <input
                      type="number"
                      min={0}
                      value={finalPriceInput}
                      onChange={(e) => setFinalPriceInput(e.target.value)}
                      placeholder="Final reported ₹"
                      className="font-mono-data min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={warrantyInput}
                      onChange={(e) => setWarrantyInput(e.target.value)}
                      placeholder="Warranty note (if offered)"
                      className="min-h-[42px] rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={codeLoading}
                    onClick={() => handleVerifyLiveCode('COMPLETE_SERVICE')}
                    className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] disabled:opacity-60 cursor-pointer"
                  >
                    Verify completion code &amp; report done
                  </button>
                  {codeStatusNote && !proCompletionHint && (
                    <p className="text-xs text-[var(--amber-ink)]" role="status">
                      {codeStatusNote}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 7. Customer Outcome Resolution -> Generates Repair Card */}
          {request.status === 'COMPLETED_PROVIDER_REPORTED' && viewerRole === 'USER' && (
            <div className="space-y-4 border-t border-[var(--line)] pt-4">
              <div className="flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] p-3 text-xs text-[var(--amber-ink)]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  The professional reported completion at ₹{request.finalReportedPrice ?? 0}. Only your confirmation marks this problem as resolved and creates the final Repair Card.
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Actual amount you paid (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="font-mono-data mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-[var(--ink)]">Feedback rating (1–5)</span>
                  <select
                    value={resRating}
                    onChange={(e) => setResRating(Number(e.target.value))}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>{n} / 5</option>
                    ))}
                  </select>
                </label>
              </div>
              <input
                type="text"
                value={resComment}
                onChange={(e) => setResComment(e.target.value)}
                placeholder="Share a factual note about the repair quality and pricing..."
                className="min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              />
              <input
                type="text"
                value={concernReason}
                onChange={(e) => setConcernReason(e.target.value)}
                placeholder="If raising a concern, summarize the issue (optional)"
                className="min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleResolution('RESOLVED')}
                  className="min-h-[44px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                >
                  Resolved
                </button>
                <button
                  type="button"
                  onClick={() => handleResolution('PARTIALLY_RESOLVED')}
                  className="min-h-[44px] rounded-xl border border-[var(--amber)] px-4 text-xs font-semibold text-[var(--amber-ink)] cursor-pointer"
                >
                  Partially Resolved
                </button>
                <button
                  type="button"
                  onClick={() => handleResolution('NOT_RESOLVED')}
                  className="min-h-[44px] rounded-xl border border-[var(--danger)] px-4 text-xs font-semibold text-[var(--danger)] cursor-pointer"
                >
                  Not Resolved
                </button>
                <button
                  type="button"
                  onClick={() => handleResolution('CONCERN_RAISED')}
                  className="min-h-[44px] rounded-xl border border-[var(--line)] px-4 text-xs font-semibold text-[var(--ink)] cursor-pointer"
                >
                  Raise a Concern
                </button>
              </div>
            </div>
          )}
          {request.evidence.length > 0 && (
            <div className="space-y-2 border-t border-[var(--line)] pt-4">
              <p className="text-xs font-semibold text-[var(--ink)]">Recorded service evidence</p>
              <ul className="space-y-1.5 text-xs text-[var(--muted)]">
                {request.evidence.map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-3 py-2">
                    <span className="font-medium text-[var(--ink)]">
                      {ev.stage}: {ev.skippedReason ? `Exception — ${ev.skippedReason}` : ev.fileName || 'Evidence video'}
                    </span>
                    <span className="font-mono-data text-[11px]">
                      {ev.storageProvider === 'CLOUDINARY'
                        ? 'Cloud uploaded (Cloudinary)'
                        : ev.storageProvider === 'EXCEPTION_LOGGED'
                          ? 'Exception logged (no video)'
                          : 'Local preview only — NOT uploaded to cloud'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {onRaiseComplaint && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-3">
              <span className="text-xs text-[var(--muted)]">Issue with this booking? Our support team conducts fair evidence-based reviews.</span>
              <button
                type="button"
                onClick={() => onRaiseComplaint(request.id, request.repairId)}
                className="min-h-[38px] rounded-xl border border-[var(--line)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
              >
                Raise a Complaint
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
