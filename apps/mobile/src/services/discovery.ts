import { useInfiniteQuery } from '@tanstack/react-query';

import { api } from '@/services/api';

import type { ConnectorType, Vehicle } from './vehicles';

export type ChargerPowerType = 'AC' | 'DC' | 'AC_DC';
export type DistanceBand = 'UNDER_1_KM' | '1_3_KM' | '3_5_KM' | '5_10_KM' | 'OVER_10_KM';

export const DISTANCE_BAND_LABEL: Record<DistanceBand, string> = {
  UNDER_1_KM: 'Under 1 km',
  '1_3_KM': '1–3 km',
  '3_5_KM': '3–5 km',
  '5_10_KM': '5–10 km',
  OVER_10_KM: 'Over 10 km',
};

export interface NearbyCharger {
  id: string;
  title: string;
  locality: string;
  city: string;
  state: string;
  powerType: ChargerPowerType;
  pricePerKwhPaise: number;
  parkingFeePaise: number;
  parkingCapacity: number;
  emergencyEnabled: boolean;
  hostName: string | null;
  connectors: {
    type: ConnectorType;
    maxPowerKw: number | string;
    quantity: number;
  }[];
  distanceBand: DistanceBand;
  mapLatitude: number;
  mapLongitude: number;
}

export interface NearbyQuery {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  powerType?: ChargerPowerType;
  connectorType?: ConnectorType;
  vehicleId?: string;
  minPowerKw?: number;
  maxPricePerKwhPaise?: number;
  destination?: string;
  startsAt?: string;
  durationMinutes?: number;
  pageSize?: number;
}

export interface NearbyPage {
  page: number;
  pageSize: number;
  results: NearbyCharger[];
}

export const discoveryKey = ['discovery', 'nearby'] as const;

export function fetchNearbyChargers(
  query: NearbyQuery,
  page: number,
  signal?: AbortSignal,
) {
  return api.get<NearbyPage>('/discovery/chargers/nearby', {
    params: { ...query, page },
    signal,
  });
}

export function useNearbyChargers(query: NearbyQuery | null) {
  return useInfiniteQuery({
    queryKey: [...discoveryKey, query],
    enabled: query !== null,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => fetchNearbyChargers(query!, pageParam, signal),
    getNextPageParam: (lastPage) =>
      lastPage.results.length === lastPage.pageSize
        ? lastPage.page + 1
        : undefined,
  });
}

export function chargerSupportsVehicle(charger: NearbyCharger, vehicle?: Vehicle) {
  if (!vehicle) return true;
  return charger.connectors.some((connector) =>
    vehicle.connectorTypes.includes(connector.type),
  );
}
