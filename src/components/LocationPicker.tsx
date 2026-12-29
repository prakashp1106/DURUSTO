import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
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
import { DEFAULT_INDIA_CENTER, isValidLatLng } from '../lib/geo';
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
  showConfirmButton?: boolean;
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
  showConfirmButton = false,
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
  const valueRef = useRef(value);
  valueRef.current = value;
  const abortRef = useRef<AbortController | null>(null);
  const suppressNextSearchRef = useRef(false);

  const hasCoords = isValidLatLng(value.latitude, value.longitude);
  const mapCenter: [number, number] = hasCoords
    ? [value.latitude!, value.longitude!]
    : [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude];

  // Clear confirmation banner if user modifies address after confirming.
  const updateValue = (next: LocationPickerValue) => {
    setConfirmed(false);
    onChange(next);
  };

  // Debounced search:
  // - 6-digit Indian PIN -> official India Post API
  // - Locality/city text (e.g. "Panvel, Maharashtra") -> real OpenStreetMap Photon/Nominatim proxy
  //   (falls back cleanly to Mappls when authenticated & configured)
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
        if (ctrl.signal.aborted) return;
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
      const osmRes = await searchIndianLocalities(q, ctrl.signal);
      if (ctrl.signal.aborted) return;

      if (osmRes.ok && osmRes.results.length > 0) {
        setSearching(false);
        setOsmResults(osmRes.results);
        setSuggestions([]);
        setNotice('');
        return;
      }

      if (osmRes.code === 'HTTP_429') {
        setSearching(false);
        setOsmResults([]);
        setSuggestions([]);
        setError(osmRes.error || tr(lang, 'locTooManySearches'));
        return;
      }

      // Secondary: Mappls live autosuggest if user is authenticated & server configured
      const res = await mapplsApi.autosuggest(
        q,
        hasCoords ? { latitude: value.latitude!, longitude: value.longitude! } : null
      );
      if (ctrl.signal.aborted) return;
      setSearching(false);
      if (res.ok && res.data?.results && res.data.results.length > 0) {
        setOsmResults([]);
        setSuggestions(res.data.results);
        setNotice('');
      } else {
        setOsmResults([]);
        setSuggestions([]);
        if (osmRes.ok && osmRes.results.length === 0) {
          setNotice(tr(lang, 'locNoPlacesFound'));
        } else if (!osmRes.ok && osmRes.code !== 'ABORTED') {
          setError(osmRes.error || tr(lang, 'locNoPlacesFound'));
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, searchQuery]);

  const reverseGeocodeCoords = async (lat: number, lng: number, labelPrefix?: string) => {
    setRevLoading(true);
    setError('');
    setNotice(labelPrefix || tr(lang, 'locLookingUpDetails'));

    // Primary: works for registering guests and authenticated users alike
    const osmRev = await reverseGeocodeIndianCoords(lat, lng);
    if (osmRev.ok && osmRev.result) {
      setRevLoading(false);
      const latest = valueRef.current;
      updateValue({
        ...latest,
        latitude: lat,
        longitude: lng,
        formattedAddress: osmRev.result.formattedAddress || latest.formattedAddress,
        fullAddress: osmRev.result.formattedAddress || latest.fullAddress,
        locality: osmRev.result.locality || latest.locality || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        city: osmRev.result.city || latest.city,
        state: osmRev.result.state || latest.state,
        postalCode: osmRev.result.postalCode || latest.postalCode,
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(tr(lang, 'locSelectedNotice'));
      return;
    }

    // Secondary: Mappls reverse geocode if authenticated & configured
    const res = await mapplsApi.reverseGeocode(lat, lng);
    setRevLoading(false);

    const latest = valueRef.current;
    if (res.ok && res.data) {
      updateValue({
        ...latest,
        latitude: lat,
        longitude: lng,
        formattedAddress: res.data.formattedAddress || latest.formattedAddress,
        fullAddress: res.data.formattedAddress || latest.fullAddress,
        locality: res.data.locality || latest.locality || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        city: res.data.city || latest.city,
        state: res.data.state || latest.state,
        postalCode: res.data.postalCode || latest.postalCode,
        eLoc: res.data.eLoc || latest.eLoc,
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(tr(lang, 'locSelectedNotice'));
    } else {
      // Keep real user-selected coordinates honestly without fabricating an address.
      updateValue({
        ...latest,
        latitude: lat,
        longitude: lng,
        locality: latest.locality || tr(lang, 'locPinnedOnMap'),
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(tr(lang, 'locPinSavedReview'));
    }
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
    setOsmResults([]);
    setPinResults([]);
    setSuggestions([]);
    setError('');
    const label = formatVerifiedLocationLabel({
      locality: place.locality,
      city: place.city,
      state: place.state,
      postalCode: place.postalCode,
    });
    suppressNextSearchRef.current = true;
    setSearchQuery(label || place.name);
    updateValue({
      ...value,
      latitude: place.latitude,
      longitude: place.longitude,
      locality: place.locality || place.name,
      city: place.city,
      state: place.state,
      postalCode: place.postalCode || value.postalCode,
      formattedAddress: place.formattedAddress || label,
      fullAddress: showStreetAddress
        ? value.fullAddress || place.formattedAddress || label
        : place.formattedAddress || label,
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locSelectedNotice'));
  };

  const handlePickPinResult = async (p: IndianPinPlaceResult) => {
    setPinResults([]);
    setOsmResults([]);
    suppressNextSearchRef.current = true;
    setSearchQuery(`${p.locality}, ${p.city} ${p.postalCode}`);
    setError('');
    const formatted = formatVerifiedLocationLabel({
      locality: p.locality,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
    });
    const baseNext: LocationPickerValue = {
      ...value,
      locality: p.locality,
      city: p.city,
      state: p.state,
      postalCode: p.postalCode,
      formattedAddress: formatted,
      fullAddress: showStreetAddress ? value.fullAddress || formatted : formatted,
      locationUpdatedAt: new Date().toISOString(),
    };
    updateValue(baseNext);
    setNotice(tr(lang, 'locPinLoadedLocating'));

    // Attempt real geocoding for the picked PIN locality so the map pin lands accurately
    const geoRes = await searchIndianLocalities(`${p.locality}, ${p.district}, ${p.state}, ${p.postalCode}`);
    const match =
      geoRes.ok && geoRes.results.length > 0
        ? geoRes.results[0]
        : (await searchIndianLocalities(`${p.city}, ${p.state}`)).results[0];

    if (match && isValidLatLng(match.latitude, match.longitude)) {
      updateValue({
        ...valueRef.current,
        locality: p.locality,
        city: p.city,
        state: p.state,
        postalCode: p.postalCode,
        latitude: match.latitude,
        longitude: match.longitude,
        formattedAddress: formatted,
        fullAddress: showStreetAddress ? valueRef.current.fullAddress || formatted : formatted,
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(tr(lang, 'locSelectedNotice'));
    } else {
      setNotice(tr(lang, 'locPinLoadedFineTune'));
    }
  };

  const handlePickSuggestion = async (s: MapplsPlaceSuggestion) => {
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
    if (!isValidLatLng(lat, lng) && (s.placeAddress || s.placeName)) {
      setSearching(true);
      const geo = await mapplsApi.geocode(s.placeAddress || s.placeName);
      setSearching(false);
      const first = geo.data?.results?.[0];
      if (first && isValidLatLng(first.latitude, first.longitude)) {
        lat = first.latitude;
        lng = first.longitude;
        place = { ...place, ...first };
      }
    }

    updateValue({
      ...value,
      latitude: isValidLatLng(lat, lng) ? lat : value.latitude,
      longitude: isValidLatLng(lat, lng) ? lng : value.longitude,
      formattedAddress: place.placeAddress || place.placeName,
      fullAddress: place.placeAddress || place.placeName,
      locality: place.locality || place.placeName || value.locality,
      city: place.city || value.city,
      state: place.state || value.state,
      postalCode: place.postalCode || value.postalCode,
      eLoc: place.eLoc || value.eLoc,
      placeId: place.placeId || place.eLoc || value.placeId,
      locationUpdatedAt: new Date().toISOString(),
    });
    setNotice(tr(lang, 'locSelectedNotice'));
  };

  const handleTextSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) return;
    setError('');
    setNotice('');

    const pin = extractIndianPin(q);
    if (pin || isValidIndianPin(q)) {
      setSearching(true);
      setSuggestions([]);
      setOsmResults([]);
      const pinCode = pin || q;
      const pinRes = await lookupIndianPinCode(pinCode);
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
    const osmRes = await searchIndianLocalities(q);
    if (osmRes.ok && osmRes.results.length > 0) {
      setSearching(false);
      setOsmResults(osmRes.results);
      setSuggestions([]);
      return;
    }

    const res = await mapplsApi.textSearch(
      q,
      hasCoords ? { latitude: value.latitude!, longitude: value.longitude! } : null
    );
    setSearching(false);
    if (res.ok && res.data?.results?.length) {
      setOsmResults([]);
      setSuggestions(res.data.results);
    } else if (osmRes.ok && osmRes.results.length === 0) {
      setOsmResults([]);
      setSuggestions([]);
      setNotice(tr(lang, 'locNoPlacesFound'));
    } else {
      setError(osmRes.error || res.error || tr(lang, 'locNoPlacesFound'));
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
          <VoiceInstructionButton lang={lang} fieldId="locationSearch" onNotice={(msg) => setNotice(msg || '')} />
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

      {/* Search bar with Voice Input + PIN lookup + Mappls */}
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
                placeholder={tr(lang, 'locSearchPlaceholder')}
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
                    {place.city}{place.state ? `, ${place.state}` : ''}{place.postalCode ? ` · ${place.postalCode}` : ''}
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
                      eLoc: {s.eLoc}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p
          className="flex items-start gap-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-ink)]"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      {notice && !error && (
        <p className="text-xs text-[var(--muted)]" role="status">
          {revLoading && <Loader2 className="me-1 inline h-3 w-3 animate-spin" aria-hidden="true" />}
          {notice}
        </p>
      )}

      {/* Interactive India map with click & draggable pin */}
      <MapplsMapCanvas
        center={mapCenter}
        zoom={hasCoords ? 15 : 5}
        heightClass={mapHeightClass}
        ariaLabel={title || tr(lang, 'locTitle')}
        headerLeft={
          hasCoords
            ? tf(lang, 'locPinSet', {
                lat: value.latitude!.toFixed(5),
                lng: value.longitude!.toFixed(5),
              })
            : tr(lang, 'locClickMapHint')
        }
        headerRight={
          radiusKm
            ? tf(lang, 'locRadiusLabel', { km: radiusKm })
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
                  sublabel: value.formattedAddress || value.fullAddress,
                  eLoc: value.eLoc,
                  draggable: true,
                },
              ]
            : []
        }
        circle={
          hasCoords && radiusKm
            ? { lat: value.latitude!, lng: value.longitude!, radiusMeters: radiusKm * 1000 }
            : null
        }
        onMapClick={(lat, lng) => void reverseGeocodeCoords(lat, lng)}
        onMarkerDragEnd={(_id, lat, lng) => void reverseGeocodeCoords(lat, lng)}
        showStyleSelector
      />

      {showAddressFields && (
        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
          <label className="block min-w-0 text-xs">
            <span className="font-medium text-[var(--ink)]">{tr(lang, 'locLocalityLabel')}</span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.locality}
                onChange={(e) => updateValue({ ...value, locality: e.target.value })}
                placeholder={tr(lang, 'locLocalityPlaceholder')}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.locality}
                onValueChange={(next) => updateValue({ ...value, locality: next })}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">{tr(lang, 'locCityLabel')}</span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.city || ''}
                onChange={(e) => updateValue({ ...value, city: e.target.value })}
                placeholder={tr(lang, 'locCityPlaceholder')}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.city || ''}
                onValueChange={(next) => updateValue({ ...value, city: next })}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">{tr(lang, 'locStateLabel')}</span>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                value={value.state || ''}
                onChange={(e) => updateValue({ ...value, state: e.target.value })}
                placeholder={tr(lang, 'locStatePlaceholder')}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              />
              <SpeechInputButton
                lang={lang}
                fieldId="locationSearch"
                currentValue={value.state || ''}
                onValueChange={(next) => updateValue({ ...value, state: next })}
                onNotice={(msg) => setNotice(msg || '')}
              />
            </div>
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">{tr(lang, 'locPinLabel')}</span>
            <input
              type="text"
              inputMode="numeric"
              value={value.postalCode || ''}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                updateValue({ ...value, postalCode: digits });
                if (isValidIndianPin(digits)) {
                  setSearchQuery(digits);
                }
              }}
              placeholder={tr(lang, 'locPinPlaceholder')}
              className="font-mono-data mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
            />
          </label>
          {showStreetAddress && (
            <label className="block text-xs sm:col-span-2">
              <span className="font-medium text-[var(--ink)]">
                {tr(lang, 'locFullAddressLabel')}
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="text"
                  value={value.fullAddress ?? value.formattedAddress ?? ''}
                  onChange={(e) =>
                    updateValue({
                      ...value,
                      fullAddress: e.target.value,
                      formattedAddress: e.target.value,
                    })
                  }
                  placeholder={tr(lang, 'locFullAddressPlaceholder')}
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                />
                <SpeechInputButton
                  lang={lang}
                  fieldId="locationSearch"
                  currentValue={value.fullAddress ?? value.formattedAddress ?? ''}
                  onValueChange={(next) =>
                    updateValue({
                      ...value,
                      fullAddress: next,
                      formattedAddress: next,
                    })
                  }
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
        <span>{value.eLoc ? `Mappls eLoc: ${value.eLoc}` : ''}</span>
        <span>{privacyNote || tr(lang, 'locPrivacyDefault')}</span>
      </div>
    </div>
  );
};
