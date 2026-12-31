import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

import { createApiClient } from '@/services/api/client';

import type { RefreshTokenStorage } from '../refresh-token-storage';
import { createAuthSession } from '../session';

/** Stand-in for SecureStore that records what the session stored. */
function memoryStorage(initial: string | null = null) {
  let value = initial;
  let intents: string[] = [];
  const storage: RefreshTokenStorage = {
    get: jest.fn(async () => value),
    set: jest.fn(async (token: string) => {
      value = token;
    }),
    clear: jest.fn(async () => {
      value = null;
    }),
    getLogoutIntents: jest.fn(async () => [...intents]),
    setLogoutIntents: jest.fn(async (tokens: string[]) => { intents = [...tokens]; }),
  };
  return { storage, current: () => value };
}

type Handler = (path: string, body: { refreshToken?: string }) => { status: number; data?: unknown };

/** The auth routes of a fake API, and the requests they received. */
function setUp(handler: Handler, stored: string | null = 'refresh-1') {
  const requests: { path: string; body: { refreshToken?: string } }[] = [];
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const body = JSON.parse(config.data ?? '{}');
    const path = config.url ?? '';
    requests.push({ path, body });
    const { status, data } = handler(path, body);
    const response = { data, status, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, config, null, response);
    return response;
  };
  const client = createApiClient({ origin: 'https://api.example.test' });
  client.defaults.adapter = adapter;
  const { storage, current } = memoryStorage(stored);
  const session = createAuthSession(client, storage);
  const ended = jest.fn();
  session.onEnded(ended);
  return { session, storage, stored: current, requests, ended, client };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

/** A rotating API: each token can be exchanged exactly once. */
function rotatingApi(): Handler {
  let generation = 1;
  return (path, body) => {
    if (path !== '/auth/native/refresh') return { status: 204 };
    if (body.refreshToken !== `refresh-${generation}`) return { status: 401, data: { message: 'x' } };
    generation += 1;
    return { status: 200, data: { accessToken: `access-${generation}`, refreshToken: `refresh-${generation}` } };
  };
}

it('keeps the refresh token in storage and the access token in memory only', async () => {
  const { session, storage, stored } = setUp(rotatingApi(), null);

  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });

  expect(stored()).toBe('refresh-1');
  expect(session.getAccessToken()).toBe('access-1');
  expect(storage.set).not.toHaveBeenCalledWith('access-1');
});

it('replaces the stored token with the rotated one', async () => {
  const { session, stored, requests } = setUp(rotatingApi());

  expect(await session.refresh()).toBe('access-2');
  expect(await session.refresh()).toBe('access-3');

  expect(stored()).toBe('refresh-3');
  expect(requests.map((request) => request.body.refreshToken)).toEqual(['refresh-1', 'refresh-2']);
});

it('shares one refresh between concurrent callers', async () => {
  const { session, requests } = setUp(rotatingApi());

  const tokens = await Promise.all([session.refresh(), session.refresh(), session.refresh()]);

  expect(tokens).toEqual(['access-2', 'access-2', 'access-2']);
  expect(requests).toHaveLength(1);
});

it('ends the session when the API refuses the token', async () => {
  const { session, stored, ended } = setUp(() => ({ status: 401, data: { message: 'reused' } }));

  expect(await session.refresh()).toBeNull();
  expect(stored()).toBeNull();
  expect(session.getAccessToken()).toBeNull();
  expect(ended).toHaveBeenCalledTimes(1);
});

it('keeps the token when the API cannot be reached', async () => {
  const { session, stored, ended } = setUp(() => {
    throw new AxiosError('offline', AxiosError.ERR_NETWORK);
  });

  await expect(session.refresh()).rejects.toMatchObject({ kind: 'network' });
  expect(stored()).toBe('refresh-1');
  expect(ended).not.toHaveBeenCalled();
});

