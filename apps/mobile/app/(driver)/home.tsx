import { StyleSheet, Text } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { ScreenContainer } from '@/components/screen-container';
import { useBackToWelcome } from '@/hooks/use-back-to-welcome';
import { colors, typography } from '@/theme';

/** Placeholder that keeps the route group in place. No screen links to it. */
export default function DriverHomeScreen() {
  const goBack = useBackToWelcome();

  return (
    <ScreenContainer header={<AppHeader title="Driver home" onBack={goBack} />} centered>
      <Text style={styles.message}>Charging features will appear here in a later version.</Text>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  message: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
});
