import Ionicons from '@react-native-vector-icons/ionicons';
import { useState, type Ref } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

import { colors, layout, radius, spacing, typography } from '@/theme';

export interface AppTextInputProps extends Omit<
  TextInputProps,
  'style' | 'secureTextEntry' | 'accessibilityLabel' | 'accessibilityHint'
> {
  label: string;
  error?: string;
  hint?: string;
  /** Hides the text and adds a button to reveal it. */
  isPassword?: boolean;
  /** Fixed text in front of the value, such as a country code. Not part of the value. */
  prefix?: string;
  ref?: Ref<TextInputInstance>;
}

export function AppTextInput({
  label,
  error,
  hint,
  isPassword = false,
  prefix,
  onFocus,
  onBlur,
  ref,
  ...inputProps
}: AppTextInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>

      <View style={[styles.field, isFocused && styles.fieldFocused, !!error && styles.fieldError]}>
        {prefix && (
          <Text importantForAccessibility="no" accessibilityElementsHidden style={styles.prefix}>
            {prefix}
          </Text>
        )}
        <TextInput
          {...inputProps}
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.textSecondary}
          secureTextEntry={isPassword && !isRevealed}
          onFocus={(event) => {
            setIsFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setIsFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, !!prefix && styles.inputAfterPrefix]}
        />
        {isPassword && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${isRevealed ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
            onPress={() => setIsRevealed((current) => !current)}
            style={styles.reveal}
          >
            <Ionicons
              name={isRevealed ? 'eye-off-outline' : 'eye-outline'}
              size={22}
              color={colors.textSecondary}
            />
          </Pressable>
        )}
      </View>

      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  label: { ...typography.label, color: colors.text },
  field: {
    minHeight: layout.controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  fieldFocused: { borderColor: colors.primary },
  fieldError: { borderColor: colors.danger },
  prefix: {
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    fontSize: typography.body.fontSize,
    fontWeight: '600',
    color: colors.text,
  },
  input: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    fontSize: typography.body.fontSize,
    color: colors.text,
  },
  reveal: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputAfterPrefix: { paddingLeft: 0 },
  error: { ...typography.caption, color: colors.danger },
  hint: { ...typography.caption, color: colors.textSecondary },
});
