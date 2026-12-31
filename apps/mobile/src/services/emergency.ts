import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/services/api';

export type EmergencyStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'NO_CANDIDATES';

export interface EmergencyRequest {
  id: string;
  status: EmergencyStatus;
  expiresAt: string;
  charger?: {
    title: string;
    addressLine1: string;
    addressLine2: string | null;
    locality: string;
    city: string;
    state: string;
    postalCode: string;
    vehicleAccessInfo: string | null;
  };
}

export interface EmergencyInput {
  vehicleId: string;
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  candidateLimit?: number;
  requestedMinutes?: number;
  idempotencyKey: string;
}

export const emergencyKey = ['emergency'] as const;

export const emergencyService = {
  create: (input: EmergencyInput) => api.post<EmergencyRequest>('/emergency/requests', input),
  current: async () => (await api.get<{ request: EmergencyRequest | null }>('/emergency/requests/current')).request,
  get: (id: string) => api.get<EmergencyRequest>(`/emergency/requests/${id}`),
  cancel: (id: string) =>
    api.post<{ status: 'CANCELLED' }>(`/emergency/requests/${id}/cancel`),
  end: (id: string) => api.post<{ id: string; status: string; endsAt: string }>(`/emergency/requests/${id}/end`),
};

export function useCurrentEmergencyRequest() {
  return useQuery({
    queryKey: [...emergencyKey, 'current'],
    queryFn: emergencyService.current,
    refetchOnMount: 'always',
    staleTime: 0,
  });
}

export function useEmergencyRequest(id: string | null) {
  return useQuery({
    queryKey: [...emergencyKey, id],
    queryFn: () => emergencyService.get(id!),
    enabled: !!id,
    refetchInterval: (query) =>
      query.state.data?.status === 'PENDING' ? 5_000 : false,
  });
}

export function useEmergencyMutations() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: emergencyKey });
  return {
    create: useMutation({ mutationFn: emergencyService.create, onSuccess: refresh }),
    cancel: useMutation({ mutationFn: emergencyService.cancel, onSuccess: refresh }),
    end: useMutation({ mutationFn: emergencyService.end, onSuccess: refresh }),
  };
}
