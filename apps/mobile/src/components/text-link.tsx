import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, layout, typography } from '@/theme';

interface TextLinkProps {
  /** Plain text before the link, such as "New to ChargeShare?". */
  prompt: string;
  label: string;
  onPress: () => void;
}

export function TextLink({ prompt, label, onPress }: TextLinkProps) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${prompt} ${label}`}
      onPress={onPress}
      style={styles.container}
    >
      <Text style={styles.prompt}>
        {prompt} <Text style={styles.label}>{label}</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { minHeight: layout.minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  prompt: { ...typography.body, textAlign: 'center', color: colors.textSecondary },
  label: { fontWeight: '700', color: colors.primary },
});
