import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, StyleSheet, Text } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { useBooking, useBookingMutations } from '@/services/bookings';
import { colors, spacing, typography } from '@/theme';

export default function BookingDetailsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const booking = useBooking(id);
  const mutations = useBookingMutations();

  const cancel = () => Alert.alert('Cancel booking?', 'This booking will be cancelled if it has not started.', [
    { text: 'Keep booking', style: 'cancel' },
    { text: 'Cancel booking', style: 'destructive', onPress: () => mutations.cancel.mutate(id) },
  ]);

  return <ScreenContainer header={<AppHeader title="Booking details" onBack={() => router.back()} />}>
    {booking.isPending && <LoadingIndicator label="Loading booking" />}
    {booking.isError && <Notice tone="error" message={getUserMessage(booking.error)} />}
    {mutations.cancel.isError && <Notice tone="error" message={getUserMessage(mutations.cancel.error)} />}
    {booking.data && <>
      <Text style={styles.title}>{booking.data.charger.title}</Text>
      <Text style={styles.body}>{booking.data.charger.locality}, {booking.data.charger.city}</Text>
      {booking.data.charger.addressLine1 && <Text style={styles.body}>{booking.data.charger.addressLine1}{booking.data.charger.addressLine2 ? `, ${booking.data.charger.addressLine2}` : ''}{booking.data.charger.postalCode ? `, ${booking.data.charger.postalCode}` : ''}</Text>}
      {booking.data.charger.vehicleAccessInfo && <Notice message={booking.data.charger.vehicleAccessInfo} />}
      <Text style={styles.status}>{booking.data.status.replaceAll('_', ' ')}</Text>
      <Text style={styles.body}>Starts: {new Date(booking.data.startsAt).toLocaleString()}</Text>
      <Text style={styles.body}>Ends: {new Date(booking.data.endsAt).toLocaleString()}</Text>
      <Text style={styles.body}>Vehicle: {booking.data.vehicle.brand} {booking.data.vehicle.model}{booking.data.vehicle.variant ? ` ${booking.data.vehicle.variant}` : ''}</Text>
      <Text style={styles.body}>Connector: {booking.data.selectedConnector?.replaceAll('_', ' ') ?? 'Not specified'}</Text>
      {booking.data.estimatedKwh != null && <Text style={styles.body}>Estimated energy: {booking.data.estimatedKwh} kWh</Text>}
      <Text style={styles.body}>Estimated total: ₹{(booking.data.totalAmountPaise / 100).toFixed(2)}</Text>
      {booking.data.status === 'PENDING' && <Notice message="Your request is waiting for the charger host to respond. This is not confirmed yet." />}
      {(booking.data.status === 'PENDING' || booking.data.status === 'CONFIRMED') && <SecondaryButton label="Cancel booking" loading={mutations.cancel.isPending} onPress={cancel} />}
    </>}
  </ScreenContainer>;
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  status: { ...typography.subtitle, color: colors.primary, marginTop: spacing.sm },
});
