import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { bookingsKey, bookingsService, type BookingScope, type BookingStatus, useBookingMutations } from '@/services/bookings';
import { getUserMessage } from '@/services/api';
import { colors, radius, spacing, typography } from '@/theme';

type Filter = 'UPCOMING' | 'PENDING' | 'HISTORY';

export default function BookingsScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('UPCOMING');
  const [page, setPage] = useState(1);
  const status: BookingStatus | undefined = filter === 'PENDING' ? 'PENDING' : undefined;
  const scope: BookingScope | undefined = filter === 'PENDING' ? undefined : filter;
  const bookings = useQuery({
    queryKey: [...bookingsKey, page, filter],
    queryFn: () => bookingsService.list(page, status, scope),
  });
  const mutations = useBookingMutations();

  const cancel = (id: string) => Alert.alert('Cancel booking?', 'This booking will be cancelled if it has not started.', [
    { text: 'Keep booking', style: 'cancel' },
    { text: 'Cancel booking', style: 'destructive', onPress: () => mutations.cancel.mutate(id) },
  ]);

  return (
    <ScreenContainer header={<AppHeader title="My bookings" onBack={() => router.back()} />}>
      <View style={styles.filters}>
        {(['UPCOMING', 'PENDING', 'HISTORY'] as const).map((item) => (
          <Pressable key={item} onPress={() => { setFilter(item); setPage(1); }} style={[styles.filter, filter === item && styles.filterActive]}>
            <Text style={[styles.filterText, filter === item && styles.filterTextActive]}>{item[0] + item.slice(1).toLowerCase()}</Text>
          </Pressable>
        ))}
      </View>
      {bookings.isPending && <LoadingIndicator label="Loading bookings" />}
      {bookings.isError && <Notice tone="error" message={getUserMessage(bookings.error)} />}
      {mutations.cancel.isError && <Notice tone="error" message={getUserMessage(mutations.cancel.error)} />}
      {bookings.data?.results.length === 0 && <Notice message={filter === 'HISTORY' ? 'No past bookings yet.' : 'No bookings here yet. Find a charger to request a slot.'} />}
      {bookings.data?.results.map((booking) => (
        <View key={booking.id} style={styles.card}>
          <Pressable onPress={() => router.push({ pathname: '/bookings/[id]', params: { id: booking.id } })}>
            <Text style={styles.title}>{booking.charger.title}</Text>
            <Text style={styles.body}>{booking.charger.locality}, {booking.charger.city}</Text>
            <Text style={styles.body}>{new Date(booking.startsAt).toLocaleString()}</Text>
            <Text style={styles.status}>{booking.status.replaceAll('_', ' ')}</Text>
          </Pressable>
          {(booking.status === 'PENDING' || booking.status === 'CONFIRMED') && (
            <SecondaryButton label="Cancel booking" loading={mutations.cancel.isPending} onPress={() => cancel(booking.id)} />
          )}
        </View>
      ))}
      {bookings.data && <View style={styles.pagination}>
        <SecondaryButton label="Previous" disabled={page <= 1} onPress={() => setPage((value) => Math.max(1, value - 1))} />
        <Text style={styles.body}>Page {bookings.data.page} of {Math.max(bookings.data.totalPages, 1)}</Text>
        <SecondaryButton label="Next" disabled={page >= bookings.data.totalPages} onPress={() => setPage((value) => value + 1)} />
      </View>}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: spacing.sm },
  filter: { flex: 1, alignItems: 'center', paddingVertical: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, backgroundColor: colors.surface },
  filterActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  filterText: { ...typography.caption, color: colors.textSecondary },
  filterTextActive: { color: colors.primary, fontWeight: '700' },
  card: { gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { ...typography.subtitle, color: colors.text },
  body: { ...typography.caption, color: colors.textSecondary },
  status: { ...typography.label, color: colors.primary },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
});
