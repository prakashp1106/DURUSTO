import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Search,
} from 'lucide-react';
import { mapplsApi, type MapplsPlaceSuggestion } from '../lib/mapplsClient';
import {
  extractIndianPin,
  formatVerifiedLocationLabel,
  isStructuredLocationValid,
  isValidIndianPin,
  lookupIndianPinCode,
  reverseGeocodeIndianCoords,
  searchIndianLocalities,
  type IndianLocalityPlaceResult,
  type IndianPinPlaceResult,
} from '../lib/locationSearch';
import {
  DEFAULT_INDIA_CENTER,
  encodeGeohash,
  isValidLatLng,
  MAX_DISCOVERY_RADIUS_KM,
  validateLocationConsistency,
} from '../lib/geo';
import { tf, tr } from '../data/i18n';
import type { StructuredLocation } from '../types';
import { MapplsMapCanvas } from './MapplsMapCanvas';
import { SpeechInputButton, VoiceInstructionButton } from './VoiceAssistControls';

export interface LocationPickerValue extends StructuredLocation {
  fullAddress?: string;
}

interface LocationPickerProps {
  value: LocationPickerValue;
  onChange: (next: LocationPickerValue) => void;
  lang?: string;
  title?: string;
  radiusKm?: number;
  showAddressFields?: boolean;
  showStreetAddress?: boolean;
  /** Shows all 8 required customer address fields (locality, city, state, PIN, building, street, landmark, complete address). */
  showDetailedAddressFields?: boolean;
  showConfirmButton?: boolean;
  hideExactCoords?: boolean;
  onConfirm?: (confirmed: LocationPickerValue) => void;
  mapHeightClass?: string;
  privacyNote?: string;
}