it('has nothing to refresh without a stored token', async () => {
  const { session, requests } = setUp(rotatingApi(), null);

  expect(await session.refresh()).toBeNull();
  expect(requests).toHaveLength(0);
});

it('signs out on the device even when the API cannot be reached', async () => {
  const { session, stored, requests, ended } = setUp(() => {
    throw new AxiosError('offline', AxiosError.ERR_NETWORK);
  });
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });

  const outcome = await session.signOut();

  expect(stored()).toBeNull();
  expect(session.getAccessToken()).toBeNull();
  expect(ended).toHaveBeenCalledTimes(2);
  expect(outcome).toEqual({ localTokenCleared: true, serverRevocation: 'unconfirmed', intentPersisted: true, persistence: 'pending' });
  expect(requests).toEqual([{ path: '/auth/native/logout', body: { refreshToken: 'refresh-1' } }]);
});

it('clears memory immediately and reports secure storage failure while still revoking the server session', async () => {
  const { session, storage, ended, requests } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  jest.mocked(storage.clear).mockRejectedValueOnce(new Error('secure storage unavailable'));
  const pending = session.signOut();
  expect(session.getAccessToken()).toBeNull();
  expect(ended).toHaveBeenCalledTimes(2);
  expect(await pending).toEqual({ localTokenCleared: false, serverRevocation: 'confirmed', intentPersisted: true, persistence: 'confirmed' });
  expect(requests[0]?.path).toBe('/auth/native/logout');
});

it('reports both storage and server failures without keeping an in-memory session', async () => {
  const { session, storage } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  jest.mocked(storage.clear).mockRejectedValueOnce(new Error('secure storage unavailable'));
  expect(await session.signOut()).toEqual({ localTokenCleared: false, serverRevocation: 'unconfirmed', intentPersisted: true, persistence: 'pending' });
  expect(session.getAccessToken()).toBeNull();
});

it('does not claim server revocation when the saved token is missing', async () => {
  const { session, storage } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  await storage.clear();
  expect(await session.signOut()).toEqual({ localTokenCleared: true, serverRevocation: 'unconfirmed', intentPersisted: false, persistence: 'unconfirmed' });
});

it('never puts the sent token into an error', async () => {
  const { session } = setUp(() => ({ status: 500, data: { message: 'Internal server error' } }));

  const error = await session.refresh().catch((failure: unknown) => failure);

  expect(error).toMatchObject({ kind: 'http', status: 500 });
  const visible = [JSON.stringify(error), String(error), (error as Error).stack ?? ''].join(' ');
  expect(visible).not.toContain('refresh-1');
  expect(Object.values(error as object)).not.toContainEqual(expect.objectContaining({ config: expect.anything() }));
});

it('does not keep the result of a refresh that a sign-out overtook', async () => {
  const { session, stored, requests } = setUp(rotatingApi());

  const refreshing = session.refresh();
  await session.signOut();
  await refreshing;

  expect(stored()).toBeNull();
  expect(session.getAccessToken()).toBeNull();
  // The generation changed before the refresh could be sent.
  expect(requests.map((request) => request.path)).toEqual(['/auth/native/logout']);
});

it('does not restore tokens when logout overlaps a secure-storage rotation write', async () => {
  const { session, storage, stored } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  const originalSet = jest.mocked(storage.set).getMockImplementation()!;
  let release!: () => void;
  let writing!: () => void;
  const started = new Promise<void>((resolve) => { writing = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  jest.mocked(storage.set).mockImplementation(async (token) => { writing(); await gate; await originalSet(token); });
  const refreshing = session.refresh();
  await started;
  const logout = session.signOut();
  expect(session.getAccessToken()).toBeNull();
  release();
  await Promise.all([refreshing, logout]);
  expect(stored()).toBeNull();
  expect(session.getAccessToken()).toBeNull();
});

it('answers a late 401 with the newer access token instead of rotating again', async () => {
  const fresh = 'header.eyJleHAiOjQxMDI0NDQ4MDB9.signature';
  const { session, requests } = setUp(() => ({ status: 200, data: { accessToken: fresh, refreshToken: 'refresh-2' } }));
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  await session.refresh('access-1');

  expect(await session.refresh('access-1')).toBe(fresh);
  expect(requests).toHaveLength(1);
});

it('rotates when the refused token is the current one', async () => {
  const { session, requests } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });

  expect(await session.refresh('access-1')).toBe('access-2');
  expect(requests).toHaveLength(1);
});

