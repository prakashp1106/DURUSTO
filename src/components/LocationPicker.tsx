import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin, Search, AlertCircle } from 'lucide-react';
import { mapplsApi, type MapplsPlaceSuggestion } from '../lib/mapplsClient';
import { DEFAULT_INDIA_CENTER, isValidLatLng } from '../lib/geo';
import type { StructuredLocation } from '../types';
import { MapplsMapCanvas } from './MapplsMapCanvas';

export interface LocationPickerValue extends StructuredLocation {
  fullAddress?: string;
}

interface LocationPickerProps {
  value: LocationPickerValue;
  onChange: (next: LocationPickerValue) => void;
  title?: string;
  radiusKm?: number;
  showAddressFields?: boolean;
  mapHeightClass?: string;
  privacyNote?: string;
}

export const LocationPicker: React.FC<LocationPickerProps> = ({
  value,
  onChange,
  title = 'Select location',
  radiusKm,
  showAddressFields = true,
  mapHeightClass = 'h-[240px]',
  privacyNote,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<MapplsPlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [revLoading, setRevLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const valueRef = useRef(value);
  valueRef.current = value;

  const hasCoords = isValidLatLng(value.latitude, value.longitude);
  const mapCenter: [number, number] = hasCoords
    ? [value.latitude!, value.longitude!]
    : [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude];

  // Debounced Autosuggest via backend Mappls proxy
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 3) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError('');
      const res = await mapplsApi.autosuggest(
        q,
        hasCoords ? { latitude: value.latitude!, longitude: value.longitude! } : null
      );
      setSearching(false);
      if (res.ok && res.data?.results) {
        setSuggestions(res.data.results);
      } else {
        setSuggestions([]);
        if (res.code === 'MAPPLS_NOT_CONFIGURED') {
          setNotice('Mappls server credentials not configured — you can still pick on the map or enter your address manually below.');
        } else if (res.error) {
          setError(res.error);
        }
      }
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const reverseGeocodeCoords = async (lat: number, lng: number, labelPrefix?: string) => {
    setRevLoading(true);
    setError('');
    setNotice(labelPrefix || 'Coordinates selected. Looking up readable address...');
    const res = await mapplsApi.reverseGeocode(lat, lng);
    setRevLoading(false);

    const latest = valueRef.current;
    if (res.ok && res.data) {
      onChange({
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
      setNotice('Address updated from Mappls Reverse Geocode.');
    } else {
      // Keep valid coordinates honestly even if reverse geocode backend isn't configured
      onChange({
        ...latest,
        latitude: lat,
        longitude: lng,
        locality: latest.locality || 'Selected on map',
        locationUpdatedAt: new Date().toISOString(),
      });
      setNotice(
        res.code === 'MAPPLS_NOT_CONFIGURED'
          ? 'Coordinates pinned. Mappls reverse geocoding is not configured on the server — please type locality/address details manually.'
          : 'Coordinates pinned, but address lookup failed. You can edit address fields manually.'
      );
    }
  };

  const handleDetectGps = () => {
    setError('');
    setNotice('');
    if (!('geolocation' in navigator)) {
      setError('Geolocation is not supported in this browser. Search or pick manually instead.');
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!isValidLatLng(lat, lng)) {
          setError('Received invalid GPS coordinates.');
          return;
        }
        reverseGeocodeCoords(lat, lng, 'GPS location detected. Fetching address details...');
      },
      (geoErr) => {
        setGpsLoading(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError('Location permission denied. Manual search and map pin selection remain available.');
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setError('GPS location is currently unavailable. Please search or click on the map.');
        } else if (geoErr.code === geoErr.TIMEOUT) {
          setError('Location detection timed out. Please try again or enter your locality manually.');
        } else {
          setError('Unable to detect your location. Please enter it manually.');
        }
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const handlePickSuggestion = async (s: MapplsPlaceSuggestion) => {
    setSuggestions([]);
    setSearchQuery(s.placeName || s.placeAddress);
    setError('');
    let lat = s.latitude;
    let lng = s.longitude;
    let place = s;

    // Fetch Place Detail / Geocode if coordinates weren't included in autosuggest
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

    onChange({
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
    setNotice(place.eLoc ? `Selected location (eLoc: ${place.eLoc}). Drag the pin to fine-tune.` : 'Location selected. Drag the pin to fine-tune.');
  };

  const handleTextSearchSubmit = async () => {
    const q = searchQuery.trim();
    if (q.length < 3) return;
    setSearching(true);
    setError('');
    const res = await mapplsApi.textSearch(
      q,
      hasCoords ? { latitude: value.latitude!, longitude: value.longitude! } : null
    );
    setSearching(false);
    if (res.ok && res.data?.results?.length) {
      setSuggestions(res.data.results);
    } else if (res.code === 'MAPPLS_NOT_CONFIGURED') {
      setNotice('Mappls search is not configured on the server. Click the map or type your address manually below.');
    } else {
      setError(res.error || 'No matching places found.');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
          <h3 className="font-display text-sm font-bold text-[var(--ink)]">{title}</h3>
        </div>
        <button
          type="button"
          disabled={gpsLoading}
          onClick={handleDetectGps}
          className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] disabled:opacity-60 cursor-pointer"
        >
          {gpsLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crosshair className="h-3.5 w-3.5 text-[var(--brand)]" />}
          <span>{gpsLoading ? 'Detecting…' : 'Use current GPS'}</span>
        </button>
      </div>

      {/* Autosuggest + Text Search */}
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleTextSearchSubmit();
                }
              }}
              placeholder="Search address, locality, landmark, or PIN code…"
              aria-label="Search location"
              className="min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--ink)] focus:border-[var(--brand)]"
            />
          </div>
          <button
            type="button"
            disabled={searching}
            onClick={handleTextSearchSubmit}
            className="min-h-[42px] rounded-xl border border-[var(--line)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--brand)] cursor-pointer"
          >
            {searching ? 'Searching…' : 'Search'}
          </button>
        </div>

        {suggestions.length > 0 && (
          <ul
            role="listbox"
            className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--surface)] shadow-lg"
          >
            {suggestions.map((s, idx) => (
              <li key={`${s.eLoc || s.placeName}-${idx}`}>
                <button
                  type="button"
                  onClick={() => handlePickSuggestion(s)}
                  className="w-full border-b border-[var(--line)] px-3.5 py-2.5 text-left text-xs last:border-b-0 hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <p className="font-semibold text-[var(--ink)]">{s.placeName || s.locality}</p>
                  <p className="text-[var(--muted)]">{s.placeAddress}</p>
                  {s.eLoc && <span className="font-mono-data text-[10px] text-[var(--brand)]">eLoc: {s.eLoc}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-ink)]" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}
      {notice && !error && (
        <p className="text-xs text-[var(--muted)]">
          {revLoading && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
          {notice}
        </p>
      )}

      {/* Interactive map with click & draggable pin */}
      <MapplsMapCanvas
        center={mapCenter}
        zoom={hasCoords ? 15 : 12}
        heightClass={mapHeightClass}
        ariaLabel="Location selector map"
        headerLeft={hasCoords ? `Pin: ${value.latitude!.toFixed(5)}, ${value.longitude!.toFixed(5)}` : 'Click map to set pin'}
        headerRight={radiusKm ? `Coverage radius: ${radiusKm} km` : 'Drag marker to adjust'}
        markers={
          hasCoords
            ? [
                {
                  id: 'selected_pin',
                  lat: value.latitude!,
                  lng: value.longitude!,
                  label: value.locality || 'Selected location',
                  sublabel: value.formattedAddress || value.fullAddress,
                  eLoc: value.eLoc,
                  draggable: true,
                },
              ]
            : []
        }
        circle={hasCoords && radiusKm ? { lat: value.latitude!, lng: value.longitude!, radiusMeters: radiusKm * 1000 } : null}
        onMapClick={(lat, lng) => reverseGeocodeCoords(lat, lng)}
        onMarkerDragEnd={(_id, lat, lng) => reverseGeocodeCoords(lat, lng)}
        showStyleSelector
      />

      {showAddressFields && (
        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">Locality / Area</span>
            <input
              type="text"
              value={value.locality}
              onChange={(e) => onChange({ ...value, locality: e.target.value })}
              placeholder="e.g. Indiranagar"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">City</span>
            <input
              type="text"
              value={value.city || ''}
              onChange={(e) => onChange({ ...value, city: e.target.value })}
              placeholder="e.g. Bengaluru"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">State</span>
            <input
              type="text"
              value={value.state || ''}
              onChange={(e) => onChange({ ...value, state: e.target.value })}
              placeholder="e.g. Karnataka"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-[var(--ink)]">Postal Code (PIN)</span>
            <input
              type="text"
              value={value.postalCode || ''}
              onChange={(e) => onChange({ ...value, postalCode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
              placeholder="e.g. 560038"
              className="font-mono-data mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>
          <label className="block text-xs sm:col-span-2">
            <span className="font-medium text-[var(--ink)]">Full formatted street address</span>
            <input
              type="text"
              value={value.fullAddress ?? value.formattedAddress ?? ''}
              onChange={(e) => onChange({ ...value, fullAddress: e.target.value, formattedAddress: e.target.value })}
              placeholder="House/Flat, building, street, landmark"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 text-sm"
            />
          </label>
        </div>
      )}

      {(value.eLoc || privacyNote) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
          <span>{value.eLoc ? `Mappls eLoc: ${value.eLoc}` : ''}</span>
          <span>{privacyNote || 'Manual address entry is always available.'}</span>
        </div>
      )}
    </div>
  );
};
