import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { FormTextInput } from '@/components/form-text-input';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { TextLink } from '@/components/text-link';
import { useBackToWelcome } from '@/hooks/use-back-to-welcome';
import { colors, spacing, typography } from '@/theme';
import { loginSchema, type LoginInput, type LoginValues } from '@/utils/auth-validation';

export default function LoginScreen() {
  const router = useRouter();
  const goBack = useBackToWelcome();
  const [showUnavailable, setShowUnavailable] = useState(false);
  const { control, handleSubmit } = useForm<LoginInput, unknown, LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { phone: '', password: '' },
  });

  // M9.2 replaces this with the login request. Nothing is sent or stored yet.
  const submit = handleSubmit(
    () => setShowUnavailable(true),
    () => setShowUnavailable(false),
  );

  return (
    <ScreenContainer header={<AppHeader title="Log in" onBack={goBack} />}>
      <View style={styles.intro}>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.support}>Log in to find and book EV charging.</Text>
      </View>

      <View style={styles.form}>
        <FormTextInput
          control={control}
          name="phone"
          label="Phone number"
          hint="Indian mobile number, with or without +91."
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
        />
        <FormTextInput
          control={control}
          name="password"
          label="Password"
          isPassword
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
      </View>

      {showUnavailable && (
        <Notice message="Login isn’t available yet. Your details were checked on this device only and weren’t sent." />
      )}

      <PrimaryButton label="Log in" onPress={() => void submit()} />
      <TextLink
        prompt="New to ChargeShare?"
        label="Create an account"
        onPress={() => router.replace('/register')}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  intro: { gap: spacing.sm },
  title: { ...typography.title, color: colors.text },
  support: { ...typography.body, color: colors.textSecondary },
  form: { gap: spacing.lg },
});
