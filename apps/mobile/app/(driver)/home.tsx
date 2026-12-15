import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { signOutDriver } from '@/services/auth/driver-auth';
import { useProfile } from '@/services/profile';
import { colors, radius, spacing, typography } from '@/theme';

/** The signed-in driver's start screen. Charging features come in later milestones. */
export default function DriverHomeScreen() {
  const router = useRouter();
  const profile = useProfile();

  const logOut = useMutation({
    mutationFn: signOutDriver,
    // Signing out on the device always succeeds, so leave in either case.
    onSettled: () => router.replace('/welcome'),
  });

  return (
    <ScreenContainer header={<AppHeader title="ChargeShare" />}>
      {profile.isPending ? (
        <LoadingIndicator label="Loading your profile" />
      ) : profile.isError ? (
        <View style={styles.section}>
          <Notice tone="error" message={getUserMessage(profile.error)} />
          <PrimaryButton
            label="Try again"
            loading={profile.isFetching}
            onPress={() => void profile.refetch()}
          />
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
          <Text style={styles.support}>Charging features will appear here in a later version.</Text>
        </View>
      )}

      <SecondaryButton label="Log out" loading={logOut.isPending} onPress={() => logOut.mutate()} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.lg },
  title: { ...typography.title, color: colors.text },
  card: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  label: { ...typography.label, color: colors.textSecondary },
  value: { ...typography.body, color: colors.text },
  support: { ...typography.body, color: colors.textSecondary },
});
