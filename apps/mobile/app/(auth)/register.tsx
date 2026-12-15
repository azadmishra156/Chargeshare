import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { FormTextInput } from '@/components/form-text-input';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { TextLink } from '@/components/text-link';
import { useBackToWelcome } from '@/hooks/use-back-to-welcome';
import { register } from '@/services/auth';
import { colors, spacing, typography } from '@/theme';
import { registerFailure } from '@/utils/auth-errors';
import {
  registerSchema,
  toRegisterRequest,
  type RegisterInput,
  type RegisterValues,
} from '@/utils/auth-validation';

export default function RegisterScreen() {
  const router = useRouter();
  const goBack = useBackToWelcome();
  const { control, handleSubmit, setError } = useForm<RegisterInput, unknown, RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { fullName: '', phone: '', password: '', confirmPassword: '' },
  });

  const createAccount = useMutation({
    mutationFn: (values: RegisterValues) => register(toRegisterRequest(values)),
    onSuccess: () => router.replace({ pathname: '/login', params: { registered: '1' } }),
    onError: (error) => {
      const failure = registerFailure(error);
      if (failure.field) setError(failure.field, { message: failure.message }, { shouldFocus: true });
    },
  });

  const submit = handleSubmit((values) => {
    if (!createAccount.isPending) createAccount.mutate(values);
  });

  const failure = createAccount.isError ? registerFailure(createAccount.error) : null;
  const busy = createAccount.isPending;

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
          maxLength={120}
          editable={!busy}
        />
        <FormTextInput
          control={control}
          name="phone"
          label="Mobile number"
          prefix="+91"
          hint="Your 10-digit mobile number. You’ll use it to log in."
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={16}
          editable={!busy}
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
          editable={!busy}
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
          editable={!busy}
          onSubmitEditing={() => void submit()}
        />
      </View>

      {failure && !failure.field && <Notice tone="error" message={failure.message} />}

      <PrimaryButton label="Create account" loading={busy} onPress={() => void submit()} />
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
