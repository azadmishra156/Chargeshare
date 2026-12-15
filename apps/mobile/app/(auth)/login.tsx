import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { FormTextInput } from '@/components/form-text-input';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { TextLink } from '@/components/text-link';
import { useBackToWelcome } from '@/hooks/use-back-to-welcome';
import { signInDriver } from '@/services/auth/driver-auth';
import { colors, spacing, typography } from '@/theme';
import { loginErrorMessage } from '@/utils/auth-errors';
import { loginSchema, type LoginInput, type LoginValues } from '@/utils/auth-validation';

export default function LoginScreen() {
  const router = useRouter();
  const goBack = useBackToWelcome();
  const { registered } = useLocalSearchParams<{ registered?: string }>();
  const { control, handleSubmit } = useForm<LoginInput, unknown, LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { phone: '', password: '' },
  });

  const signIn = useMutation({
    mutationFn: ({ phone, password }: LoginValues) => signInDriver(phone, password),
    onSuccess: () => router.replace('/home'),
  });

  const submit = handleSubmit((values) => {
    if (!signIn.isPending) signIn.mutate(values);
  });

  return (
    <ScreenContainer header={<AppHeader title="Log in" onBack={goBack} />}>
      <View style={styles.intro}>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.support}>Log in to find and book EV charging.</Text>
      </View>

      {registered === '1' && !signIn.isError && (
        <Notice tone="success" message="Your account is ready. Log in to continue." />
      )}

      <View style={styles.form}>
        <FormTextInput
          control={control}
          name="phone"
          label="Mobile number"
          prefix="+91"
          hint="Your 10-digit mobile number."
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={16}
          editable={!signIn.isPending}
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
          editable={!signIn.isPending}
          onSubmitEditing={() => void submit()}
        />
      </View>

      {signIn.isError && <Notice tone="error" message={loginErrorMessage(signIn.error)} />}

      <PrimaryButton label="Log in" loading={signIn.isPending} onPress={() => void submit()} />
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
