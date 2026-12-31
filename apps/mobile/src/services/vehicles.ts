import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/services/api';

export const CONNECTOR_TYPES = [
  'TYPE_2_AC',
  'CCS_2',
  'CHADEMO',
  'GB_T_AC',
  'GB_T_DC',
  'OTHER',
] as const;

export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export interface Vehicle {
  id: string;
  brand: string;
  model: string;
  variant: string | null;
  manufacturingYear: number;
  batteryCapacityKwh: number | string;
  connectorTypes: ConnectorType[];
  acChargingLimitKw: number | string;
  dcChargingSupported: boolean;
  dcChargingLimitKw: number | string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleInput {
  brand: string;
  model: string;
  variant?: string;
  manufacturingYear: number;
  batteryCapacityKwh: number;
  connectorTypes: ConnectorType[];
  acChargingLimitKw: number;
  dcChargingSupported: boolean;
  dcChargingLimitKw?: number;
}

export const vehiclesKey = ['vehicles'] as const;

export const vehiclesService = {
  list: () => api.get<Vehicle[]>('/vehicles'),
  create: (input: VehicleInput) => api.post<Vehicle>('/vehicles', input),
  update: (id: string, input: Partial<VehicleInput>) =>
    api.patch<Vehicle>(`/vehicles/${id}`, input),
  setDefault: (id: string) => api.patch<Vehicle>(`/vehicles/${id}/default`),
  remove: (id: string) => api.delete<void>(`/vehicles/${id}`),
};

export function useVehicles() {
  return useQuery({ queryKey: vehiclesKey, queryFn: vehiclesService.list });
}

export function useVehicleMutations() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: vehiclesKey });
  return {
    create: useMutation({ mutationFn: vehiclesService.create, onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: Partial<VehicleInput> }) =>
        vehiclesService.update(id, input),
      onSuccess: refresh,
    }),
    setDefault: useMutation({ mutationFn: vehiclesService.setDefault, onSuccess: refresh }),
    remove: useMutation({ mutationFn: vehiclesService.remove, onSuccess: refresh }),
  };
}
