import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, layout, spacing } from '@/theme';

interface ScreenContainerProps {
  children: ReactNode;
  /** Stays above the scrolling content. */
  header?: ReactNode;
  /** Centers the content vertically when it is shorter than the screen. */
  centered?: boolean;
}

/** Safe areas, keyboard handling, scrolling and a readable width for a screen. */
export function ScreenContainer({ children, header, centered = false }: ScreenContainerProps) {
  return (
    <SafeAreaView style={styles.fill}>
      {/* Android draws edge to edge, so both platforms need the padding. */}
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        {header}
        <ScrollView
          contentContainerStyle={[styles.scroll, centered && styles.centered]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.content}>{children}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, padding: spacing.xl },
  centered: { justifyContent: 'center' },
  content: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    gap: spacing.xl,
  },
});
