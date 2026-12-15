import type { AxiosInstance } from 'axios';

import { toApiError } from '@/services/api/errors';

import type { RefreshTokenStorage } from './refresh-token-storage';
import type { NativeTokens } from './types';

/**
 * The signed-in state of this device. The access token lives only in memory;
 * the refresh token only in secure storage. Neither is ever logged, put in an
 * error, or kept in a state store.
 */
export interface AuthSession {
  getAccessToken(): string | null;
  /** Keeps the tokens of a successful login or registration. */
  start(tokens: NativeTokens): Promise<void>;
  /**
   * Exchanges the stored refresh token for new tokens. Concurrent callers
   * share one request, because the API ends the session when a token is reused.
   * Resolves to null when there is no valid session any more.
   */
  refresh(): Promise<string | null>;
  /** Forgets the tokens on this device, then ends them on the server if it can. */
  signOut(): Promise<void>;
  /** Called whenever the session ends, so that the app can show the login. */
  onEnded(listener: () => void): () => void;
}

/** Statuses with which the API refuses a refresh token for good. */
const REJECTED = new Set([400, 401, 403]);

/** `client` must not carry tokens of its own: it is used for the auth routes only. */
export function createAuthSession(client: AxiosInstance, storage: RefreshTokenStorage): AuthSession {
  let accessToken: string | null = null;
  let pending: Promise<string | null> | undefined;
  const listeners = new Set<() => void>();

  async function endLocally(): Promise<void> {
    accessToken = null;
    await storage.clear().catch(() => undefined);
    listeners.forEach((listener) => listener());
  }

  async function rotate(): Promise<string | null> {
    const stored = await storage.get();
    if (!stored) {
      accessToken = null;
      return null;
    }

    let tokens: NativeTokens;
    try {
      tokens = (await client.post<NativeTokens>('/auth/native/refresh', { refreshToken: stored })).data;
    } catch (error) {
      const failure = toApiError(error);
      if (failure.status !== undefined && REJECTED.has(failure.status)) {
        await endLocally();
        return null;
      }
      // Offline or a server error: the stored token may still be valid.
      throw failure;
    }

    try {
      // The old token is now spent, so the new one must replace it.
      await storage.set(tokens.refreshToken);
    } catch {
      await endLocally();
      return null;
    }
    accessToken = tokens.accessToken;
    return accessToken;
  }

  return {
    getAccessToken: () => accessToken,

    async start(tokens) {
      await storage.set(tokens.refreshToken);
      accessToken = tokens.accessToken;
    },

    refresh() {
      pending ??= rotate().finally(() => {
        pending = undefined;
      });
      return pending;
    },

    async signOut() {
      const stored = await storage.get().catch(() => null);
      await endLocally();
      if (stored) {
        // Best effort: the token is already gone from this device.
        await client.post('/auth/native/logout', { refreshToken: stored }).catch(() => undefined);
      }
    },

    onEnded(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
