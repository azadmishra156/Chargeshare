import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { getAuthSession } from '@/services/auth';
import { signOutDriver } from '@/services/auth/driver-auth';
import { bookingsKey, bookingsService } from '@/services/bookings';
import { useNotifications } from '@/services/notifications';
import { useProfile } from '@/services/profile';
import { colors, radius, spacing, typography } from '@/theme';

export default function DriverHomeScreen() {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const profile = useProfile();
  const upcoming = useQuery({
    queryKey: [...bookingsKey, 'UPCOMING', 1],
    queryFn: () => bookingsService.list(1, undefined, 'UPCOMING'),
  });
  const notifications = useNotifications();
  const logOut = async () => {
    setLoggingOut(true);
    const pending = signOutDriver();
    const generation = getAuthSession().getGeneration();
    try {
      const result = await pending;
      if (generation !== getAuthSession().getGeneration()) {
        if (result.serverRevocation === 'unconfirmed') {
          Alert.alert('Previous session', result.intentPersisted
            ? 'The previous session could not be revoked yet. Its secure logout intent will be retried on startup.'
            : 'The previous session could not be revoked, and no secure retry intent was saved.');
        }
        return;
      }

      router.replace('/welcome');
      if (result.persistence !== 'confirmed' || !result.localTokenCleared) {
        Alert.alert(result.persistence === 'unconfirmed' ? 'Persistent logout unconfirmed' : 'Signed out locally', !result.localTokenCleared
          ? result.serverRevocation === 'confirmed'
            ? 'The saved token could not be removed, but the server confirmed its revocation.'
            : result.intentPersisted
              ? 'The saved token could not be removed. A secure logout intent blocks its restoration; revocation will be retried on startup.'
              : 'The saved token and logout intent could not be removed or saved, and server revocation was not confirmed. The session may return after restart.'
          : result.serverRevocation === 'unconfirmed' && result.intentPersisted
            ? 'The device token was removed. Server revocation is pending and will be retried on startup.'
            : 'The device token was removed, but persistent logout and server revocation could not be confirmed.');
      }
    } catch {
      if (generation === getAuthSession().getGeneration()) router.replace('/welcome');
      Alert.alert('Persistent logout unconfirmed', 'Local logout completed, but secure cleanup could not be confirmed. Your session may return after restart.');
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <ScreenContainer header={<AppHeader title="ChargeShare" />}>
      {profile.isPending ? <LoadingIndicator label="Loading your profile" /> : profile.isError ? (
        <View style={styles.section}>
          <Notice tone="error" message={getUserMessage(profile.error)} />
          <PrimaryButton label="Try again" loading={profile.isFetching} onPress={() => void profile.refetch()} />
        </View>
      ) : (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.title}>
            {profile.data.displayName ? `Hello, ${profile.data.displayName}` : 'Hello'}
          </Text>
          <View style={styles.card}>
            <Text style={styles.label}>Mobile number</Text>
            <Text style={styles.value}>{profile.data.phone}</Text>
          </View>
          <PrimaryButton label="Find nearby chargers" onPress={() => router.push('/discovery')} />
          <SecondaryButton label="Emergency charging" onPress={() => router.push('/emergency')} />
          <Text style={styles.sectionTitle}>Your next booking</Text>
          {upcoming.isPending ? <LoadingIndicator label="Loading bookings" /> : upcoming.isError ? (
            <Notice tone="error" message={getUserMessage(upcoming.error)} />
          ) : upcoming.data?.results[0] ? (
            <View style={styles.card}>
              <Text style={styles.value}>{upcoming.data.results[0].charger.title}</Text>
              <Text style={styles.support}>{new Date(upcoming.data.results[0].startsAt).toLocaleString()} · {upcoming.data.results[0].status}</Text>
              <SecondaryButton label="Open booking" onPress={() => router.push({ pathname: '/bookings/[id]', params: { id: upcoming.data.results[0].id } })} />
            </View>
          ) : <Notice message="No upcoming bookings. Find a charger to request a slot." />}
          <Text style={styles.sectionTitle}>Manage</Text>
          <View style={styles.links}>
            <SecondaryButton label="My vehicles" onPress={() => router.push('/vehicles')} />
            <SecondaryButton label="My bookings" onPress={() => router.push('/bookings')} />
            <SecondaryButton label="Notifications" onPress={() => router.push('/notifications')} />
            <SecondaryButton label="Profile & settings" onPress={() => router.push('/profile')} />
          </View>
          {notifications.data?.results.some((item) => !item.readAt) && <Notice message="You have unread notifications." />}
        </View>
      )}
      <SecondaryButton label="Log out" loading={loggingOut} onPress={() => void logOut()} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.lg },
  title: { ...typography.title, color: colors.text },
  sectionTitle: { ...typography.subtitle, color: colors.text },
  card: { gap: spacing.xs, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  label: { ...typography.label, color: colors.textSecondary },
  value: { ...typography.body, color: colors.text },
  support: { ...typography.caption, color: colors.textSecondary },
  links: { gap: spacing.sm },
});