export const LocationPicker: React.FC<LocationPickerProps> = ({
  value,
  onChange,
  lang = 'en',
  title,
  radiusKm,
  showAddressFields = true,
  showStreetAddress = true,
  showDetailedAddressFields = false,
  showConfirmButton = false,
  hideExactCoords = false,
  onConfirm,
  mapHeightClass = 'h-[240px]',
  privacyNote,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<MapplsPlaceSuggestion[]>([]);
  const [osmResults, setOsmResults] = useState<IndianLocalityPlaceResult[]>([]);
  const [pinResults, setPinResults] = useState<IndianPinPlaceResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [revLoading, setRevLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attributionText, setAttributionText] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  const valueRef = useRef(value);
  valueRef.current = value;
  const abortRef = useRef<AbortController | null>(null);
  const suppressNextSearchRef = useRef(false);
  // Monotonic guards so stale async responses can never overwrite newer user selections.
  const searchReqIdRef = useRef(0);
  const revReqIdRef = useRef(0);
  // Track fields the user manually typed so reverse geocoding never blindly overwrites them.
  const manualFieldsRef = useRef<Set<string>>(new Set());

  const hasCoords = isValidLatLng(value.latitude, value.longitude);
  const cappedRadius =
    typeof radiusKm === 'number' && Number.isFinite(radiusKm)
      ? Math.min(Math.max(radiusKm, 1), MAX_DISCOVERY_RADIUS_KM)
      : undefined;
  const mapCenter: [number, number] = hasCoords
    ? [value.latitude!, value.longitude!]
    : [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude];

  const consistency = useMemo(
    () =>
      validateLocationConsistency({
        postalCode: value.postalCode,
        state: value.state,
        latitude: value.latitude,
        longitude: value.longitude,
      }),
    [value.postalCode, value.state, value.latitude, value.longitude]
  );

  // Clear confirmation banner if user modifies address after confirming.
  const updateValue = (next: LocationPickerValue) => {
    setConfirmed(false);
    onChange(next);
  };

  // Manual edits to locality/city/state/PIN clear stale coordinates/placeId/eLoc/geohash
  // so old map pins are never silently paired with a different edited locality.
  const handleManualLocationField = (
    field: 'locality' | 'city' | 'state' | 'postalCode',
    nextVal: string
  ) => {
    manualFieldsRef.current.add(field);
    const current = valueRef.current;
    updateValue({
      ...current,
      [field]: nextVal,
      latitude: undefined,
      longitude: undefined,
      eLoc: undefined,
      placeId: undefined,
      geohash: undefined,
      localityVerified: false,
      locationSource: 'MANUAL',
      locationUpdatedAt: new Date().toISOString(),
    });
  };

  // Debounced search:
  // - 6-digit Indian PIN -> official India Post API
  // - Locality/city text (e.g. "Karanjade, Panvel") -> server proxy (Mappls primary -> Photon/Nominatim fallback)
  useEffect(() => {
    if (suppressNextSearchRef.current) {
      suppressNextSearchRef.current = false;
      return;
    }
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setOsmResults([]);
      setPinResults([]);
      return;
    }

    const reqId = ++searchReqIdRef.current;
    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      setError('');

      const pin = extractIndianPin(q);
      if (pin) {
        setSuggestions([]);
        setOsmResults([]);
        const pinRes = await lookupIndianPinCode(pin, ctrl.signal);
        if (ctrl.signal.aborted || reqId !== searchReqIdRef.current) return;
        setSearching(false);
        if (pinRes.ok && pinRes.results.length > 0) {
          setPinResults(pinRes.results);
          setNotice(tf(lang, 'locPinLookupSuccess', { pin }));
        } else if (pinRes.code === 'PIN_NOT_FOUND') {
          setPinResults([]);
          setError(tf(lang, 'locPinLookupNotFound', { pin }));
        } else if (pinRes.code !== 'ABORTED') {
          setPinResults([]);
          setError(pinRes.error || tr(lang, 'locPinLookupFailed'));
        }
        return;
      }

      setPinResults([]);
      const locRes = await searchIndianLocalities(q, ctrl.signal);
      if (ctrl.signal.aborted || reqId !== searchReqIdRef.current) return;

      if (locRes.ok && locRes.results.length > 0) {
        setSearching(false);
        setOsmResults(locRes.results);
        setSuggestions([]);
        setAttributionText(locRes.results[0]?.attributionText || '');
        setNotice('');
        return;
      }

      if (locRes.code === 'HTTP_429') {
        setSearching(false);
        setOsmResults([]);
        setSuggestions([]);
        setError(locRes.error || tr(lang, 'locTooManySearches'));
        return;
      }

      setSearching(false);
      setOsmResults([]);
      setSuggestions([]);
      if (locRes.ok && locRes.results.length === 0) {
        setNotice(tr(lang, 'locNoPlacesFound'));
      } else if (!locRes.ok && locRes.code !== 'ABORTED') {
        setError(
          locRes.error ||
            'Locality search is temporarily unavailable. You can enter your locality and address manually below.'
        );
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [lang, searchQuery, retryCount]);

  const reverseGeocodeCoords = async (lat: number, lng: number, labelPrefix?: string) => {
    const reqId = ++revReqIdRef.current;
    setRevLoading(true);
    setError('');
    setNotice(labelPrefix || tr(lang, 'locLookingUpDetails'));

    const rev = await reverseGeocodeIndianCoords(lat, lng);
    if (reqId !== revReqIdRef.current) return;
    setRevLoading(false);

    const latest = valueRef.current;
    const geohash = encodeGeohash(lat, lng, 7);

    if (rev.ok && rev.result) {
      if (rev.result.attributionText) {
        setAttributionText(rev.result.attributionText);
      }
      const keepManualLocality =
        manualFieldsRef.current.has('locality') && Boolean(latest.locality?.trim());
      const keepManualCity =
        manualFieldsRef.current.has('city') && Boolean(latest.city?.trim());
      const keepManualState =
        manualFieldsRef.current.has('state') && Boolean(latest.state?.trim());
      const keepManualPin =
        manualFieldsRef.current.has('postalCode') && Boolean(latest.postalCode?.trim());

      updateValue({
        ...latest,
        latitude: lat,
        longitude: lng,
        geohash,
        formattedAddress: latest.formattedAddress || rev.result.formattedAddress,
        fullAddress: latest.fullAddress || rev.result.formattedAddress,
        locality: keepManualLocality
          ? latest.locality
          : rev.result.locality || latest.locality || '',
        city: keepManualCity ? latest.city : rev.result.city || latest.city,
        state: keepManualState ? latest.state : rev.result.state || latest.state,
        postalCode: keepManualPin ? latest.postalCode : rev.result.postalCode || latest.postalCode,
        eLoc: rev.result.eLoc || latest.eLoc,
        localityVerified: !keepManualLocality,
        locationSource: rev.result.source === 'MAPPLS' ? 'MAPPLS' : 'MAP_PIN',
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(
        keepManualLocality
          ? 'Map pin updated. Your manually entered locality was preserved.'
          : tr(lang, 'locSelectedNotice')
      );
      return;
    }

    // Keep user-pinned coordinates honestly without overwriting typed text or claiming verification.
    updateValue({
      ...latest,
      latitude: lat,
      longitude: lng,
      geohash,
      localityVerified: false,
      locationSource: 'MAP_PIN',
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locPinSavedReview'));
  };

  const handleDetectGps = () => {
    setError('');
    setNotice('');
    if (!('geolocation' in navigator)) {
      setError(tr(lang, 'locGpsUnsupported'));
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!isValidLatLng(lat, lng)) {
          setError(tr(lang, 'locGpsUnavailable'));
          return;
        }
        void reverseGeocodeCoords(lat, lng);
      },
      (geoErr) => {
        setGpsLoading(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError(tr(lang, 'locGpsDenied'));
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setError(tr(lang, 'locGpsUnavailable'));
        } else if (geoErr.code === geoErr.TIMEOUT) {
          setError(tr(lang, 'locGpsTimeout'));
        } else {
          setError(tr(lang, 'locGpsUnavailable'));
        }
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const handlePickOsmResult = (place: IndianLocalityPlaceResult) => {
    // Selecting an explicit search result clears manual-override flags for area fields.
    manualFieldsRef.current.delete('locality');
    manualFieldsRef.current.delete('city');
    manualFieldsRef.current.delete('state');
    if (place.postalCode) manualFieldsRef.current.delete('postalCode');

    setOsmResults([]);
    setPinResults([]);
    setSuggestions([]);
    setError('');
    if (place.attributionText) setAttributionText(place.attributionText);

    const label = formatVerifiedLocationLabel({
      locality: place.locality,
      city: place.city,
      state: place.state,
      postalCode: place.postalCode,
    });
    suppressNextSearchRef.current = true;
    setSearchQuery(label || place.name);
    updateValue({
      ...valueRef.current,
      latitude: place.latitude,
      longitude: place.longitude,
      geohash: encodeGeohash(place.latitude, place.longitude, 7),
      locality: place.locality || place.name,
      city: place.city,
      state: place.state,
      postalCode: place.postalCode || valueRef.current.postalCode,
      eLoc: place.eLoc,
      placeId: place.eLoc || place.id,
      formattedAddress: place.formattedAddress || label,
      fullAddress:
        showStreetAddress || showDetailedAddressFields
          ? valueRef.current.fullAddress || place.formattedAddress || label
          : place.formattedAddress || label,
      localityVerified: true,
      locationSource: place.source,
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locSelectedNotice'));
  };

  const handlePickPinResult = async (p: IndianPinPlaceResult) => {
    manualFieldsRef.current.delete('locality');
    manualFieldsRef.current.delete('city');
    manualFieldsRef.current.delete('state');
    manualFieldsRef.current.delete('postalCode');

    setPinResults([]);
    setOsmResults([]);
    suppressNextSearchRef.current = true;
    setSearchQuery(`${p.locality}, ${p.city} ${p.postalCode}`);
    setError('');
    const reqId = ++revReqIdRef.current;

    const formatted = formatVerifiedLocationLabel({
      locality: p.locality,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
    });
    updateValue({
      ...valueRef.current,
      locality: p.locality,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
      latitude: undefined,
      longitude: undefined,
      geohash: undefined,
      eLoc: undefined,
      placeId: undefined,
      formattedAddress: formatted,
      fullAddress:
        showStreetAddress || showDetailedAddressFields
          ? valueRef.current.fullAddress || formatted
          : formatted,
      localityVerified: false,
      locationSource: 'MANUAL',
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locPinLoadedLocating'));

    const geoRes = await searchIndianLocalities(
      `${p.locality}, ${p.district}, ${p.state}, ${p.postalCode}`
    );
    if (reqId !== revReqIdRef.current) return;
    const match =
      geoRes.ok && geoRes.results.length > 0
        ? geoRes.results[0]
        : (await searchIndianLocalities(`${p.city}, ${p.state}`)).results[0];
    if (reqId !== revReqIdRef.current) return;

    if (match && isValidLatLng(match.latitude, match.longitude)) {
      if (match.attributionText) setAttributionText(match.attributionText);
      updateValue({
        ...valueRef.current,
        locality: p.locality,
        city: p.city,
        state: p.state,
        postalCode: p.postalCode,
        latitude: match.latitude,
        longitude: match.longitude,
        geohash: encodeGeohash(match.latitude, match.longitude, 7),
        eLoc: match.eLoc,
        localityVerified: true,
        locationSource: match.source,
        formattedAddress: formatted,
        fullAddress:
          showStreetAddress || showDetailedAddressFields
            ? valueRef.current.fullAddress || formatted
            : formatted,
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(tr(lang, 'locSelectedNotice'));
    } else {
      setNotice(tr(lang, 'locPinLoadedFineTune'));
    }
  };

  const handlePickSuggestion = async (s: MapplsPlaceSuggestion) => {
    manualFieldsRef.current.delete('locality');
    manualFieldsRef.current.delete('city');
    manualFieldsRef.current.delete('state');

    setSuggestions([]);
    suppressNextSearchRef.current = true;
    setSearchQuery(s.placeName || s.placeAddress);
    setError('');
    let lat = s.latitude;
    let lng = s.longitude;
    let place = s;

    if (!isValidLatLng(lat, lng) && s.eLoc) {
      setSearching(true);
      const det = await mapplsApi.getPlaceDetail(s.eLoc);
      setSearching(false);
      if (det.ok && det.data?.place) {
        place = { ...s, ...det.data.place };
        lat = place.latitude;
        lng = place.longitude;
      }
    }

    const validCoords = isValidLatLng(lat, lng);
    setAttributionText('Powered by Mappls');
    updateValue({
      ...valueRef.current,
      latitude: validCoords ? lat : undefined,
      longitude: validCoords ? lng : undefined,
      geohash: validCoords ? encodeGeohash(lat!, lng!, 7) : undefined,
      formattedAddress: place.placeAddress || place.placeName,
      fullAddress: place.placeAddress || place.placeName,
      locality: place.locality || place.placeName || valueRef.current.locality,
      city: place.city || valueRef.current.city,
      state: place.state || valueRef.current.state,
      postalCode: place.postalCode || valueRef.current.postalCode,
      eLoc: place.eLoc || undefined,
      placeId: place.placeId || place.eLoc || undefined,
      localityVerified: validCoords,
      locationSource: 'MAPPLS',
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locSelectedNotice'));
  };

  const handleTextSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) return;
    const reqId = ++searchReqIdRef.current;
    setError('');
    setNotice('');

    const pin = extractIndianPin(q);
    if (pin || isValidIndianPin(q)) {
      setSearching(true);
      setSuggestions([]);
      setOsmResults([]);
      const pinCode = pin || q;
      const pinRes = await lookupIndianPinCode(pinCode);
      if (reqId !== searchReqIdRef.current) return;
      setSearching(false);
      if (pinRes.ok && pinRes.results.length > 0) {
        setPinResults(pinRes.results);
        setNotice(tf(lang, 'locPinLookupSuccess', { pin: pinCode }));
      } else if (pinRes.code === 'PIN_NOT_FOUND') {
        setPinResults([]);
        setError(tf(lang, 'locPinLookupNotFound', { pin: pinCode }));
      } else {
        setPinResults([]);
        setError(pinRes.error || tr(lang, 'locPinLookupFailed'));
      }
      return;
    }

    setSearching(true);
    setPinResults([]);
    const locRes = await searchIndianLocalities(q);
    if (reqId !== searchReqIdRef.current) return;
    setSearching(false);
    if (locRes.ok && locRes.results.length > 0) {
      setOsmResults(locRes.results);
      setSuggestions([]);
      setAttributionText(locRes.results[0]?.attributionText || '');
      return;
    }
    if (locRes.ok && locRes.results.length === 0) {
      setOsmResults([]);
      setSuggestions([]);
      setNotice(tr(lang, 'locNoPlacesFound'));
    } else {
      setError(
        locRes.error ||
          'Locality search is temporarily unavailable. You can enter your locality and address manually below.'
      );
    }
  };

  const summaryLabel = formatVerifiedLocationLabel(value);
  const canConfirm = isStructuredLocationValid(value);

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <h3 className="font-display text-sm font-bold text-[var(--ink)]">
            {title || tr(lang, 'locTitle')}
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <VoiceInstructionButton
            lang={lang}
            fieldId="locationSearch"
            onNotice={(msg) => setNotice(msg || '')}
          />
          <button
            type="button"
            disabled={gpsLoading}
            onClick={handleDetectGps}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] disabled:opacity-60 cursor-pointer"
          >
            {gpsLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Crosshair className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
            )}
            <span>{gpsLoading ? tr(lang, 'locDetectingGps') : tr(lang, 'locUseGps')}</span>
          </button>
        </div>
      </div>

      {/* Search bar with Voice Input + PIN lookup + Mappls/OSM fallback */}
      <div className="relative">
        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <div className="relative flex min-w-0 flex-1 items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleTextSearchSubmit();
                  }
                }}
                placeholder="Search locality (e.g. Karanjade, Panvel) or 6-digit PIN"
                aria-label={tr(lang, 'locSearchPlaceholder')}
                className="min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] ps-9 pe-3 text-sm text-[var(--ink)] focus:border-[var(--brand)]"
              />
            </div>
            <SpeechInputButton
              lang={lang}
              fieldId="locationSearch"
              currentValue={searchQuery}
              onValueChange={setSearchQuery}
              onNotice={(msg) => setNotice(msg || '')}
            />
          </div>
          <button
            type="button"
            disabled={searching}
            onClick={() => void handleTextSearchSubmit()}
            className="min-h-[42px] shrink-0 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
          >
            {searching ? tr(lang, 'searching') : tr(lang, 'locSearchBtn')}
          </button>
        </div>

        {(osmResults.length > 0 || pinResults.length > 0 || suggestions.length > 0) && (
          <ul
            role="listbox"
            data-testid="location-suggestions-list"
            aria-label={tr(lang, 'locSelectSuggestionHint')}
            className="absolute inset-x-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--surface-elevated)] shadow-lg"
          >
            {osmResults.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  onClick={() => handlePickOsmResult(place)}
                  className="w-full border-b border-[var(--line)] px-3.5 py-2.5 text-start text-xs last:border-b-0 hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <p className="font-semibold text-[var(--ink)]">{place.name}</p>
                  <p className="text-[var(--muted)]">{place.formattedAddress}</p>
                  <span className="font-mono-data text-[10px] text-[var(--brand)]">
                    {place.city}
                    {place.state ? `, ${place.state}` : ''}
                    {place.postalCode ? ` · ${place.postalCode}` : ''}
                  </span>
                </button>
              </li>
            ))}
            {pinResults.map((p, idx) => (
              <li key={`pin-${p.postalCode}-${p.name}-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handlePickPinResult(p)}
                  className="w-full border-b border-[var(--line)] px-3.5 py-2.5 text-start text-xs last:border-b-0 hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <p className="font-semibold text-[var(--ink)]">{p.locality}</p>
                  <p className="text-[var(--muted)]">
                    {p.city}, {p.district}, {p.state} — {p.postalCode}
                  </p>
                  <span className="text-[10px] font-medium text-[var(--brand)]">
                    {tr(lang, 'locIndiaPostBadge')}
                  </span>
                </button>
              </li>
            ))}
            {suggestions.map((s, idx) => (
              <li key={`${s.eLoc || s.placeName}-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handlePickSuggestion(s)}
                  className="w-full border-b border-[var(--line)] px-3.5 py-2.5 text-start text-xs last:border-b-0 hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <p className="font-semibold text-[var(--ink)]">{s.placeName || s.locality}</p>
                  <p className="text-[var(--muted)]">{s.placeAddress}</p>
                  {s.eLoc && (
                    <span className="font-mono-data text-[10px] text-[var(--brand)]">
                      Place ref: {s.eLoc}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <div
          className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-ink)]"
          role="alert"
        >
          <p className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
          {searchQuery.trim().length >= 2 && (
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current/25 px-2 py-1 font-semibold hover:bg-white/40 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>{tr(lang, 'locRetryBtn')}</span>
            </button>
          )}
        </div>
      )}

      {!consistency.consistent && (
        <p
          className="flex items-start gap-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-ink)]"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{consistency.warnings[0]}</span>
        </p>
      )}

      {notice && !error && (
        <p className="text-xs text-[var(--muted)]" role="status">
          {revLoading && <Loader2 className="me-1 inline h-3 w-3 animate-spin" aria-hidden="true" />}
          {notice}
        </p>
      )}

      {/* Interactive India map with click & draggable approximate area pin */}
      <MapplsMapCanvas
        center={mapCenter}
        zoom={hasCoords ? 14 : 5}
        heightClass={mapHeightClass}
        ariaLabel={title || tr(lang, 'locTitle')}
        headerLeft={
          hasCoords
            ? hideExactCoords
              ? summaryLabel || tr(lang, 'locApproxOnlyNote')
              : `${summaryLabel ? `${summaryLabel} · ` : ''}${value.localityVerified ? tr(lang, 'locPinManualPreserved') : tr(lang, 'locApproxOnlyNote')}`
            : tr(lang, 'locClickMapHint')
        }
        headerRight={
          cappedRadius
            ? tf(lang, 'locRadiusLabel', { km: cappedRadius })
            : tr(lang, 'locDragAdjust')
        }
        markers={
          hasCoords
            ? [
                {
                  id: 'selected_pin',
                  lat: value.latitude!,
                  lng: value.longitude!,
                  label: value.locality || tr(lang, 'locTitle'),
                  sublabel: showDetailedAddressFields
                    ? tr(lang, 'locApproxOnlyNote')
                    : value.formattedAddress || value.fullAddress,
                  eLoc: value.eLoc,
                  draggable: true,
                },
              ]
            : []
        }
        circle={
          hasCoords && cappedRadius
            ? { lat: value.latitude!, lng: value.longitude!, radiusMeters: cappedRadius * 1000 }
            : null
        }
        onMapClick={(lat, lng) => void reverseGeocodeCoords(lat, lng)}
        onMarkerDragEnd={(_id, lat, lng) => void reverseGeocodeCoords(lat, lng)}
        showStyleSelector
      />

      {showAddressFields && (
        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
          <label className="block min-w-0 text-xs">
            <span className="font-medium text-[var(--ink)]">
              {tr(lang, 'locLocalityLabel')}
              {showDetailedAddressFields && <span className="text-[var(--danger-ink)]"> *</span>}
            </span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.locality}
                onChange={(e) => handleManualLocationField('locality', e.target.value)}
                placeholder="e.g. Karanjade, Panvel"
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.locality}
                onValueChange={(next) => handleManualLocationField('locality', next)}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">
              {tr(lang, 'locCityLabel')}
              {showDetailedAddressFields && <span className="text-[var(--danger-ink)]"> *</span>}
            </span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.city || ''}
                onChange={(e) => handleManualLocationField('city', e.target.value)}
                placeholder={tr(lang, 'locCityPlaceholder')}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.city || ''}
                onValueChange={(next) => handleManualLocationField('city', next)}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">
              {tr(lang, 'locStateLabel')}
              {showDetailedAddressFields && <span className="text-[var(--danger-ink)]"> *</span>}
            </span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.state || ''}
                onChange={(e) => handleManualLocationField('state', e.target.value)}
                placeholder={tr(lang, 'locStatePlaceholder')}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.state || ''}
                onValueChange={(next) => handleManualLocationField('state', next)}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">
              {tr(lang, 'locPinLabel')}
              {showDetailedAddressFields && <span className="text-[var(--danger-ink)]"> *</span>}
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={value.postalCode || ''}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                handleManualLocationField('postalCode', digits);
                if (isValidIndianPin(digits)) {
                  setSearchQuery(digits);
                }
              }}
              placeholder="6-digit PIN code"
              className="font-mono-data mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
            />
          </label>

          {showDetailedAddressFields && (
            <>
              <div className="sm:col-span-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--muted)]">
                <p className="flex items-start gap-2">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <span>
                    {tr(lang, 'addrPrivacyNotice')}
                  </span>
                </p>
              </div>
              <label className="block text-xs">
                <span className="font-medium text-[var(--ink)]">
                  {tr(lang, 'addrBuildingLabel')} <span className="text-[var(--danger-ink)]">*</span>
                </span>
                <input
                  type="text"
                  value={value.buildingNumber || ''}
                  onChange={(e) => updateValue({ ...value, buildingNumber: e.target.value })}
                  placeholder="e.g. Flat 302, Sai Residency"
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block text-xs">
                <span className="font-medium text-[var(--ink)]">
                  {tr(lang, 'addrStreetLabel')} <span className="text-[var(--danger-ink)]">*</span>
                </span>
                <input
                  type="text"
                  value={value.streetRoad || ''}
                  onChange={(e) => updateValue({ ...value, streetRoad: e.target.value })}
                  placeholder="e.g. Sector 4 Main Road"
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block text-xs sm:col-span-2">
                <span className="font-medium text-[var(--ink)]">
                  {tr(lang, 'addrLandmarkLabel')} <span className="text-[var(--danger-ink)]">*</span>
                </span>
                <input
                  type="text"
                  value={value.landmark || ''}
                  onChange={(e) => updateValue({ ...value, landmark: e.target.value })}
                  placeholder="e.g. Near Karanjade Bus Stop"
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
            </>
          )}

          {(showStreetAddress || showDetailedAddressFields) && (
            <label className="block text-xs sm:col-span-2">
              <span className="font-medium text-[var(--ink)]">
                {showDetailedAddressFields ? (
                  <>
                    {tr(lang, 'addrCompleteLabel')} <span className="text-[var(--danger-ink)]">*</span>
                  </>
                ) : (
                  tr(lang, 'locFullAddressLabel')
                )}
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="text"
                  value={
                    value.completeAddress ?? value.fullAddress ?? value.formattedAddress ?? ''
                  }
                  onChange={(e) => {
                    manualFieldsRef.current.add('completeAddress');
                    updateValue({
                      ...value,
                      completeAddress: e.target.value,
                      fullAddress: e.target.value,
                      formattedAddress: e.target.value,
                    });
                  }}
                  placeholder={tr(lang, 'locFullAddressPlaceholder')}
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
                <SpeechInputButton
                  lang={lang}
                  fieldId="locationSearch"
                  currentValue={
                    value.completeAddress ?? value.fullAddress ?? value.formattedAddress ?? ''
                  }
                  onValueChange={(next) => {
                    manualFieldsRef.current.add('completeAddress');
                    updateValue({
                      ...value,
                      completeAddress: next,
                      fullAddress: next,
                      formattedAddress: next,
                    });
                  }}
                  onNotice={(msg) => setNotice(msg || '')}
                />
              </div>
            </label>
          )}
        </div>
      )}

      {showConfirmButton && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
          <p className="min-w-0 truncate text-xs text-[var(--muted)]">
            {summaryLabel ||
              (osmResults.length > 0 || pinResults.length > 0 || suggestions.length > 0
                ? tr(lang, 'locPickAboveOrMap')
                : tr(lang, 'locSearchPlaceholder'))}
          </p>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              setConfirmed(true);
              onConfirm?.(value);
            }}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{confirmed ? tr(lang, 'locConfirmedBadge') : tr(lang, 'locConfirmBtn')}</span>
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
        <span>{attributionText || (value.eLoc ? 'Powered by Mappls' : '')}</span>
        <span>
          {privacyNote ||
            (showDetailedAddressFields
              ? 'Only your approximate locality is used to find nearby professionals.'
              : tr(lang, 'locPrivacyDefault'))}
        </span>
      </div>
    </div>
  );
};

