import { useLocalSearchParams, useRouter } from 'expo-router';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { ScreenContainer } from '@/components/screen-container';
import { getUserMessage } from '@/services/api';
import { useVehicleMutations, useVehicles } from '@/services/vehicles';
import { VehicleForm } from '@/features/vehicles/vehicle-form';

export default function EditVehicleScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const vehicles = useVehicles();
  const vehicle = vehicles.data?.find((item) => item.id === id);
  const mutations = useVehicleMutations();

  return (
    <ScreenContainer header={<AppHeader title="Edit vehicle" onBack={() => router.back()} />}>
      {vehicles.isPending && <LoadingIndicator label="Loading vehicle" />}
      {vehicles.isError && <Notice tone="error" message={getUserMessage(vehicles.error)} />}
      {!vehicles.isPending && !vehicles.isError && !vehicle && <Notice tone="error" message="Vehicle not found. Refresh your garage and try again." />}
      {vehicle && (
        <VehicleForm
          key={vehicle.id}
          vehicle={vehicle}
          loading={mutations.update.isPending}
          error={mutations.update.isError ? getUserMessage(mutations.update.error) : undefined}
          onSubmit={(input) => mutations.update.mutate({ id: vehicle.id, input }, { onSuccess: () => router.back() })}
        />
      )}
    </ScreenContainer>
  );
}
