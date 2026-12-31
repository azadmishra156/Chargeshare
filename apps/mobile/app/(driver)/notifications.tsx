import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { getAuthSession } from '@/services/auth';
import { notificationsKey, useMarkNotificationRead, useNotifications } from '@/services/notifications';
import { getDriverSocket } from '@/services/realtime';
import { colors, radius, spacing, typography } from '@/theme';

export default function NotificationsScreen() {
  const router = useRouter();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const inbox = useNotifications(page);
  const read = useMarkNotificationRead();

  useEffect(() => {
    const session = getAuthSession();
    const generation = session.getGeneration();
    const socket = getDriverSocket();
    if (!socket) return;
    const refresh = () => { if (generation === session.getGeneration()) void client.invalidateQueries({ queryKey: notificationsKey }); };
    socket.on('notification.created', refresh);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && generation === session.getGeneration()) {
        socket.connect();
        refresh();
      } else socket.disconnect();
    });
    refresh();
    return () => {
      socket.off('notification.created', refresh);
      appState.remove();
    };
  }, [client]);

  const open = async (id: string, reservationId: string) => {
    const session = getAuthSession();
    const generation = session.getGeneration();
    await read.mutateAsync(id).catch(() => undefined);
    if (generation !== session.getGeneration() || !session.getAccessToken()) return;
    router.push({ pathname: '/bookings/[id]', params: { id: reservationId } });
  };

  return <ScreenContainer header={<AppHeader title="Notifications" onBack={() => router.back()} />}>
    {inbox.isPending && <LoadingIndicator label="Loading notifications" />}
    {inbox.isError && <Notice tone="error" message={getUserMessage(inbox.error)} />}
    {read.isError && <Notice tone="error" message={getUserMessage(read.error)} />}
    {inbox.data?.results.length === 0 && <Notice message="You’re all caught up. Booking updates will appear here." />}
    {inbox.data?.results.map((item) => <Pressable key={item.id} onPress={() => void open(item.id, item.reservationId)} style={[styles.card, !item.readAt && styles.unread]}>
      <View style={styles.row}><Text style={styles.title}>{item.type.replaceAll('_', ' ')}</Text>{!item.readAt && <View style={styles.dot} />}</View>
      <Text style={styles.body}>{item.message}</Text>
      <Text style={styles.caption}>{new Date(item.createdAt).toLocaleString()}</Text>
    </Pressable>)}
    {inbox.data && <View style={styles.pagination}>
      <SecondaryButton label="Previous" disabled={page <= 1} onPress={() => setPage((value) => Math.max(1, value - 1))} />
      <Text style={styles.caption}>Page {inbox.data.page} of {Math.max(inbox.data.totalPages, 1)}</Text>
      <SecondaryButton label="Next" disabled={page >= inbox.data.totalPages} onPress={() => setPage((value) => value + 1)} />
    </View>}
  </ScreenContainer>;
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  unread: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.label, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textSecondary },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
});