it('blocks restoration after restart when deletion and revocation fail but intent was saved', async () => {
  const { session, storage, stored, client, requests } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  jest.mocked(storage.clear).mockRejectedValueOnce(new Error('unavailable'));
  expect(await session.signOut()).toMatchObject({ localTokenCleared: false, intentPersisted: true, serverRevocation: 'unconfirmed' });
  const restarted = createAuthSession(client, storage);
  await restarted.retryPendingLogouts();
  expect(stored()).toBeNull();
  expect(await storage.getLogoutIntents()).toEqual(['refresh-1']);
  expect(await restarted.refresh()).toBeNull();
  expect(requests.filter((request) => request.path === '/auth/native/refresh')).toHaveLength(0);
});

it('fails closed if the logout-intent store cannot be read', async () => {
  const { session, storage, requests } = setUp(rotatingApi());
  jest.mocked(storage.getLogoutIntents).mockRejectedValueOnce(new Error('unavailable'));
  await expect(session.refresh()).rejects.toThrow('unavailable');
  expect(session.getAccessToken()).toBeNull();
  expect(requests).toHaveLength(0);
});

it('keeps a surviving token blocked if retrying deletion and revocation still fails', async () => {
  const { session, storage, stored, client } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  jest.mocked(storage.clear).mockRejectedValue(new Error('unavailable'));
  await session.signOut();
  const restarted = createAuthSession(client, storage);
  await restarted.retryPendingLogouts();
  expect(stored()).toBe('refresh-1');
  expect(await restarted.refresh()).toBeNull();
});

it('reports that persistent logout is unconfirmed if intent and token deletion both fail', async () => {
  const { session, storage } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  jest.mocked(storage.setLogoutIntents).mockRejectedValueOnce(new Error('unavailable'));
  jest.mocked(storage.clear).mockRejectedValueOnce(new Error('unavailable'));
  expect(await session.signOut()).toEqual({ localTokenCleared: false, intentPersisted: false, serverRevocation: 'unconfirmed', persistence: 'unconfirmed' });
});

it('does not suppress a newer login while an older logout remains pending', async () => {
  const { session, storage, client } = setUp((path, body) => {
    if (path === '/auth/native/logout') throw new AxiosError('offline', AxiosError.ERR_NETWORK);
    expect(body.refreshToken).toBe('refresh-B');
    return { status: 200, data: { accessToken: 'access-B2', refreshToken: 'refresh-B2' } };
  });
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  await session.signOut();
  await session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  const restarted = createAuthSession(client, storage);
  await restarted.retryPendingLogouts();
  expect(await restarted.refresh()).toBe('access-B2');
});

it('retries only the old pending revocation without deleting a later login', async () => {
  let offline = true;
  const { session, storage, stored, requests } = setUp((path) => {
    if (path === '/auth/native/logout' && offline) throw new AxiosError('offline', AxiosError.ERR_NETWORK);
    return { status: 204 };
  }, null);
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  await session.signOut();
  await session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  offline = false;
  await session.retryPendingLogouts();
  expect(requests.filter((request) => request.path === '/auth/native/logout').map((request) => request.body.refreshToken)).toEqual(['refresh-A', 'refresh-A']);
  expect(await storage.getLogoutIntents()).toEqual([]);
  expect(stored()).toBe('refresh-B');
  expect(session.getAccessToken()).toBe('access-B');
});

