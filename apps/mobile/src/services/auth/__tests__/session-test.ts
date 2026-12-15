import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

import { createApiClient } from '@/services/api/client';

import type { RefreshTokenStorage } from '../refresh-token-storage';
import { createAuthSession } from '../session';

/** Stand-in for SecureStore that records what the session stored. */
function memoryStorage(initial: string | null = null) {
  let value = initial;
  const storage: RefreshTokenStorage = {
    get: jest.fn(async () => value),
    set: jest.fn(async (token: string) => {
      value = token;
    }),
    clear: jest.fn(async () => {
      value = null;
    }),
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
  return { session, storage, stored: current, requests, ended };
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

  await session.signOut();

  expect(stored()).toBeNull();
  expect(session.getAccessToken()).toBeNull();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(requests).toEqual([{ path: '/auth/native/logout', body: { refreshToken: 'refresh-1' } }]);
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
  // The logout used the token the refresh was spending, which ends the whole family.
  expect(requests.map((request) => request.path)).toEqual(['/auth/native/refresh', '/auth/native/logout']);
});

it('answers a late 401 with the newer access token instead of rotating again', async () => {
  const { session, requests } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  await session.refresh('access-1');

  expect(await session.refresh('access-1')).toBe('access-2');
  expect(requests).toHaveLength(1);
});

it('rotates when the refused token is the current one', async () => {
  const { session, requests } = setUp(rotatingApi());
  await session.start({ accessToken: 'access-1', refreshToken: 'refresh-1' });

  expect(await session.refresh('access-1')).toBe('access-2');
  expect(requests).toHaveLength(1);
});
