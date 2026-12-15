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
import { registerSchema, type RegisterInput, type RegisterValues } from '@/utils/auth-validation';

export default function RegisterScreen() {
  const router = useRouter();
  const goBack = useBackToWelcome();
  const [showUnavailable, setShowUnavailable] = useState(false);
  const { control, handleSubmit } = useForm<RegisterInput, unknown, RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { fullName: '', email: '', phone: '', password: '', confirmPassword: '' },
  });

  // M9.2 replaces this with the registration request. Nothing is sent or stored yet.
  const submit = handleSubmit(
    () => setShowUnavailable(true),
    () => setShowUnavailable(false),
  );

  return (
    <ScreenContainer header={<AppHeader title="Create account" onBack={goBack} />}>
      <View style={styles.intro}>
        <Text style={styles.title}>Join as a driver</Text>
        <Text style={styles.support}>A few details to get you ready to charge.</Text>
      </View>

      <View style={styles.form}>
        <FormTextInput
          control={control}
          name="fullName"
          label="Full name"
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
        />
        <FormTextInput
          control={control}
          name="email"
          label="Email"
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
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
          hint="At least 12 characters."
          isPassword
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <FormTextInput
          control={control}
          name="confirmPassword"
          label="Confirm password"
          isPassword
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
      </View>

      {showUnavailable && (
        <Notice message="Registration isn’t available yet. Your details were checked on this device only and weren’t sent." />
      )}

      <PrimaryButton label="Create account" onPress={() => void submit()} />
      <TextLink
        prompt="Already have an account?"
        label="Log in"
        onPress={() => router.replace('/login')}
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
