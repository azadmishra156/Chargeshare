import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';

import type { AuthUser } from '@/services/auth/types';

interface Account {
  user: AuthUser;
  password: string;
}

interface RefreshRecord {
  phone: string;
  family: number;
  state: 'active' | 'used';
}

export interface RecordedRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
  authorization: string | null;
}

/**
 * A small in-memory copy of the ChargeShare auth API that behaves like the
 * real one: rotation on every refresh, reuse detection that ends the family,
 * access tokens tied to the live session, and logout by refresh token.
 */
export function createFakeApi() {
  const accounts = new Map<string, Account>();
  const refreshTokens = new Map<string, RefreshRecord>();
  /** Access token -> the refresh token of the same session. */
  const accessTokens = new Map<string, string>();
  const revokedFamilies = new Set<number>();
  const requests: RecordedRequest[] = [];
  let counter = 0;
  let families = 0;
  let offline = false;
  let overrides: ((request: RecordedRequest) => { status: number; data?: unknown } | undefined) | undefined;

  function issue(phone: string, family: number) {
    counter += 1;
    const refreshToken = `refresh-${counter}`;
    const accessToken = `access-${counter}`;
    refreshTokens.set(refreshToken, { phone, family, state: 'active' });
    accessTokens.set(accessToken, refreshToken);
    return { accessToken, refreshToken };
  }

  function revokeFamily(family: number) {
    revokedFamilies.add(family);
  }

  function liveSession(refreshToken: string | undefined) {
    const record = refreshToken ? refreshTokens.get(refreshToken) : undefined;
    return record && record.state === 'active' && !revokedFamilies.has(record.family) ? record : undefined;
  }

  const unauthorized = { status: 401, data: { statusCode: 401, message: 'Unauthorized' } };

  function handle(request: RecordedRequest): { status: number; data?: unknown } {
    const override = overrides?.(request);
    if (override) return override;
    const { method, path, body } = request;
    const key = `${method} ${path}`;

    if (key === 'POST /auth/native/register') {
      const phone = String(body.phone);
      if (accounts.has(phone)) return { status: 409, data: { message: 'An account with those details already exists' } };
      const user: AuthUser = {
        id: `user-${accounts.size + 1}`,
        phone,
        email: null,
        displayName: typeof body.displayName === 'string' ? body.displayName : null,
        roles: ['DRIVER'],
        verificationStatus: 'UNVERIFIED',
        createdAt: '2026-12-15T00:00:00.000Z',
        updatedAt: '2026-12-15T00:00:00.000Z',
      };
      accounts.set(phone, { user, password: String(body.password) });
      return { status: 201, data: { user, ...issue(phone, ++families) } };
    }

    if (key === 'POST /auth/native/login') {
      const account = accounts.get(String(body.phone));
      if (!account || account.password !== body.password) {
        return { status: 401, data: { message: 'Invalid phone number or password' } };
      }
      return { status: 200, data: { user: account.user, ...issue(account.user.phone, ++families) } };
    }

    if (key === 'POST /auth/native/refresh') {
      const record = refreshTokens.get(String(body.refreshToken));
      if (!record) return unauthorized;
      if (record.state !== 'active' || revokedFamilies.has(record.family)) {
        revokeFamily(record.family);
        return unauthorized;
      }
      record.state = 'used';
      return { status: 200, data: issue(record.phone, record.family) };
    }

    if (key === 'POST /auth/native/logout') {
      const record = refreshTokens.get(String(body.refreshToken));
      if (!record) return unauthorized;
      revokeFamily(record.family);
      return { status: 204 };
    }

    if (key === 'GET /users/me') {
      const token = request.authorization?.replace(/^Bearer /, '');
      const session = liveSession(token ? accessTokens.get(token) : undefined);
      if (!session) return unauthorized;
      return { status: 200, data: accounts.get(session.phone)!.user };
    }

    return { status: 404, data: { message: 'Not found' } };
  }

  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const authorization = config.headers?.get?.('Authorization');
    const request: RecordedRequest = {
      method: (config.method ?? 'get').toUpperCase(),
      path: config.url ?? '',
      body: typeof config.data === 'string' && config.data ? JSON.parse(config.data) : {},
      authorization: typeof authorization === 'string' ? authorization : null,
    };
    requests.push(request);
    // Lets concurrent callers start before any answer arrives.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (offline) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
    const { status, data } = handle(request);
    const response = { data, status, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, config, null, response);
    return response;
  };

  return {
    adapter,
    requests,
    addDriver(phone: string, password: string, overrides: Partial<AuthUser> = {}) {
      const user: AuthUser = {
        id: `user-${accounts.size + 1}`,
        phone,
        email: null,
        displayName: 'Asha Rao',
        roles: ['DRIVER'],
        verificationStatus: 'UNVERIFIED',
        createdAt: '2026-12-15T00:00:00.000Z',
        updatedAt: '2026-12-15T00:00:00.000Z',
        ...overrides,
      };
      accounts.set(phone, { user, password });
      return user;
    },
    /** A saved session, as a previous app launch would have left it. */
    sessionFor(phone: string) {
      return issue(phone, ++families);
    },
    /** Every access token stops working, as after 15 minutes. */
    expireAccessTokens() {
      accessTokens.clear();
    },
    isFamilyRevoked(refreshToken: string) {
      const record = refreshTokens.get(refreshToken);
      return !!record && revokedFamilies.has(record.family);
    },
    setOffline(value: boolean) {
      offline = value;
    },
    override(handler: typeof overrides) {
      overrides = handler;
    },
    calls(method: string, path: string) {
      return requests.filter((request) => request.method === method && request.path === path);
    },
  };
}

export type FakeApi = ReturnType<typeof createFakeApi>;

let current: FakeApi | undefined;

/**
 * Starts a fresh fake API and routes every axios client to it, including the
 * app's shared clients, which may have been created by an earlier test.
 */
export function installFakeApi(): FakeApi {
  current = createFakeApi();
  axios.defaults.adapter = (config) => current!.adapter(config);
  return current;
}
