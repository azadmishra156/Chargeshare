import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { colors, typography } from '@/theme';

export default function NotFoundScreen() {
  const router = useRouter();

  return (
    <ScreenContainer centered>
      <Text accessibilityRole="header" style={styles.title}>
        This page doesn’t exist.
      </Text>
      <PrimaryButton label="Go to start" onPress={() => router.replace('/')} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text, textAlign: 'center' },
});
