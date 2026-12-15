import { getAuthClient } from '@/services/api/client';

import { refreshTokenStorage } from './refresh-token-storage';
import { createAuthSession, type AuthSession } from './session';
import type { AuthUser, NativeAuthResponse, RegisterRequest } from './types';

let shared: AuthSession | undefined;

/** The session of this app. Created on first use, so screens work without an API URL. */
export function getAuthSession(): AuthSession {
  shared ??= createAuthSession(getAuthClient(), refreshTokenStorage);
  return shared;
}

/** Signs in with an E.164 phone number. Throws ApiError; 401 means wrong details. */
export async function login(phone: string, password: string): Promise<AuthUser> {
  const { user, ...tokens } = (
    await getAuthClient().post<NativeAuthResponse>('/auth/native/login', { phone, password })
  ).data;
  await getAuthSession().start(tokens);
  return user;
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
  return (await getAuthSession().refresh()) !== null;
}

export function signOut(): Promise<void> {
  return getAuthSession().signOut();
}

/** For tests: drops the shared session, as a new app launch would. */
export function resetAuthSessionForTests(): void {
  shared = undefined;
}

export type { AuthUser, RegisterRequest } from './types';
