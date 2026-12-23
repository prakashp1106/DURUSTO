import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { ProfessionalProfile } from '../types';

interface LocalityMapProps {
  professionals: ProfessionalProfile[];
  selectedIds: string[];
  onSelectPro: (uid: string) => void;
}

export const LocalityMap: React.FC<LocalityMapProps> = ({ professionals, selectedIds, onSelectPro }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [12.965, 77.636],
      zoom: 13,
      scrollWheelZoom: false,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const layer = markersLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;

    layer.clearLayers();
    const bounds: L.LatLngExpression[] = [];

    professionals.forEach((pro) => {
      const isSelected = selectedIds.includes(pro.uid);
      const marker = L.circleMarker([pro.lat, pro.lng], {
        radius: isSelected ? 11 : 8,
        fillColor: isSelected ? '#D99400' : pro.isEligible ? '#0F5C5A' : '#64748B',
        color: '#FFFFFF',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.92,
      });

      marker.bindPopup(
        `<div style="font-family:inherit;font-size:13px;line-height:1.4">
          <strong>${pro.displayName}</strong><br/>
          <span>${pro.locality} · ₹${pro.visitCharge} visit</span><br/>
          <span style="color:#4b6163">${pro.verificationStatus}${pro.isDemo ? ' (Sample)' : ''}</span>
        </div>`
      );
      marker.on('click', () => onSelectPro(pro.uid));
      marker.addTo(layer);
      bounds.push([pro.lat, pro.lng]);
    });

    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 14 });
    }
  }, [professionals, selectedIds, onSelectPro]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5 text-xs text-[var(--muted)]">
        <span>Approximate service area map (OpenStreetMap)</span>
        <span>Exact customer addresses stay private until confirmed</span>
      </div>
      <div ref={containerRef} className="h-[260px] w-full" aria-label="Service professionals approximate area map" />
    </div>
  );
};
