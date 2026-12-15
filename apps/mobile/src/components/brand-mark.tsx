import Ionicons from '@react-native-vector-icons/ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { APP_NAME } from '@/constants/app';
import { colors, radius, spacing, typography } from '@/theme';

export function BrandMark() {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={APP_NAME}
      style={styles.container}
    >
      <View style={styles.badge}>
        <Ionicons name="flash" size={36} color={colors.textOnPrimary} />
      </View>
      <Text style={styles.name}>{APP_NAME}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', gap: spacing.md },
  badge: {
    width: 72,
    height: 72,
    borderRadius: radius.xl,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { ...typography.title, color: colors.text },
});
