import { getQueryClient } from '@/lib/query-client';
import { api } from '@/services/api';
import { getAuthClient } from '@/services/api/client';
import { profileQueryKey } from '@/services/profile';
import { useAuthStore } from '@/store/auth-store';
import { installFakeApi, type FakeApi } from '@/test-utils/fake-api';
import { memoryTokenStorage } from '@/test-utils/memory-token-storage';
import * as realtime from '@/services/realtime';

import { getAuthSession, register, resetAuthSessionForTests } from '..';
import {
  NotADriverError,
  resetDriverAuthForTests,
  restoreDriverSession,
  signInDriver,
  signOutDriver,
} from '../driver-auth';

jest.mock('@/services/auth/refresh-token-storage', () => ({
  refreshTokenStorage: jest.requireActual('@/test-utils/memory-token-storage').memoryTokenStorage,
}));

const PHONE = '+919876543210';
const PASSWORD = 'long enough password';

const mockSockets: { connected: boolean; active: boolean; connect: jest.Mock; disconnect: jest.Mock; removeAllListeners: jest.Mock }[] = [];
jest.mock('socket.io-client', () => ({ io: () => {
  const socket = {
    connected: false, active: false,
    connect: jest.fn(() => { socket.connected = true; socket.active = true; }),
    disconnect: jest.fn(() => { socket.connected = false; socket.active = false; }),
    removeAllListeners: jest.fn(),
  };
  mockSockets.push(socket);
  return socket;
} }));

let fake: FakeApi;

beforeAll(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
});

beforeEach(() => {
  realtime.disconnectDriverSocket();
  mockSockets.length = 0;
  fake = installFakeApi();
  memoryTokenStorage.reset();
  resetAuthSessionForTests();
  resetDriverAuthForTests();
  getQueryClient().clear();
  useAuthStore.setState({ status: 'restoring' });
});

describe('registration', () => {
  it('creates the account, ends the session it was given and stores nothing', async () => {
    const user = await register({ phone: PHONE, password: PASSWORD, displayName: 'Asha Rao' });

    expect(user).toMatchObject({ phone: PHONE, displayName: 'Asha Rao', roles: ['DRIVER'] });
    expect(fake.calls('POST', '/auth/native/register')[0]!.body).toEqual({
      phone: PHONE,
      password: PASSWORD,
      displayName: 'Asha Rao',
    });
    const [logout] = fake.calls('POST', '/auth/native/logout');
    expect(fake.isFamilyRevoked(String(logout!.body.refreshToken))).toBe(true);
    expect(memoryTokenStorage.set).not.toHaveBeenCalled();
    expect(getAuthSession().getAccessToken()).toBeNull();
  });

  it('reports a taken phone number as a 409', async () => {
    fake.addDriver(PHONE, PASSWORD);

    await expect(register({ phone: PHONE, password: PASSWORD })).rejects.toMatchObject({ status: 409 });
  });
});

