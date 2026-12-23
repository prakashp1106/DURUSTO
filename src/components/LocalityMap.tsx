import React from 'react';
import type { GeoCoordinates, ProfessionalProfile } from '../types';
import { MapplsMapCanvas, type MapMarkerItem } from './MapplsMapCanvas';

interface LocalityMapProps {
  professionals: ProfessionalProfile[];
  selectedIds: string[];
  onSelectPro: (uid: string) => void;
  customerLocation?: GeoCoordinates | null;
  routeCoordinates?: Array<[number, number]>;
  headerRight?: string;
}

export const LocalityMap: React.FC<LocalityMapProps> = ({
  professionals,
  selectedIds,
  onSelectPro,
  customerLocation = null,
  routeCoordinates = [],
  headerRight,
}) => {
  const markers: MapMarkerItem[] = professionals.map((pro) => {
    const isSelected = selectedIds.includes(pro.uid);
    return {
      id: pro.uid,
      lat: pro.lat,
      lng: pro.lng,
      label: pro.displayName,
      sublabel: `${pro.locality} · ₹${pro.visitCharge} visit · ${pro.verificationStatus}${pro.isDemo ? ' (Sample)' : ''}`,
      color: isSelected ? '#D99400' : pro.isEligible ? '#0F5C5A' : '#64748B',
      selected: isSelected,
      eLoc: pro.eLoc,
    };
  });

  if (customerLocation) {
    markers.push({
      id: '__customer_location__',
      lat: customerLocation.latitude,
      lng: customerLocation.longitude,
      label: 'Your approximate location',
      sublabel: 'Exact address remains private until confirmed',
      color: '#2563EB',
      selected: true,
    });
  }

  const center: [number, number] = customerLocation
    ? [customerLocation.latitude, customerLocation.longitude]
    : professionals[0]
    ? [professionals[0].lat, professionals[0].lng]
    : [12.965, 77.636];

  return (
    <MapplsMapCanvas
      center={center}
      zoom={13}
      heightClass="h-[280px]"
      ariaLabel="Service professionals approximate area map"
      headerLeft="Approximate service area discovery map"
      headerRight={headerRight || 'Exact customer addresses stay private until confirmed'}
      markers={markers}
      routeCoordinates={routeCoordinates}
      onMarkerClick={(id) => {
        if (id !== '__customer_location__') onSelectPro(id);
      }}
      showStyleSelector
    />
  );
};
