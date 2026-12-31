import { getQueryClient } from '@/lib/query-client';
import { ApiError } from '@/services/api/errors';
import { fetchProfile, profileQueryKey } from '@/services/profile';
import { useAuthStore } from '@/store/auth-store';
import { disconnectDriverSocket } from '@/services/realtime';

import { getAuthSession, login, restoreSession, signOut } from './index';

/** The account exists but has no driver role, so it cannot use this app. */
export class NotADriverError extends Error {
  override name = 'NotADriverError';
  constructor() {
    super('This account is not a driver account.');
  }
}

let unsubscribe: (() => void) | undefined;

/**
 * Keeps the app in step with the session: whenever it ends (sign-out, or the
 * API refused the refresh token), cached user data goes and the driver
 * screens close. Safe to call more than once.
 */
function connectSessionEvents(): void {
  unsubscribe ??= getAuthSession().onEnded(() => {
    disconnectDriverSocket();
    getQueryClient().clear();
    if (useAuthStore.getState().status !== 'signingOut') useAuthStore.getState().setStatus('signedOut');
  });
}

function canPassOnItsOwn(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.kind === 'network' ||
      error.kind === 'timeout' ||
      // Rate limited: the saved token was not checked, so it may still be valid.
      error.status === 429 ||
      (error.status !== undefined && error.status >= 500))
  );
}

/** Startup: tries the saved session and sets the auth status from the answer. */
export async function restoreDriverSession(): Promise<void> {
  const { setStatus } = useAuthStore.getState();
  setStatus('restoring');
  const generation = getAuthSession().getGeneration();
  try {
    connectSessionEvents();
    const restored = await restoreSession();
    if (generation === getAuthSession().getGeneration()) setStatus(restored ? 'signedIn' : 'signedOut');
  } catch (error) {
    // The saved token is kept: it may still be valid once the API answers.
    // Anything else, such as a missing API URL, leaves the driver signed out.
    if (generation === getAuthSession().getGeneration()) setStatus(canPassOnItsOwn(error) ? 'unreachable' : 'signedOut');
  }
}

/**
 * Logs a driver in, then loads the profile from the API. Throws ApiError for
 * a refused login and NotADriverError for an account without the driver role.
 */
export async function signInDriver(phone: string, password: string): Promise<void> {
  connectSessionEvents();
  const { user, generation } = await login(phone, password);
  if (generation !== getAuthSession().getGeneration()) throw new Error('Session changed');
  if (!user.roles.includes('DRIVER')) {
    await signOut();
    throw new NotADriverError();
  }
  // Does not throw: the home screen shows a profile error and can retry.
  await getQueryClient().prefetchQuery({ queryKey: profileQueryKey, queryFn: fetchProfile });
  // The profile request can end the session (a refused refresh); then stay out.
  if (generation !== getAuthSession().getGeneration() || !getAuthSession().getAccessToken()) {
    throw new ApiError('http', 'The session ended.', { status: 401 });
  }
  useAuthStore.getState().setStatus('signedIn');
}

/** Ends the session on the server and forgets everything about it on this device. */
export async function signOutDriver() {
  connectSessionEvents();
  useAuthStore.getState().setStatus('signingOut');
  const pending = signOut();
  const generation = getAuthSession().getGeneration();
  try {
    return await pending;
  } finally {
    if (generation === getAuthSession().getGeneration() && useAuthStore.getState().status === 'signingOut') {
      useAuthStore.getState().setStatus('signedOut');
    }
  }
}

/** For tests: forgets the subscription to the session. */
export function resetDriverAuthForTests(): void {
  unsubscribe?.();
  unsubscribe = undefined;
}