describe('signInDriver', () => {
  it('cleans production cache and driver state before the winning overlapping login, discarding delayed A responses', async () => {
    fake.addDriver(PHONE, PASSWORD);
    fake.addDriver('+919876543211', PASSWORD);
    fake.addDriver('+919876543212', PASSWORD);
    await signInDriver(PHONE, PASSWORD);
    getQueryClient().setQueryData(['private-A'], { owner: 'A' });
    realtime.getDriverSocket();
    const oldSocket = mockSockets[0]!;
    expect(oldSocket.connected).toBe(true);
    const disconnect = jest.spyOn(realtime, 'disconnectDriverSocket');
    let releaseRequest!: () => void;
    const requestGate = new Promise<void>((resolve) => { releaseRequest = resolve; });
    const authClient = getAuthClient();
    // The API request is sent under A and resolves only after C has signed in.
    const originalAdapter = fake.adapter;
    const adapter = jest.spyOn(fake, 'adapter').mockImplementation(async (config) => {
      if (config.url === '/delayed-A') { await requestGate; return { data: { owner: 'A' }, status: 200, statusText: '', headers: {}, config }; }
      return originalAdapter(config);
    });
    const delayed = api.get('/delayed-A').catch((error: unknown) => error);
    let release!: () => void; let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const originalGet = jest.mocked(memoryTokenStorage.get).getMockImplementation()!;
    jest.mocked(memoryTokenStorage.get).mockImplementationOnce(async () => { entered(); await gate; return originalGet(); });
    const first = signInDriver('+919876543211', PASSWORD).catch((error: unknown) => error);
    await started;
    expect(getQueryClient().getQueryData(['private-A'])).toBeUndefined();
    expect(useAuthStore.getState().status).toBe('signedOut');
    expect(disconnect).toHaveBeenCalled();
    expect(oldSocket.disconnect).toHaveBeenCalledTimes(1);
    expect(oldSocket.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(oldSocket.connected).toBe(false);
    let secondStarted!: () => void;
    const secondBoundary = new Promise<void>((resolve) => { secondStarted = resolve; });
    const unsubscribe = getAuthSession().onEnded(secondStarted);
    const second = signInDriver('+919876543212', PASSWORD);
    await secondBoundary;
    release();
    expect(await first).toEqual(expect.objectContaining({ message: 'Session changed' }));
    await second;
    realtime.getDriverSocket();
    expect(mockSockets).toHaveLength(2);
    expect(mockSockets[1]).not.toBe(oldSocket);
    expect(oldSocket.connected).toBe(false);
    expect(mockSockets[1]!.connected).toBe(true);
    releaseRequest();
    expect(await delayed).toMatchObject({ kind: 'unknown' });
    expect(getQueryClient().getQueryData(profileQueryKey)).toMatchObject({ phone: '+919876543212' });
    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(getQueryClient().getQueryData(['private-A'])).toBeUndefined();
    unsubscribe(); adapter.mockRestore(); disconnect.mockRestore();
    void authClient;
  });
  it('persists the revocation when a superseded login cannot reach logout', async () => {
    fake.addDriver(PHONE, PASSWORD);
    fake.override((request) => request.path === '/auth/native/logout' ? { status: 500 } : undefined);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const client = getAuthClient();
    const original = client.post.bind(client);
    const spy = jest.spyOn(client, 'post').mockImplementation(async (path, data, config) => {
      if (path === '/auth/native/login') { entered(); await gate; }
      return original(path, data, config);
    });
    const signingIn = signInDriver(PHONE, PASSWORD);
    await started;
    await signOutDriver();
    release();
    await expect(signingIn).rejects.toThrow('Session changed');
    expect(await memoryTokenStorage.getLogoutIntents()).toContain('refresh-1');
    spy.mockRestore();
  });

  it('rejects a delayed login response after logout and revokes its newly issued session', async () => {
    fake.addDriver(PHONE, PASSWORD);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const client = getAuthClient();
    const original = client.post.bind(client);
    const spy = jest.spyOn(client, 'post').mockImplementation(async (path, data, config) => {
      if (path === '/auth/native/login') { entered(); await gate; }
      return original(path, data, config);
    });
    const signingIn = signInDriver(PHONE, PASSWORD);
    await started;
    await signOutDriver();
    release();
    await expect(signingIn).rejects.toThrow('Session changed');
    expect(fake.calls('POST', '/auth/native/logout')).toHaveLength(1);
    expect(fake.isFamilyRevoked('refresh-1')).toBe(true);
    expect(useAuthStore.getState().status).toBe('signedOut');
    spy.mockRestore();
  });
  it('stores the refresh token, keeps the access token in memory and loads the profile', async () => {
    fake.addDriver(PHONE, PASSWORD);

    await signInDriver(PHONE, PASSWORD);

    expect(memoryTokenStorage.peek()).toBe('refresh-1');
    expect(getAuthSession().getAccessToken()).toBe('access-1');
    expect(memoryTokenStorage.set).not.toHaveBeenCalledWith('access-1');
    expect(fake.calls('GET', '/users/me')[0]!.authorization).toBe('Bearer access-1');
    expect(getQueryClient().getQueryData(profileQueryKey)).toMatchObject({ phone: PHONE });
    expect(useAuthStore.getState().status).toBe('signedIn');
  });

  it('keeps no token in the state store', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await signInDriver(PHONE, PASSWORD);

    expect(JSON.stringify(useAuthStore.getState())).not.toMatch(/refresh-|access-/);
  });

  it('rejects wrong details without storing anything', async () => {
    fake.addDriver(PHONE, PASSWORD);

    await expect(signInDriver(PHONE, 'wrong password')).rejects.toMatchObject({ status: 401 });
    expect(memoryTokenStorage.peek()).toBeNull();
    expect(useAuthStore.getState().status).toBe('restoring');
  });

  it('turns away an account without the driver role and ends its session', async () => {
    fake.addDriver(PHONE, PASSWORD, { roles: ['HOST'] });

    await expect(signInDriver(PHONE, PASSWORD)).rejects.toBeInstanceOf(NotADriverError);
    expect(memoryTokenStorage.peek()).toBeNull();
    expect(fake.isFamilyRevoked('refresh-1')).toBe(true);
    expect(useAuthStore.getState().status).toBe('signedOut');
  });

  it('still signs in when the profile cannot be loaded yet', async () => {
    fake.addDriver(PHONE, PASSWORD);
    fake.override((request) => (request.path === '/users/me' ? { status: 403 } : undefined));

    await signInDriver(PHONE, PASSWORD);

    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(getQueryClient().getQueryState(profileQueryKey)?.status).toBe('error');
  });
});