it('serializes an old logout deletion before a newer login write', async () => {
  const { session, storage, stored } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  const entered = deferred(); const gate = deferred();
  const original = jest.mocked(storage.clear).getMockImplementation()!;
  jest.mocked(storage.clear).mockImplementationOnce(async () => { entered.release(); await gate.promise; await original(); });
  const oldLogout = session.signOut();
  await entered.promise;
  const newLogin = session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  gate.release();
  await Promise.all([oldLogout, newLogin]);
  expect(stored()).toBe('refresh-B');
  expect(session.getAccessToken()).toBe('access-B');
});

it('does not alter a new login when the old logout server response arrives late', async () => {
  const { session, stored, client } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  const entered = deferred(); const gate = deferred();
  jest.spyOn(client, 'post').mockImplementationOnce(async () => { entered.release(); await gate.promise; return { data: null }; });
  const oldLogout = session.signOut();
  await entered.promise;
  await session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  gate.release(); await oldLogout;
  expect(stored()).toBe('refresh-B');
  expect(session.getAccessToken()).toBe('access-B');
});

it('does not let an old refresh write over a concurrent login', async () => {
  const { session, storage, stored } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  const entered = deferred(); const gate = deferred();
  const original = jest.mocked(storage.set).getMockImplementation()!;
  jest.mocked(storage.set).mockImplementationOnce(async (token) => { entered.release(); await gate.promise; await original(token); });
  const refresh = session.refresh(); await entered.promise;
  const login = session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  gate.release(); await Promise.all([refresh, login]);
  expect(stored()).toBe('refresh-B');
  expect(session.getAccessToken()).toBe('access-B');
});

it('serializes overlapping login writes and rejects the superseded login', async () => {
  const { session, storage, stored } = setUp(rotatingApi(), null);
  const entered = deferred(); const gate = deferred();
  const original = jest.mocked(storage.set).getMockImplementation()!;
  jest.mocked(storage.set).mockImplementationOnce(async (token) => { entered.release(); await gate.promise; await original(token); });
  const first = session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  await entered.promise;
  const second = session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  gate.release();
  await expect(first).rejects.toThrow('Session changed');
  await second;
  expect(stored()).toBe('refresh-B');
  expect(session.getAccessToken()).toBe('access-B');
});

it('coalesces repeated logout requests for the same session', async () => {
  const { session, requests } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  const first = session.signOut(); const second = session.signOut();
  expect(first).toBe(second);
  await Promise.all([first, second]);
  expect(requests.filter((request) => request.path === '/auth/native/logout')).toHaveLength(1);
});

it('does not return a new account token to a refresh started by the old account', async () => {
  const { session, client } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  const entered = deferred(); const gate = deferred();
  const original = client.post.bind(client);
  jest.spyOn(client, 'post').mockImplementation(async (path, data) => {
    if (path === '/auth/native/refresh') { entered.release(); await gate.promise; return { data: { accessToken: 'old-new', refreshToken: 'old-new-refresh' } }; }
    return original(path, data);
  });
  const oldRefresh = session.refresh('access-A', session.getGeneration());
  await entered.promise;
  await session.signOut();
  await session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' });
  gate.release();
  expect(await oldRefresh).toBeNull();
  expect(session.getAccessToken()).toBe('access-B');
});

