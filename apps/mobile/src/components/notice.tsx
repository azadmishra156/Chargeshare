import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing, typography } from '@/theme';

export type NoticeTone = 'info' | 'success' | 'error';

const tones: Record<NoticeTone, { icon: IoniconsIconName; color: string; background: string }> = {
  info: { icon: 'information-circle-outline', color: colors.primary, background: colors.primarySoft },
  success: { icon: 'checkmark-circle-outline', color: colors.primary, background: colors.primarySoft },
  error: { icon: 'alert-circle-outline', color: colors.danger, background: colors.dangerSoft },
};

/** An inline message about the state of the screen. */
export function Notice({ message, tone = 'info' }: { message: string; tone?: NoticeTone }) {
  const { icon, color, background } = tones[tone];

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.container, { backgroundColor: background }]}
    >
      <Ionicons name={icon} size={22} color={color} />
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.md,
  },
  message: { ...typography.body, flex: 1, color: colors.text },
});
