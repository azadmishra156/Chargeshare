import { getUserMessage, toApiError } from '@/services/api/errors';
import { NotADriverError } from '@/services/auth/driver-auth';
import { ReplacementFailureError } from '@/services/auth/replacement-error';

/**
 * Texts for failed logins and registrations. They are fixed strings chosen by
 * status, so nothing the user typed (such as a password) or any token can
 * appear in them.
 */
export function loginErrorMessage(error: unknown): string {
  if (error instanceof ReplacementFailureError) return new ReplacementFailureError().message;
  if (error instanceof NotADriverError) {
    return 'This account isn’t a driver account. Use a driver account to log in.';
  }
  const { status } = toApiError(error);
  if (status === 401) return 'The mobile number or password is incorrect.';
  if (status === 400) return 'Check your mobile number and password, then try again.';
  return getUserMessage(error);
}

export type RegisterFailure =
  | { field: 'phone'; message: string }
  | { field: null; message: string };

export function registerFailure(error: unknown): RegisterFailure {
  const { status } = toApiError(error);
  if (status === 409) {
    return {
      field: 'phone',
      message: 'An account with this mobile number already exists. Log in instead.',
    };
  }
  if (status === 400) return { field: null, message: 'Check your details, then try again.' };
  return { field: null, message: getUserMessage(error) };
}
