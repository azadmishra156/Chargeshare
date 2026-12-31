import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { AppTextInput } from '@/components/app-text-input';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { signOutDriver } from '@/services/auth/driver-auth';
import { getAuthSession } from '@/services/auth';
import { useProfile, useUpdateProfile } from '@/services/profile';
import type { AuthUser } from '@/services/auth/types';
import { colors, spacing, typography } from '@/theme';

export default function ProfileScreen() {
  const router = useRouter();
  const profile = useProfile();
  const [loggingOut, setLoggingOut] = useState(false);

  const logout = async () => {
    setLoggingOut(true);
    const pending = signOutDriver();
    const generation = getAuthSession().getGeneration();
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
  };

  return <ScreenContainer header={<AppHeader title="Profile & settings" onBack={() => router.back()} />}>
    {profile.isPending && <LoadingIndicator label="Loading profile" />}
    {profile.isError && <Notice tone="error" message={getUserMessage(profile.error)} />}
    {profile.data && <ProfileEditor key={profile.data.updatedAt} user={profile.data} router={router} />}
    <SecondaryButton label="Log out" loading={loggingOut} onPress={() => void logout()} />
  </ScreenContainer>;
}

function ProfileEditor({ user, router }: { user: AuthUser; router: ReturnType<typeof useRouter> }) {
  const update = useUpdateProfile();
  const [displayName, setDisplayName] = useState(user.displayName ?? '');
  const [email, setEmail] = useState(user.email ?? '');

  return <>
    <Text style={styles.title}>Account information</Text>
    <Text style={styles.body}>Mobile number: {user.phone}</Text>
    <Text style={styles.caption}>Account created {new Date(user.createdAt).toLocaleDateString()}</Text>
    <Text style={styles.caption}>Verification: {user.verificationStatus}</Text>
    <Text style={styles.section}>Edit profile</Text>
    <AppTextInput label="Display name" value={displayName} onChangeText={setDisplayName} maxLength={120} />
    <AppTextInput label="Email (optional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={320} />
    {update.isError && <Notice tone="error" message={getUserMessage(update.error)} />}
    {update.isSuccess && <Notice tone="success" message="Profile saved." />}
    <PrimaryButton label="Save profile" loading={update.isPending} onPress={() => update.mutate({ displayName: displayName.trim(), ...(email.trim() ? { email: email.trim() } : {}) })} />
    <Text style={styles.section}>Settings</Text>
    <SecondaryButton label="My vehicles" onPress={() => router.push('/vehicles')} />
    <SecondaryButton label="My bookings" onPress={() => router.push('/bookings')} />
    <SecondaryButton label="Notifications" onPress={() => router.push('/notifications')} />
  </>;
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  section: { ...typography.subtitle, color: colors.text, marginTop: spacing.md },
  body: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textSecondary },
});
