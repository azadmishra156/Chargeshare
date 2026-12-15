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

/** Creates a driver account and signs in. Throws ApiError; 409 means it exists. */
export async function register(details: RegisterRequest): Promise<AuthUser> {
  const { user, ...tokens } = (
    await getAuthClient().post<NativeAuthResponse>('/auth/native/register', details)
  ).data;
  await getAuthSession().start(tokens);
  return user;
}

export function signOut(): Promise<void> {
  return getAuthSession().signOut();
}

export type { AuthUser, RegisterRequest } from './types';
