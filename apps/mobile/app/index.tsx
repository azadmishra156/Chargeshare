import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BrandMark } from '@/components/brand-mark';
import { LoadingIndicator } from '@/components/loading-indicator';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { restoreDriverSession } from '@/services/auth/driver-auth';
import { useAppStore } from '@/store/app-store';
import { useAuthStore } from '@/store/auth-store';
import { colors, spacing, typography } from '@/theme';

/** Shown while the app starts and restores the saved session; then decides where to go. */
export default function StartupScreen() {
  const isReady = useAppStore((state) => state.isReady);
  const status = useAuthStore((state) => state.status);

  if (!isReady || status === 'restoring' || status === 'signingOut') {
    return (
      <ScreenContainer centered>
        <BrandMark />
        <LoadingIndicator label={status === 'signingOut' ? 'Signing out securely' : 'Getting things ready'} />
      </ScreenContainer>
    );
  }

  if (status === 'signedIn') return <Redirect href="/home" />;
  if (status === 'unreachable') return <Unreachable />;
  return <Redirect href="/welcome" />;
}

/** A saved session exists but could not be checked. It is kept for the next try. */
function Unreachable() {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await restoreDriverSession();
    setRetrying(false);
  };

  return (
    <ScreenContainer centered>
      <BrandMark />
      <View style={styles.text}>
        <Text accessibilityRole="header" style={styles.title}>
          We can’t reach ChargeShare
        </Text>
        <Text style={styles.support}>Check your connection, then try again.</Text>
      </View>
      <View style={styles.actions}>
        <PrimaryButton label="Try again" loading={retrying} onPress={() => void retry()} />
        <SecondaryButton label="Log in again" onPress={() => router.replace('/login')} />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  text: { gap: spacing.sm },
  title: { ...typography.title, color: colors.text, textAlign: 'center' },
  support: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  actions: { gap: spacing.md },
});
