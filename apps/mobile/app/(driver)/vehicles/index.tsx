import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { useVehicleMutations, useVehicles, type Vehicle } from '@/services/vehicles';
import { colors, radius, spacing, typography } from '@/theme';

export default function VehiclesScreen() {
  const router = useRouter();
  const vehicles = useVehicles();
  const mutations = useVehicleMutations();
  const [busyId, setBusyId] = useState<string | null>(null);

  const remove = (vehicle: Vehicle) => Alert.alert(
    'Delete vehicle?',
    `Remove ${vehicle.brand} ${vehicle.model} from your garage? Vehicles with bookings can’t be deleted.`,
    [
      { text: 'Keep vehicle', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        setBusyId(vehicle.id);
        mutations.remove.mutate(vehicle.id, { onSettled: () => setBusyId(null) });
      } },
    ],
  );

  return (
    <ScreenContainer header={<AppHeader title="My vehicles" onBack={() => router.back()} />}>
      {vehicles.isPending ? <LoadingIndicator label="Loading your vehicles" /> : null}
      {vehicles.isError && <Notice tone="error" message={getUserMessage(vehicles.error)} />}
      {mutations.remove.isError && <Notice tone="error" message={getUserMessage(mutations.remove.error)} />}
      {vehicles.data?.length === 0 && (
        <Notice message="Add your EV to check connector compatibility and prepare bookings." />
      )}
      <FlatList
        data={vehicles.data ?? []}
        keyExtractor={(item) => item.id}
        scrollEnabled={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Pressable onPress={() => router.push({ pathname: '/vehicles/[id]', params: { id: item.id } })}>
              <Text style={styles.title}>{item.brand} {item.model}</Text>
              <Text style={styles.secondary}>{item.variant ? `${item.variant} · ` : ''}{item.manufacturingYear}</Text>
              <Text style={styles.detail}>{Number(item.batteryCapacityKwh)} kWh · AC {Number(item.acChargingLimitKw)} kW{item.dcChargingSupported ? ` · DC ${Number(item.dcChargingLimitKw)} kW` : ''}</Text>
              <Text style={styles.detail}>{item.connectorTypes.map((connector) => connector.replaceAll('_', ' ')).join(' · ')}</Text>
              {item.isDefault && <Text style={styles.default}>Default vehicle</Text>}
            </Pressable>
            <View style={styles.actions}>
              {!item.isDefault && <SecondaryButton label="Make default" onPress={() => mutations.setDefault.mutate(item.id)} loading={mutations.setDefault.isPending} />}
              <SecondaryButton label="Delete" onPress={() => remove(item)} loading={busyId === item.id} />
            </View>
          </View>
        )}
      />
      <PrimaryButton label="Add a vehicle" onPress={() => router.push('/vehicles/new')} />
      <SecondaryButton label="Find chargers" onPress={() => router.push('/discovery')} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  card: { gap: spacing.md, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: spacing.lg },
  title: { ...typography.subtitle, color: colors.text },
  secondary: { ...typography.body, color: colors.textSecondary },
  detail: { ...typography.caption, color: colors.text },
  default: { ...typography.caption, color: colors.primary, fontWeight: '700' },
  actions: { gap: spacing.sm },
});