it('blocks the old account after a replacement token write fails and the app restarts', async () => {
  const { session, storage, client, requests } = setUp(rotatingApi(), null);
  await session.start({ accessToken: 'access-A', refreshToken: 'refresh-A' });
  jest.mocked(storage.set).mockRejectedValueOnce(new Error('secure storage unavailable'));
  await expect(session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' })).rejects.toThrow();
  expect(await storage.getLogoutIntents()).toContain('refresh-A');
  expect(await createAuthSession(client, storage).refresh()).toBeNull();
  expect(requests.filter((item) => item.path === '/auth/native/refresh')).toHaveLength(0);
});

it('revokes a cold saved account when intent persistence fails, even if replacement writing then fails', async () => {
  let revoked = false;
  const { session, storage, client } = setUp((path) => {
    if (path === '/auth/native/logout') { revoked = true; return { status: 204 }; }
    return { status: revoked ? 401 : 200, data: { accessToken: 'A', refreshToken: 'A2' } };
  }, 'refresh-A');
  jest.mocked(storage.setLogoutIntents).mockRejectedValueOnce(new Error('unavailable'));
  jest.mocked(storage.set).mockRejectedValueOnce(new Error('write failed'));
  await expect(session.start({ accessToken: 'access-B', refreshToken: 'refresh-B' })).rejects.toThrow();
  expect(revoked).toBe(true);
  expect(await createAuthSession(client, storage).refresh()).toBeNull();
});

it('aborts cold replacement and reports restart risk when both protections fail', async () => {
  const { session, storage, stored } = setUp(() => ({ status: 500 }), 'refresh-A');
  jest.mocked(storage.setLogoutIntents).mockRejectedValueOnce(new Error('unavailable'));
  await expect(session.start({ accessToken: 'B', refreshToken: 'B' })).rejects.toThrow('may restore after restart');
  expect(stored()).toBe('refresh-A');
  expect(session.getAccessToken()).toBeNull();
});

it('clears populated account caches synchronously for overlapping replacements', async () => {
  const { session, storage } = setUp(rotatingApi(), null);
  await session.start({ accessToken: 'A', refreshToken: 'A' });
  const cache = new Map([['profile', 'A']]);
  session.onEnded(() => cache.clear());
  const gate = deferred(); const entered = deferred();
  const original = jest.mocked(storage.get).getMockImplementation()!;
  jest.mocked(storage.get).mockImplementationOnce(async () => { entered.release(); await gate.promise; return original(); });
  const first = session.start({ accessToken: 'B', refreshToken: 'B' });
  const rejected = expect(first).rejects.toThrow('Session changed');
  expect(cache.size).toBe(0);
  await entered.promise;
  cache.set('late-cache', 'A');
  const second = session.start({ accessToken: 'C', refreshToken: 'C' });
  expect(cache.size).toBe(0);
  expect(session.getAccessToken()).toBeNull();
  gate.release(); await rejected; await second;
  expect(session.getAccessToken()).toBe('C');
  expect(cache.size).toBe(0);
});

it('persists abandoned login revocation for a later retry', async () => {
  const { session, storage } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  await session.revokeAbandoned('superseded-refresh');
  expect(await storage.getLogoutIntents()).toContain('superseded-refresh');
});

it('reports when an abandoned session cannot be saved or revoked', async () => {
  const { session, storage } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); });
  jest.mocked(storage.setLogoutIntents).mockRejectedValueOnce(new Error('unavailable'));
  await expect(session.revokeAbandoned('superseded-refresh')).rejects.toThrow('Unable to save or revoke');
});

it('does not retry a delayed 401 with an expired replacement token', async () => {
  const expired = 'header.eyJleHAiOjF9.signature';
  let calls = 0;
  const { session, requests } = setUp(() => ({ status: 200, data: { accessToken: ++calls === 1 ? expired : 'fresh-after-rotation', refreshToken: `refresh-${calls + 1}` } }));
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  await session.refresh('access-1');
  expect(await session.refresh('access-1')).toBe('fresh-after-rotation');
  expect(requests).toHaveLength(2);
});

it('limits the number of revocations attempted in one retry pass', async () => {
  const { session, storage, requests } = setUp(() => { throw new AxiosError('offline', AxiosError.ERR_NETWORK); }, null);
  await storage.setLogoutIntents(['old-1', 'old-2', 'old-3', 'old-4']);
  await session.retryPendingLogouts();
  expect(requests).toHaveLength(3);
  expect(await storage.getLogoutIntents()).toEqual(['old-4', 'old-1', 'old-2', 'old-3']);
});
