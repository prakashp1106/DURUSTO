import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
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
import { getCategoryName } from '../data/categories';
import { formatDistanceKm, formatDurationMinutes, haversineAerialKm, isValidLatLng } from '../lib/geo';
import { mapplsApi, type MapplsPlaceSuggestion, type MapplsRouteResult } from '../lib/mapplsClient';
import { LocationPicker, type LocationPickerValue } from './LocationPicker';
import { MapplsMapCanvas, type MapMarkerItem } from './MapplsMapCanvas';
import type { ServiceRequestRecord } from '../types';

interface BookingWorkspaceProps {
  request: ServiceRequestRecord;
  viewerRole: 'USER' | 'SERVICE_PROFESSIONAL';
  onOpenRepairCard?: (cardId: string) => void;
}

export const BookingWorkspace: React.FC<BookingWorkspaceProps> = ({
  request,
  viewerRole,
  onOpenRepairCard,
}) => {
  const {
    lang,
    professionals,
    integrations,
    dbError,
    clearDbError,
    setActiveRequestId,
    acceptInvitation,
    rejectInvitation,
    sendChatMessage,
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

  // Keep active request subcollections (messages, agreements, invitations, evidence, private address) synced
  useEffect(() => {
    setActiveRequestId(request.id);
  }, [request.id, setActiveRequestId]);

  // Negotiation form
  const latestAgreement = request.agreements[0];
  const [editTermsOpen, setEditTermsOpen] = useState(false);
  const [termVisit, setTermVisit] = useState(String(latestAgreement?.visitCharge ?? request.visitCharge));
  const [termEstimate, setTermEstimate] = useState(String(latestAgreement?.initialEstimate ?? request.initialEstimate));
  const [termArrival, setTermArrival] = useState(latestAgreement?.expectedArrival ?? 'Approx. 35 minutes after confirmation');
  const [termParts, setTermParts] = useState(latestAgreement?.materialPartsTerms ?? 'Parts billed transparently with prior approval.');
  const [termAdditional, setTermAdditional] = useState(latestAgreement?.additionalConditions ?? 'Exact address is revealed only after mutual confirmation.');
  const [termNotes, setTermNotes] = useState(latestAgreement?.notes ?? '');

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

  // OTP inputs
  const [startOtpInput, setStartOtpInput] = useState('');
  const [completionOtpInput, setCompletionOtpInput] = useState('');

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
  const hasCustomerCoords = isValidLatLng(request.privateAddress?.latitude, request.privateAddress?.longitude);
  const aerialDistanceKm =
    addressVisible && hasProCoords && hasCustomerCoords
      ? haversineAerialKm(
          { latitude: assignedPro!.lat!, longitude: assignedPro!.lng! },
          { latitude: request.privateAddress!.latitude!, longitude: request.privateAddress!.longitude! }
        )
      : null;

  const handleLoadRoute = async (useTrafficEta: boolean) => {
    if (!addressVisible || !hasProCoords || !hasCustomerCoords) return;
    setRouteLoading(true);
    setRouteNote('');
    setPoiNote('');
    setRoutePois([]);
    const res = await mapplsApi.getRoute(
      { latitude: assignedPro!.lat!, longitude: assignedPro!.lng! },
      { latitude: request.privateAddress!.latitude!, longitude: request.privateAddress!.longitude! },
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
  if (addressVisible && hasProCoords) {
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
  if (addressVisible && hasCustomerCoords) {
    routeMarkers.push({
      id: 'customer-exact',
      lat: request.privateAddress!.latitude!,
      lng: request.privateAddress!.longitude!,
      label: 'Confirmed service address',
      sublabel: request.privateAddress?.locality || request.privateAddress?.city,
      color: '#0D9488',
      eLoc: request.privateAddress?.eLoc,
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

  const handleProposeTerms = (e: React.FormEvent) => {
    e.preventDefault();
    proposeAgreement(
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
    setEditTermsOpen(false);
    setFeedbackMsg('Agreement updated to a new version. Both parties must reconfirm before confirmation.');
  };

  const handleEvidenceFile = async (stage: 'BEFORE' | 'AFTER', file: File) => {
    setErrorMsg('');
    setEvidenceStatus('Inspecting video metadata...');
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please select a video file (MP4/WebM/MOV) for evidence capture.');
      setEvidenceStatus('');
      return;
    }
    if (file.size > 100_000_000) {
      setErrorMsg('Video exceeds the 100 MB limit. Please record a shorter or compressed clip.');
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

      // Check server Cloudinary configuration honestly
      let storageProvider: 'CLOUDINARY' | 'LOCAL_PREVIEW_ONLY' = 'LOCAL_PREVIEW_ONLY';
      try {
        const res = await fetch('/api/media/upload-signature', {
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
            storageProvider = 'LOCAL_PREVIEW_ONLY';
            setEvidenceStatus('Server HMAC-SHA1 upload signature ready; local browser preview recorded (direct cloud upload not wired in client yet).');
          } else {
            storageProvider = 'LOCAL_PREVIEW_ONLY';
            setEvidenceStatus('Cloudinary not configured on server; media kept as local browser preview only.');
          }
        }
      } catch {
        // stay honest as local preview
      }

      addEvidenceRecord(request.id, {
        stage,
        mediaType: 'video',
        fileName: file.name,
        durationSec,
        storageProvider,
        url,
      });
      setEvidenceStatus(`${stage === 'BEFORE' ? 'Before' : 'After'} video metadata saved (${durationSec}s · ${storageProvider}).`);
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
              {request.isDemo ? ' · Sandbox Demo' : ''}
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

      {/* Step 3-4: Private Chat & Versioned Mutual Agreement */}
      {request.assignedProId && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Private Conversation */}
          <section className="flex flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-2 border-b border-[var(--line)] pb-3">
              <MessageSquare className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
              <h3 className="font-display text-base font-bold text-[var(--ink)]">
                Private conversation ({request.assignedProName})
              </h3>
            </div>
            <div className="mt-3 max-h-64 flex-1 space-y-2.5 overflow-y-auto pr-1 text-sm">
              {request.messages.map((m) => (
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
              ))}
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

                {request.status === 'MUTUAL_AGREEMENT_PENDING' && (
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
      )}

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
              Hidden from the professional until both parties confirm agreement v{request.agreementVersion}. Exact coordinates and driving route remain locked until confirmation; only approximate locality is visible.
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
                      onClick={() => {
                        const finalAddress = addrInput.trim() || addrPicker.fullAddress?.trim() || '';
                        if (!finalAddress) return setErrorMsg('Enter an address to save.');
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
                      title="Confirmed service address pin (Mappls)"
                      value={{ ...addrPicker, fullAddress: addrInput || addrPicker.fullAddress }}
                      onChange={(next) => {
                        setAddrPicker(next);
                        if (next.fullAddress && !addrInput.trim()) {
                          setAddrInput(next.fullAddress);
                        }
                      }}
                      privacyNote="Saved strictly inside the post-CONFIRMED private address document — never shared before mutual agreement."
                      mapHeightClass="h-[220px]"
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-1 text-sm text-[var(--ink)]">
                  <p>
                    {request.privateAddress?.fullAddress || 'Booking confirmed. Waiting for customer to enter exact address.'}
                    {request.privateAddress?.landmark ? ` · Landmark: ${request.privateAddress.landmark}` : ''}
                  </p>
                  {request.privateAddress?.eLoc && (
                    <p className="font-mono-data text-xs text-[var(--muted)]">
                      eLoc: {request.privateAddress.eLoc}
                      {request.privateAddress.postalCode ? ` · PIN ${request.privateAddress.postalCode}` : ''}
                    </p>
                  )}
                </div>
              )}

              {/* Post-CONFIRMED Route & POI Along Route */}
              {hasProCoords && hasCustomerCoords && (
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
              Media storage:{' '}
              {integrations.cloudinaryConfigured
                ? 'Cloudinary signature ready (local preview only)'
                : 'Local browser preview only'}
            </span>
          </div>

          {/* 1. Arrival */}
          {request.status === 'CONFIRMED' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[var(--muted)]">Professional is en route. Record arrival to reveal the start-service OTP.</p>
              {(request.isDemo || viewerRole === 'SERVICE_PROFESSIONAL') && (
                <button
                  type="button"
                  onClick={() => markProviderArrived(request.id)}
                  className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                >
                  {viewerRole === 'USER' ? 'Simulate arrival (Demo)' : 'Mark arrived'}
                </button>
              )}
            </div>
          )}

          {/* 2. Start OTP */}
          {request.status === 'PROVIDER_ARRIVED' && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--muted)]">
                Enter the 4-digit Start-Service OTP to verify arrival.{' '}
                {request.isDemo && request.startOtp && (
                  <strong className="font-mono-data text-[var(--ink)]">Demo OTP: {request.startOtp}</strong>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  maxLength={4}
                  inputMode="numeric"
                  value={startOtpInput}
                  onChange={(e) => setStartOtpInput(e.target.value)}
                  placeholder="4-digit OTP"
                  className="font-mono-data min-h-[42px] w-36 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!verifyStartOtp(request.id, startOtpInput)) setErrorMsg('OTP did not match.');
                    else setFeedbackMsg('Start OTP verified. Proceed to before-service evidence.');
                  }}
                  className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
                >
                  Verify start OTP
                </button>
              </div>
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

          {/* 6. Completion OTP (Pro reports complete, does NOT certify resolution!) */}
          {request.status === 'COMPLETION_PENDING' && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--muted)]">
                Completion OTP acknowledges the handover process only—it does not certify repair quality.{' '}
                {request.isDemo && request.completionOtp && (
                  <strong className="font-mono-data text-[var(--ink)]">Demo OTP: {request.completionOtp}</strong>
                )}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  maxLength={4}
                  value={completionOtpInput}
                  onChange={(e) => setCompletionOtpInput(e.target.value)}
                  placeholder="4-digit OTP"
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
                    setErrorMsg('Completion OTP did not match.');
                  } else {
                    setFeedbackMsg('Completion reported. Waiting for customer to confirm actual resolution.');
                  }
                }}
                className="min-h-[42px] rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] cursor-pointer"
              >
                Acknowledge completion OTP &amp; report done
              </button>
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
        </section>
      )}
    </div>
  );
};
