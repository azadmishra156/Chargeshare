import { getQueryClient } from '@/lib/query-client';
import { api } from '@/services/api';
import { profileQueryKey } from '@/services/profile';
import { useAuthStore } from '@/store/auth-store';
import { installFakeApi, type FakeApi } from '@/test-utils/fake-api';
import { memoryTokenStorage } from '@/test-utils/memory-token-storage';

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

let fake: FakeApi;

beforeAll(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
});

beforeEach(() => {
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

  it('reuse a newer access token for a request that raced the refresh', async () => {
    fake.expireAccessTokens();
    await api.get('/users/me');
    fake.requests.length = 0;

    // A request that was sent with the old token and answered late.
    await getAuthSession().refresh('access-1');

    expect(fake.calls('POST', '/auth/native/refresh')).toHaveLength(0);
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

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401 });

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
