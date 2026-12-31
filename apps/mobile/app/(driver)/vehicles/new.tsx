import { useRouter } from 'expo-router';

import { AppHeader } from '@/components/app-header';
import { ScreenContainer } from '@/components/screen-container';
import { getUserMessage } from '@/services/api';
import { useVehicleMutations } from '@/services/vehicles';
import { VehicleForm } from '@/features/vehicles/vehicle-form';

export default function AddVehicleScreen() {
  const router = useRouter();
  const mutations = useVehicleMutations();
  return (
    <ScreenContainer header={<AppHeader title="Add vehicle" onBack={() => router.back()} />}>
      <VehicleForm
        loading={mutations.create.isPending}
        error={mutations.create.isError ? getUserMessage(mutations.create.error) : undefined}
        onSubmit={(input) => mutations.create.mutate(input, { onSuccess: () => router.back() })}
      />
    </ScreenContainer>
  );
}
