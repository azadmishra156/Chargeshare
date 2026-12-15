import { z } from 'zod';

import { toIndianE164 } from './phone';

// Limits match the API's RegisterDto and LoginDto, so a valid form is not rejected later.
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
const NAME_MAX = 120;

/**
 * The API identifies accounts by Indian mobile number, in E.164 form. The form
 * shows +91 as a fixed prefix; a pasted number that includes it is accepted too.
 */
const phone = z
  .string()
  .trim()
  .min(1, 'Enter your mobile number.')
  .transform((value, context) => {
    const normalised = toIndianE164(value);
    if (normalised) return normalised;
    context.addIssue({ code: 'custom', message: 'Enter a valid 10-digit Indian mobile number.' });
    return z.NEVER;
  });

export const loginSchema = z.object({
  phone,
  // No minimum length: only the server can say whether a password is right.
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`),
});

export const registerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Enter your full name.')
      .max(NAME_MAX, `Use at most ${NAME_MAX} characters.`),
    phone,
    password: z
      .string()
      .min(1, 'Choose a password.')
      .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
      .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`),
    // Checked on the device only; it is never sent to the API.
    confirmPassword: z.string().min(1, 'Enter your password again.'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords don’t match.',
    // Compares as soon as both are filled in, even if another field is invalid.
    when: ({ value }) => {
      const form = value as { password?: string; confirmPassword?: string };
      return !!form.password && !!form.confirmPassword;
    },
  });

export type LoginInput = z.input<typeof loginSchema>;
export type LoginValues = z.output<typeof loginSchema>;
export type RegisterInput = z.input<typeof registerSchema>;
export type RegisterValues = z.output<typeof registerSchema>;

/** The body of `POST /auth/native/register`: no confirmation, the name as `displayName`. */
export function toRegisterRequest(values: RegisterValues) {
  return { phone: values.phone, password: values.password, displayName: values.fullName };
}
