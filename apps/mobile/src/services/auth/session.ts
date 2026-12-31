import type { AxiosInstance } from 'axios';
import { toApiError } from '@/services/api/errors';
import type { RefreshTokenStorage } from './refresh-token-storage';
import type { NativeTokens } from './types';
import { ReplacementFailureError } from './replacement-error';

export type LogoutResult = {
  localTokenCleared: boolean;
  serverRevocation: 'confirmed' | 'unconfirmed' | 'not-needed';
  intentPersisted: boolean;
  persistence: 'confirmed' | 'pending' | 'unconfirmed';
};

export interface AuthSession {
  getAccessToken(): string | null;
  getGeneration(): number;
  start(tokens: NativeTokens): Promise<number>;
  refresh(refusedToken?: string, expectedGeneration?: number): Promise<string | null>;
  signOut(): Promise<LogoutResult>;
  retryPendingLogouts(): Promise<void>;
  revokeAbandoned(token: string): Promise<void>;
  onEnded(listener: () => void): () => void;
}

const REJECTED = new Set([400, 401, 403]);
const MAX_STARTUP_REVOCATIONS = 3;

// JWT contents are only used as an expiry hint; the server still validates the token.
function isUnexpiredJwt(token: string): boolean {
  try {
    const encoded = token.split('.')[1];
    if (!encoded || encoded.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(encoded)) return false;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let bits = 0; let buffer = 0; let decoded = '';
    for (const char of encoded.replace(/-/g, '+').replace(/_/g, '/')) {
      buffer = (buffer << 6) | alphabet.indexOf(char); bits += 6;
      if (bits >= 8) { bits -= 8; decoded += String.fromCharCode((buffer >> bits) & 255); }
    }
    const payload: unknown = JSON.parse(decoded);
    return typeof payload === 'object' && payload !== null && 'exp' in payload &&
      typeof payload.exp === 'number' && payload.exp > Date.now() / 1000 + 5;
  } catch { return false; }
}