describe('restoreDriverSession', () => {
  it('restores the new account without waiting for an older revocation to finish', async () => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);
    await memoryTokenStorage.setLogoutIntents(['old-family']);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const client = getAuthClient();
    const original = client.post.bind(client);
    const spy = jest.spyOn(client, 'post').mockImplementation(async (path, data, config) => {
      if (path === '/auth/native/logout') { await gate; throw new Error('offline'); }
      return original(path, data, config);
    });
    await restoreDriverSession();
    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(memoryTokenStorage.peek()).toBe('refresh-2');
    release();
    spy.mockRestore();
  });

  it('signs in again with the saved refresh token and saves the rotated one', async () => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);

    await restoreDriverSession();

    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(memoryTokenStorage.peek()).toBe('refresh-2');
    expect(await api.get('/users/me')).toMatchObject({ phone: PHONE });
  });

  it('shows the welcome screen when nothing is saved, without asking the API', async () => {
    await restoreDriverSession();

    expect(useAuthStore.getState().status).toBe('signedOut');
    expect(fake.requests).toHaveLength(0);
  });

  it('deletes a saved token that the API refuses', async () => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);
    fake.override((request) =>
      request.path === '/auth/native/refresh' ? { status: 401, data: { message: 'x' } } : undefined,
    );

    await restoreDriverSession();

    expect(useAuthStore.getState().status).toBe('signedOut');
    expect(memoryTokenStorage.peek()).toBeNull();
  });

  it('offers to try again, keeping the token, when the refresh is rate limited', async () => {
    memoryTokenStorage.reset('refresh-saved');
    fake.override(() => ({ status: 429, data: { message: 'Too many requests' } }));

    await restoreDriverSession();

    expect(useAuthStore.getState().status).toBe('unreachable');
    expect(memoryTokenStorage.peek()).toBe('refresh-saved');
  });

  it('keeps the saved token when the API cannot be reached', async () => {
    memoryTokenStorage.reset('refresh-saved');
    fake.setOffline(true);

    await restoreDriverSession();

    expect(useAuthStore.getState().status).toBe('unreachable');
    expect(memoryTokenStorage.peek()).toBe('refresh-saved');
  });
});

