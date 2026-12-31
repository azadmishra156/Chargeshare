import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/services/api';

import type { ConnectorType, Vehicle } from './vehicles';

export const BOOKING_STATUSES = [
  'PENDING',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'REJECTED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
  'DISPUTED',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export interface Booking {
  id: string;
  status: BookingStatus;
  startsAt: string;
  endsAt: string;
  requestExpiresAt: string | null;
  respondedAt: string | null;
  cancelledAt: string | null;
  selectedConnector: ConnectorType | null;
  estimatedKwh: number | string | null;
  totalAmountPaise: number;
  createdAt: string;
  vehicle: Pick<Vehicle, 'id' | 'brand' | 'model' | 'variant'>;
  charger: {
    id: string;
    title: string;
    locality: string;
    city: string;
    state?: string;
    pricePerKwhPaise?: number;
    parkingFeePaise?: number;
    addressLine1?: string;
    addressLine2?: string | null;
    postalCode?: string;
    vehicleAccessInfo?: string | null;
  };
};

export interface BookingPage {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: Booking[];
}

export interface BookingInput {
  chargerId: string;
  vehicleId: string;
  connector: ConnectorType;
  startsAt: string;
  durationMinutes: number;
}
export type BookingScope = 'UPCOMING' | 'HISTORY';

export type AvailabilityResult =
  | { available: true; startsAt: string; endsAt: string }
  | {
      available: false;
      reason: 'INCOMPATIBLE_CONNECTOR' | 'SLOT_TAKEN' | 'DRIVER_BUSY';
      startsAt: string;
      endsAt: string;
    };

export const bookingsKey = ['bookings'] as const;

export const bookingsService = {
  list: (page: number, status?: BookingStatus, scope?: BookingScope) =>
    api.get<BookingPage>('/bookings', { params: { page, pageSize: 20, status, scope } }),
  get: (id: string) => api.get<Booking>(`/bookings/${id}`),
  create: (input: BookingInput) => api.post<Booking>('/bookings', input),
  availability: (chargerId: string, input: Omit<BookingInput, 'chargerId'>) =>
    api.get<AvailabilityResult>(`/bookings/chargers/${chargerId}/availability`, {
      params: input,
    }),
  cancel: (id: string) => api.post<{ id: string; status: 'CANCELLED' }>(`/bookings/${id}/cancel`),
};

export function useBooking(id: string) {
  return useQuery({ queryKey: [...bookingsKey, id], queryFn: () => bookingsService.get(id) });
}

export function useBookingMutations() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: bookingsKey });
  return {
    create: useMutation({ mutationFn: bookingsService.create, onSuccess: refresh }),
    cancel: useMutation({ mutationFn: bookingsService.cancel, onSuccess: refresh }),
  };
}