/** Access tokens remain in memory. Refresh tokens and logout intents stay in SecureStore. */
export function createAuthSession(client: AxiosInstance, storage: RefreshTokenStorage): AuthSession {
  let accessToken: string | null = null;
  let generation = 0;
  let storageQueue: Promise<unknown> = Promise.resolve();
  let pending: { generation: number; promise: Promise<string | null> } | undefined;
  let logout: { generation: number; promise: Promise<LogoutResult> } | undefined;
  const listeners = new Set<() => void>();

  function inStorage<T>(work: () => Promise<T>): Promise<T> {
    const result = storageQueue.then(work, work);
    storageQueue = result.catch(() => undefined);
    return result;
  }

  function clearMemory(): void {
    generation += 1;
    accessToken = null;
    listeners.forEach((listener) => listener());
  }

  async function removeIntent(token: string): Promise<void> {
    await inStorage(async () => {
      const intents = await storage.getLogoutIntents();
      await storage.setLogoutIntents(intents.filter((item) => item !== token));
    });
  }

  async function retryPendingLogouts(): Promise<void> {
    const intents = await inStorage(() => storage.getLogoutIntents());
    for (const token of intents.slice(0, MAX_STARTUP_REVOCATIONS)) {
      // Only remove the still-active old credential; a later login must survive.
      await inStorage(async () => {
        if (await storage.get() === token) await storage.clear();
      }).catch(() => undefined);
      try {
        await client.post('/auth/native/logout', { refreshToken: token }, { timeout: 3000 });
        await removeIntent(token);
      } catch {
        // Move failures to the back so a large backlog cannot starve later intents.
        await inStorage(async () => {
          const current = await storage.getLogoutIntents();
          if (current.includes(token)) await storage.setLogoutIntents([...current.filter((item) => item !== token), token]);
        }).catch(() => undefined);
      }
    }
  }

  async function revokeAbandoned(token: string): Promise<void> {
    let saved = false;
    try {
      await inStorage(async () => {
        const intents = await storage.getLogoutIntents();
        await storage.setLogoutIntents([...new Set([...intents, token])]);
      });
      saved = true;
    } catch { /* The server can still revoke it. */ }
    try {
      await client.post('/auth/native/logout', { refreshToken: token }, { timeout: 3000 });
      if (saved) await removeIntent(token).catch(() => undefined);
    } catch {
      if (!saved) throw new Error('Unable to save or revoke the previous session. Its server session may remain active.');
    }
  }

  async function rotate(started: number): Promise<string | null> {
    // A persisted intent blocks restoration of that particular token, even if
    // the previous process was killed before its cleanup completed.
    const stored = await inStorage(async () => {
      const token = await storage.get();
      const intents = await storage.getLogoutIntents();
      return token && !intents.includes(token) ? token : null;
    });
    if (started !== generation || !stored) return null;

    let tokens: NativeTokens;
    try {
      tokens = (await client.post<NativeTokens>('/auth/native/refresh', { refreshToken: stored })).data;
    } catch (error) {
      const failure = toApiError(error);
      if (started !== generation) return null;
      if (failure.status !== undefined && REJECTED.has(failure.status)) {
        clearMemory();
        const ended = generation;
        await inStorage(async () => { if (ended === generation) await storage.clear(); });
        return null;
      }
      throw failure;
    }
    if (started !== generation) return null;
    try {
      await inStorage(async () => { if (started === generation) await storage.set(tokens.refreshToken); });
    } catch {
      if (started === generation) {
        clearMemory();
        const ended = generation;
        await inStorage(async () => { if (ended === generation) await storage.clear(); });
      }
      return null;
    }
    if (started !== generation) return null;
    accessToken = tokens.accessToken;
    return accessToken;
  }

  return {
    getAccessToken: () => accessToken,
    getGeneration: () => generation,

    async start(tokens) {
      // Cleanup is synchronous and unconditional, including overlapping logins
      // and saved sessions that have not yet restored an access token.
      clearMemory();
      const started = generation;
        await inStorage(async () => {
          if (started !== generation) return;
          const previous = await storage.get();
          if (previous && previous !== tokens.refreshToken) {
            try {
              const intents = await storage.getLogoutIntents();
              if (!intents.includes(previous)) await storage.setLogoutIntents([...intents, previous]);
            } catch {
              // Do not replace a saved account unless it is durably blocked or
              // its family has been revoked. Keep this within the storage queue.
              try {
                await client.post('/auth/native/logout', { refreshToken: previous }, { timeout: 3000 });
              } catch {
                throw new ReplacementFailureError();
              }
            }
          }
          if (started !== generation) return;
          await storage.set(tokens.refreshToken);
        });
      if (started !== generation) throw new Error('Session changed');
      accessToken = tokens.accessToken;
      return started;
    },

    refresh(refusedToken, expectedGeneration = generation) {
      if (expectedGeneration !== generation) return Promise.resolve(null);
      if (pending?.generation === generation) return pending.promise;
      if (refusedToken && accessToken && accessToken !== refusedToken && isUnexpiredJwt(accessToken)) return Promise.resolve(accessToken);
      const started = generation;
      const promise = rotate(started).finally(() => { if (pending?.promise === promise) pending = undefined; });
      pending = { generation: started, promise };
      return promise;
    },

    signOut() {
      if (logout?.generation === generation && !accessToken) return logout.promise;
      const hadAccessToken = accessToken !== null;
      clearMemory();
      const ended = generation;
      const promise = (async (): Promise<LogoutResult> => {
        const captured = await inStorage(async () => {
          let token: string | null = null;
          let readFailed = false;
          let intentPersisted = false;
          try { token = await storage.get(); } catch { readFailed = true; }
          if (token) {
            try {
              const intents = await storage.getLogoutIntents();
              await storage.setLogoutIntents([...new Set([...intents, token])]);
              intentPersisted = true;
            } catch { /* reported below */ }
          }
          let localTokenCleared = true;
          try { await storage.clear(); } catch { localTokenCleared = false; }
          return { token, readFailed, intentPersisted, localTokenCleared };
        });
        let serverRevocation: LogoutResult['serverRevocation'] = captured.readFailed || (!captured.token && hadAccessToken)
          ? 'unconfirmed' : 'not-needed';
        if (captured.token) {
          try {
            await client.post('/auth/native/logout', { refreshToken: captured.token });
            serverRevocation = 'confirmed';
            if (captured.intentPersisted) await removeIntent(captured.token).catch(() => undefined);
          } catch { serverRevocation = 'unconfirmed'; }
        }
        const persistence: LogoutResult['persistence'] = serverRevocation === 'confirmed' || serverRevocation === 'not-needed'
          ? 'confirmed' : captured.intentPersisted ? 'pending' : 'unconfirmed';
        return { localTokenCleared: captured.localTokenCleared, serverRevocation, intentPersisted: captured.intentPersisted, persistence };
      })().finally(() => { if (logout?.promise === promise) logout = undefined; });
      logout = { generation: ended, promise };
      return promise;
    },

    retryPendingLogouts,
    revokeAbandoned,
    onEnded(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
