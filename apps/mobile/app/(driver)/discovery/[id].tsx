import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { DISTANCE_BAND_LABEL, type NearbyCharger, type NearbyPage } from '@/services/discovery';
import { discoveryKey } from '@/services/discovery';
import { colors, typography } from '@/theme';

export default function ChargerDetailsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useQueryClient();
  const cached = client.getQueriesData<{ pages: NearbyPage[] }>({ queryKey: discoveryKey });
  const charger: NearbyCharger | undefined = cached
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.results) ?? [])
    .find((item) => item.id === id);

  return (
    <ScreenContainer header={<AppHeader title="Charger details" onBack={() => router.back()} />}>
      {!charger ? (
        <Notice tone="error" message="This charger is no longer in your discovery results. Go back and refresh nearby chargers." />
      ) : <>
        <Text style={styles.title}>{charger.title}</Text>
        <Text style={styles.body}>{charger.locality}, {charger.city}, {charger.state}</Text>
        <Text style={styles.body}>{charger.powerType.replace('_', ' / ')} · {DISTANCE_BAND_LABEL[charger.distanceBand]} away</Text>
        <Text style={styles.body}>₹{(charger.pricePerKwhPaise / 100).toFixed(2)} per kWh{charger.parkingFeePaise ? ` · ₹${(charger.parkingFeePaise / 100).toFixed(2)} parking fee` : ''}</Text>
        <Text style={styles.section}>Connectors</Text>
        {charger.connectors.map((connector) => <Text key={connector.type} style={styles.body}>{connector.type.replaceAll('_', ' ')} · {connector.maxPowerKw} kW · {connector.quantity} available</Text>)}
        <Notice message="Map pins are approximate to protect private locations. The exact address and access instructions are only returned after booking acceptance; there is no separate driver charger detail route." />
        <PrimaryButton label="Prepare a scheduled booking" onPress={() => router.push({ pathname: '/bookings/new', params: { chargerId: charger.id } })} />
        {charger.emergencyEnabled && <SecondaryButton label="Request emergency charging" onPress={() => router.push('/emergency')} />}
      </>}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  section: { ...typography.subtitle, color: colors.text },
});
