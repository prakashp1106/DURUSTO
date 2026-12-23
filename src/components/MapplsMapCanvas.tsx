import React, { useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import { getMapplsClientConfig, loadMapplsWebSdk } from '../lib/mapplsConfig';
import { mapplsApi, type MapplsStyleItem } from '../lib/mapplsClient';
import { DEFAULT_INDIA_CENTER, isValidLatLng } from '../lib/geo';

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  label: string;
  sublabel?: string;
  color?: string;
  selected?: boolean;
  eLoc?: string;
  draggable?: boolean;
}

export interface MapplsMapCanvasProps {
  center?: [number, number];
  zoom?: number;
  heightClass?: string;
  ariaLabel?: string;
  headerLeft?: string;
  headerRight?: string;
  markers?: MapMarkerItem[];
  circle?: { lat: number; lng: number; radiusMeters: number; color?: string } | null;
  routeCoordinates?: Array<[number, number]>;
  onMarkerClick?: (id: string) => void;
  onMapClick?: (lat: number, lng: number) => void;
  onMarkerDragEnd?: (id: string, lat: number, lng: number) => void;
  showStyleSelector?: boolean;
}

interface MapplsSdkInstance {
  remove?: () => void;
  setCenter?: (center: [number, number] | { lat: number; lng: number }) => void;
  setZoom?: (zoom: number) => void;
  on?: (event: string, handler: (e: { lngLat?: { lat: number; lng: number }; latlng?: { lat: number; lng: number } }) => void) => void;
  addListener?: (event: string, handler: (e: { lngLat?: { lat: number; lng: number } }) => void) => void;
  setStyle?: (styleName: string) => void;
  fitBounds?: (bounds: unknown, opts?: Record<string, unknown>) => void;
}

