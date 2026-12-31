import { getAuthClient } from '@/services/api/client';

import { refreshTokenStorage } from './refresh-token-storage';
import { createAuthSession, type AuthSession, type LogoutResult } from './session';
import type { AuthUser, NativeAuthResponse, RegisterRequest } from './types';
import { ReplacementFailureError } from './replacement-error';

let shared: AuthSession | undefined;

/** The session of this app. Created on first use, so screens work without an API URL. */
export function getAuthSession(): AuthSession {
  shared ??= createAuthSession(getAuthClient(), refreshTokenStorage);
  return shared;
}

/** Signs in with an E.164 phone number. Throws ApiError; 401 means wrong details. */
export async function login(phone: string, password: string): Promise<{ user: AuthUser; generation: number }> {
  const session = getAuthSession();
  const generation = session.getGeneration();
  const { user, ...tokens } = (
    await getAuthClient().post<NativeAuthResponse>('/auth/native/login', { phone, password })
  ).data;
  try {
    if (session.getGeneration() !== generation) throw new Error('Session changed');
    const established = await session.start(tokens);
    return { user, generation: established };
  } catch (error) {
    // A superseded login must not leave its newly issued server session active.
    try {
      await session.revokeAbandoned(tokens.refreshToken);
    } catch (cleanupError) {
      if (!(error instanceof ReplacementFailureError)) throw cleanupError;
      // Preserve the actionable restart warning even when B's cleanup fails too.
    }
    throw error;
  }
}

/**
 * Creates a driver account. The driver logs in afterwards, so the session the
 * API opens for the new account is ended at once and its tokens are never
 * stored. Throws ApiError; 409 means the phone number is taken.
 */
export async function register(details: RegisterRequest): Promise<AuthUser> {
  const { user, refreshToken } = (
    await getAuthClient().post<NativeAuthResponse>('/auth/native/register', details)
  ).data;
  // Best effort: an unused session also expires on its own.
  await getAuthClient()
    .post('/auth/native/logout', { refreshToken })
    .catch(() => undefined);
  return user;
}

/**
 * Exchanges the stored refresh token for a new session at app start.
 * Resolves to false when there is none or the API refused it (it is then
 * deleted); throws ApiError when the API cannot be reached.
 */
export async function restoreSession(): Promise<boolean> {
  const session = getAuthSession();
  const generation = session.getGeneration();
  try {
    return (await session.refresh(undefined, generation)) !== null;
  } finally {
    // The restoration check reads logout intents first. Retry only afterwards,
    // so even stalled secure storage in a retry cannot hold up startup.
    void session.retryPendingLogouts().catch(() => undefined);
  }
}

export function signOut(): Promise<LogoutResult> {
  return getAuthSession().signOut();
}

/** For tests: drops the shared session, as a new app launch would. */
export function resetAuthSessionForTests(): void {
  shared = undefined;
}

export type { AuthUser, RegisterRequest } from './types';