describe('requests after sign-in', () => {
  beforeEach(async () => {
    fake.addDriver(PHONE, PASSWORD);
    await signInDriver(PHONE, PASSWORD);
    fake.requests.length = 0;
  });

  it('refresh once after a 401 and repeat the request once', async () => {
    fake.expireAccessTokens();

    expect(await api.get('/users/me')).toMatchObject({ phone: PHONE });

    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      'GET /users/me',
      'POST /auth/native/refresh',
      'GET /users/me',
    ]);
    expect(fake.requests[2]!.authorization).toBe('Bearer access-2');
    expect(memoryTokenStorage.peek()).toBe('refresh-2');
  });

  it('share one refresh between concurrent requests', async () => {
    fake.expireAccessTokens();

    const results = await Promise.all([api.get('/users/me'), api.get('/users/me'), api.get('/users/me')]);

    expect(results).toHaveLength(3);
    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(1);
    expect(fake.isFamilyRevoked('refresh-2')).toBe(false);
  });

  it('rotates an opaque replacement token whose expiry cannot be verified', async () => {
    fake.expireAccessTokens();
    await api.get('/users/me');
    fake.requests.length = 0;

    // A request that was sent with the old token and answered late.
    await getAuthSession().refresh('access-1');

    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(1);
  });

  it('rotates before retrying a delayed 401 when the replacement token is opaque', async () => {
    fake.expireAccessTokens();
    await api.get('/users/me');
    fake.requests.length = 0;
    await expect(api.get('/users/me', { headers: { Authorization: 'Bearer access-1' } })).resolves.toMatchObject({ phone: PHONE });
    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(1);
    expect(fake.calls('GET', '/users/me').map((request) => request.authorization)).toEqual(['Bearer access-1', 'Bearer access-3']);
  });

  it('do not refresh for errors that a refresh cannot fix', async () => {
    fake.override((request) => (request.path === '/users/me' ? { status: 500 } : undefined));

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 500 });
    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(0);
  });

  it('end the session without looping when the refresh is refused', async () => {
    fake.expireAccessTokens();
    fake.override((request) =>
      request.path === '/auth/native/refresh' ? { status: 401, data: { message: 'x' } } : undefined,
    );

    await expect(api.get('/users/me')).rejects.toMatchObject({ kind: 'unknown' });

    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(1);
    expect(fake.calls('GET', '/users/me')).toHaveLength(1);
    expect(memoryTokenStorage.peek()).toBeNull();
    expect(useAuthStore.getState().status).toBe('signedOut');
    expect(getQueryClient().getQueryData(profileQueryKey)).toBeUndefined();
  });

  it('retry only once when the repeated request fails again', async () => {
    fake.override((request) =>
      request.path === '/users/me' ? { status: 401, data: { message: 'x' } } : undefined,
    );

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401 });

    expect(fake.calls('GET', '/users/me')).toHaveLength(2);
    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(1);
  });
});

describe('signOutDriver', () => {
  it('shows logout as pending until the secure intent and server result are known', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await signInDriver(PHONE, PASSWORD);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const setIntents = jest.mocked(memoryTokenStorage.setLogoutIntents);
    const original = setIntents.getMockImplementation()!;
    setIntents.mockImplementationOnce(async (tokens) => { entered(); await gate; await original(tokens); });
    const logout = signOutDriver();
    await started;
    expect(useAuthStore.getState().status).toBe('signingOut');
    expect(getAuthSession().getAccessToken()).toBeNull();
    release();
    expect((await logout).persistence).toBe('confirmed');
    expect(useAuthStore.getState().status).toBe('signedOut');
  });

  it('does not sign out a new driver when the previous logout response arrives late', async () => {
    fake.addDriver(PHONE, PASSWORD);
    fake.addDriver('+919876543211', PASSWORD);
    await signInDriver(PHONE, PASSWORD);
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const client = getAuthClient();
    const original = client.post.bind(client);
    const spy = jest.spyOn(client, 'post').mockImplementation(async (path, data, config) => {
      if (path === '/auth/native/logout') { entered(); await gate; }
      return original(path, data, config);
    });
    const oldLogout = signOutDriver();
    await started;
    await signInDriver('+919876543211', PASSWORD);
    release(); await oldLogout;
    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(getAuthSession().getAccessToken()).not.toBeNull();
    spy.mockRestore();
  });
  it('ends the session on the server and clears tokens and cached data', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await signInDriver(PHONE, PASSWORD);

    await signOutDriver();

    expect(fake.calls('POST', '/auth/native/logout')[0]!.body).toEqual({ refreshToken: 'refresh-1' });
    expect(fake.isFamilyRevoked('refresh-1')).toBe(true);
    expect(memoryTokenStorage.peek()).toBeNull();
    expect(getAuthSession().getAccessToken()).toBeNull();
    expect(getQueryClient().getQueryData(profileQueryKey)).toBeUndefined();
    expect(useAuthStore.getState().status).toBe('signedOut');
  });

  it('signs out on the device when the API cannot be reached', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await signInDriver(PHONE, PASSWORD);
    fake.setOffline(true);

    await signOutDriver();

    expect(memoryTokenStorage.peek()).toBeNull();
    expect(useAuthStore.getState().status).toBe('signedOut');
  });
});