interface MapplsGlobal {
  Map: new (id: string, opts: Record<string, unknown>) => MapplsSdkInstance;
  Marker?: new (opts: Record<string, unknown>) => {
    remove?: () => void;
    addListener?: (ev: string, fn: () => void) => void;
    getPosition?: () => { lat: number; lng: number };
    setPosition?: (pos: { lat: number; lng: number }) => void;
  };
  Circle?: new (opts: Record<string, unknown>) => { remove?: () => void };
  Polyline?: new (opts: Record<string, unknown>) => { remove?: () => void };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const MapplsMapCanvas: React.FC<MapplsMapCanvasProps> = ({
  center = [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude],
  zoom = 13,
  heightClass = 'h-[260px]',
  ariaLabel = 'Interactive location map',
  headerLeft,
  headerRight,
  markers = [],
  circle = null,
  routeCoordinates = [],
  onMarkerClick,
  onMapClick,
  onMarkerDragEnd,
  showStyleSelector = false,
}) => {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const mapDomId = `durusto_map_${reactId}`;
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [engine, setEngine] = useState<'loading' | 'mappls' | 'leaflet_fallback'>('loading');
  const [fallbackNote, setFallbackNote] = useState('');
  const [styles, setStyles] = useState<MapplsStyleItem[]>([]);
  const [selectedStyle, setSelectedStyle] = useState('');

  // Leaflet refs (fallback when VITE_MAPPLS_STATIC_KEY is absent or SDK fails)
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletLayerRef = useRef<L.LayerGroup | null>(null);

  // Mappls JS SDK v3 refs
  const mapplsMapRef = useRef<MapplsSdkInstance | null>(null);
  const mapplsOverlaysRef = useRef<Array<{ remove?: () => void }>>([]);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  // Decide engine on mount
  useEffect(() => {
    let active = true;
    const cfg = getMapplsClientConfig();
    if (!cfg.isConfigured) {
      setEngine('leaflet_fallback');
      setFallbackNote('Mappls Web SDK key (VITE_MAPPLS_STATIC_KEY) not configured — showing OpenStreetMap fallback.');
      return;
    }

    loadMapplsWebSdk(10_000).then((ok) => {
      if (!active) return;
      if (ok) {
        setEngine('mappls');
        setFallbackNote('');
      } else {
        setEngine('leaflet_fallback');
        setFallbackNote('Mappls Web SDK failed to load — showing OpenStreetMap fallback.');
      }
    });

    return () => {
      active = false;
    };
  }, []);

  // Optional List Styles fetch when Mappls is active
  useEffect(() => {
    if (!showStyleSelector || engine !== 'mappls') return;
    let active = true;
    mapplsApi.getStyles().then((res) => {
      if (active && res.ok && res.data?.styles?.length) {
        setStyles(res.data.styles);
      }
    });
    return () => {
      active = false;
    };
  }, [showStyleSelector, engine]);

  // Initialize Mappls Vector/Raster Map SDK v3.0
  useEffect(() => {
    if (engine !== 'mappls' || !containerRef.current || mapplsMapRef.current) return;
    const win = window as unknown as { mappls?: MapplsGlobal };
    if (!win.mappls?.Map) {
      setEngine('leaflet_fallback');
      setFallbackNote('Mappls Map constructor unavailable — showing OpenStreetMap fallback.');
      return;
    }

    try {
      const safeCenter = isValidLatLng(center[0], center[1])
        ? center
        : [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude];
      const map = new win.mappls.Map(mapDomId, {
        center: { lat: safeCenter[0], lng: safeCenter[1] },
        zoom,
        zoomControl: true,
        location: false,
      });
      mapplsMapRef.current = map;

      const handleClick = (ev: { lngLat?: { lat: number; lng: number }; latlng?: { lat: number; lng: number } }) => {
        const pt = ev?.lngLat || ev?.latlng;
        if (pt && isValidLatLng(pt.lat, pt.lng) && onMapClickRef.current) {
          onMapClickRef.current(pt.lat, pt.lng);
        }
      };
      if (typeof map.on === 'function') map.on('click', handleClick);
      else if (typeof map.addListener === 'function') map.addListener('click', handleClick);
    } catch {
      setEngine('leaflet_fallback');
      setFallbackNote('Mappls map initialization error — showing OpenStreetMap fallback.');
    }

    return () => {
      mapplsOverlaysRef.current.forEach((o) => o.remove?.());
      mapplsOverlaysRef.current = [];
      mapplsMapRef.current?.remove?.();
      mapplsMapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, mapDomId]);

  // Update Mappls overlays (markers, eLoc, circle, polyline)
  useEffect(() => {
    if (engine !== 'mappls' || !mapplsMapRef.current) return;
    const win = window as unknown as { mappls?: MapplsGlobal };
    const mappls = win.mappls;
    const map = mapplsMapRef.current;
    if (!mappls) return;

    mapplsOverlaysRef.current.forEach((o) => o.remove?.());
    mapplsOverlaysRef.current = [];

    if (circle && isValidLatLng(circle.lat, circle.lng) && mappls.Circle) {
      const c = new mappls.Circle({
        map,
        center: { lat: circle.lat, lng: circle.lng },
        radius: circle.radiusMeters,
        fillColor: circle.color || '#0F5C5A',
        fillOpacity: 0.14,
        strokeColor: circle.color || '#0F5C5A',
        strokeWeight: 2,
      });
      mapplsOverlaysRef.current.push(c);
    }

    if (routeCoordinates.length >= 2 && mappls.Polyline) {
      const line = new mappls.Polyline({
        map,
        path: routeCoordinates.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: '#0F5C5A',
        strokeWeight: 4,
        strokeOpacity: 0.9,
      });
      mapplsOverlaysRef.current.push(line);
    }

    if (mappls.Marker) {
      markers.forEach((m) => {
        if (!isValidLatLng(m.lat, m.lng)) return;
        const popupHtml = `<div style="font-family:inherit;font-size:12px;line-height:1.4"><strong>${escapeHtml(m.label)}</strong>${
          m.sublabel ? `<br/><span>${escapeHtml(m.sublabel)}</span>` : ''
        }${m.eLoc ? `<br/><span style="color:#4b6163">eLoc: ${escapeHtml(m.eLoc)}</span>` : ''}</div>`;

        const marker = new mappls.Marker!({
          map,
          position: m.eLoc ? m.eLoc : { lat: m.lat, lng: m.lng },
          draggable: Boolean(m.draggable),
          popupHtml,
          fitbounds: false,
        });
        if (onMarkerClick) {
          marker.addListener?.('click', () => onMarkerClick(m.id));
        }
        if (m.draggable && onMarkerDragEnd) {
          marker.addListener?.('dragend', () => {
            const pos = marker.getPosition?.();
            if (pos && isValidLatLng(pos.lat, pos.lng)) {
              onMarkerDragEnd(m.id, pos.lat, pos.lng);
            }
          });
        }
        mapplsOverlaysRef.current.push(marker);
      });
    }

    if (isValidLatLng(center[0], center[1])) {
      map.setCenter?.({ lat: center[0], lng: center[1] });
    }
  }, [engine, markers, circle, routeCoordinates, center, onMarkerClick, onMarkerDragEnd]);

  // Apply selected Mappls style
  useEffect(() => {
    if (engine === 'mappls' && selectedStyle && mapplsMapRef.current?.setStyle) {
      try {
        mapplsMapRef.current.setStyle(selectedStyle);
      } catch {
        // ignore unsupported style changes
      }
    }
  }, [engine, selectedStyle]);

  // Initialize Leaflet fallback map
  useEffect(() => {
    if (engine !== 'leaflet_fallback' || !containerRef.current || leafletMapRef.current) return;
    const safeCenter: [number, number] = isValidLatLng(center[0], center[1])
      ? center
      : [DEFAULT_INDIA_CENTER.latitude, DEFAULT_INDIA_CENTER.longitude];

    const map = L.map(containerRef.current, {
      center: safeCenter,
      zoom,
      scrollWheelZoom: false,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);
    leafletLayerRef.current = L.layerGroup().addTo(map);
    leafletMapRef.current = map;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (isValidLatLng(ev.latlng.lat, ev.latlng.lng) && onMapClickRef.current) {
        onMapClickRef.current(ev.latlng.lat, ev.latlng.lng);
      }
    });

    return () => {
      map.remove();
      leafletMapRef.current = null;
      leafletLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  // Update Leaflet fallback overlays
  useEffect(() => {
    if (engine !== 'leaflet_fallback') return;
    const layer = leafletLayerRef.current;
    const map = leafletMapRef.current;
    if (!layer || !map) return;

    layer.clearLayers();
    const bounds: L.LatLngExpression[] = [];

    if (circle && isValidLatLng(circle.lat, circle.lng)) {
      L.circle([circle.lat, circle.lng], {
        radius: circle.radiusMeters,
        color: circle.color || '#0F5C5A',
        fillColor: circle.color || '#0F5C5A',
        fillOpacity: 0.14,
        weight: 2,
      }).addTo(layer);
      bounds.push([circle.lat, circle.lng]);
    }

    if (routeCoordinates.length >= 2) {
      L.polyline(routeCoordinates, { color: '#0F5C5A', weight: 4, opacity: 0.9 }).addTo(layer);
      routeCoordinates.forEach((pt) => bounds.push(pt));
    }

    markers.forEach((m) => {
      if (!isValidLatLng(m.lat, m.lng)) return;
      const popupHtml = `<div style="font-family:inherit;font-size:12px;line-height:1.4"><strong>${escapeHtml(m.label)}</strong>${
        m.sublabel ? `<br/><span>${escapeHtml(m.sublabel)}</span>` : ''
      }${m.eLoc ? `<br/><span style="color:#4b6163">eLoc: ${escapeHtml(m.eLoc)}</span>` : ''}</div>`;

      if (m.draggable) {
        const pin = L.marker([m.lat, m.lng], { draggable: true });
        pin.bindPopup(popupHtml);
        pin.on('dragend', () => {
          const pos = pin.getLatLng();
          if (isValidLatLng(pos.lat, pos.lng) && onMarkerDragEnd) {
            onMarkerDragEnd(m.id, pos.lat, pos.lng);
          }
        });
        if (onMarkerClick) pin.on('click', () => onMarkerClick(m.id));
        pin.addTo(layer);
      } else {
        const cm = L.circleMarker([m.lat, m.lng], {
          radius: m.selected ? 11 : 8,
          fillColor: m.color || (m.selected ? '#D99400' : '#0F5C5A'),
          color: '#FFFFFF',
          weight: 2,
          opacity: 1,
          fillOpacity: 0.92,
        });
        cm.bindPopup(popupHtml);
        if (onMarkerClick) cm.on('click', () => onMarkerClick(m.id));
        cm.addTo(layer);
      }
      bounds.push([m.lat, m.lng]);
    });

    if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 15 });
    } else if (isValidLatLng(center[0], center[1])) {
      map.setView(center, Math.max(map.getZoom(), circle ? 11 : zoom));
    }
  }, [engine, markers, circle, routeCoordinates, center, zoom, onMarkerClick, onMarkerDragEnd]);

  const engineLabel = engine === 'mappls' ? 'Mappls Vector Map' : engine === 'loading' ? 'Loading map…' : 'OpenStreetMap fallback';

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2.5 text-xs text-[var(--muted)]">
        <span>{headerLeft || engineLabel}</span>
        <div className="flex items-center gap-2">
          {showStyleSelector && engine === 'mappls' && styles.length > 0 && (
            <select
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value)}
              aria-label="Select Mappls map style"
              className="rounded-md border border-[var(--line)] bg-[var(--bg)] px-2 py-0.5 text-[11px] text-[var(--ink)]"
            >
              <option value="">Default style</option>
              {styles.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
          <span>{headerRight || (engine === 'mappls' ? 'Powered by Mappls' : 'Exact addresses stay private until confirmed')}</span>
        </div>
      </div>

      {fallbackNote && (
        <div className="border-b border-[var(--line)] bg-[var(--amber-soft)] px-4 py-1.5 text-[11px] text-[var(--amber-ink)]">
          {fallbackNote}
        </div>
      )}

      <div
        id={mapDomId}
        ref={containerRef}
        className={`${heightClass} w-full bg-[var(--surface-subtle)]`}
        aria-label={ariaLabel}
      />
    </div>
  );
};
