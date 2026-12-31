import { AxiosError, type AxiosAdapter, type AxiosInstance } from 'axios';

import { createApiClient } from '../client';
import { ApiError, getUserMessage } from '../errors';

const ORIGIN = 'https://api.example.test';

/** A client whose requests end in the given adapter instead of the network. */
function setUp(
  adapter: AxiosAdapter,
  token: string | null = null,
  refreshAccessToken?: (refusedToken: string) => Promise<string | null>,
) {
  const spy = jest.fn(adapter);
  const client = createApiClient({ origin: ORIGIN, getAccessToken: () => token, refreshAccessToken });
  client.defaults.adapter = spy;
  return { client, spy, sentConfig: () => spy.mock.calls[0]![0] };
}

const succeed: AxiosAdapter = async (config) => ({
  data: { ok: true },
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
});

const answer =
  (status: number, data: unknown): AxiosAdapter =>
  async (config) => {
    const response = { data, status, statusText: '', headers: {}, config };
    throw new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, config, null, response);
  };

async function failureOf(client: AxiosInstance): Promise<ApiError> {
  const error: unknown = await client.post('/x', { password: 'secret' }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('requests', () => {
  it('use the origin, the API prefix and a timeout', async () => {
    const { client, sentConfig } = setUp(succeed);
    await client.get('/vehicles');

    expect(client.getUri(sentConfig())).toBe(`${ORIGIN}/v1/vehicles`);
    expect(sentConfig().timeout).toBe(15_000);
  });

  it('carry the stored token', async () => {
    const { client, sentConfig } = setUp(succeed, 'stored-token');
    await client.get('/vehicles');

    expect(sentConfig().headers.get('Authorization')).toBe('Bearer stored-token');
  });

  it('carry no token while signed out', async () => {
    const { client, sentConfig } = setUp(succeed);
    await client.get('/vehicles');

    expect(sentConfig().headers.has('Authorization')).toBe(false);
  });

  it('never leave the configured origin', async () => {
    const { client, sentConfig } = setUp(succeed, 'stored-token');
    await client.get('https://elsewhere.example.test/steal');

    expect(client.getUri(sentConfig())).toMatch(/^https:\/\/api\.example\.test\/v1\//);
  });
});

describe('after a 401', () => {
  it('captures the original session before a synchronous account switch', async () => {
    let generation = 1;
    let token = 'account-A';
    const seen: string[] = [];
    const adapter: AxiosAdapter = async (config) => {
      seen.push(String(config.headers.get('Authorization')));
      return { data: {}, status: 200, statusText: '', headers: {}, config };
    };
    const client = createApiClient({ origin: ORIGIN, getAccessToken: () => token, getSessionGeneration: () => generation });
    client.defaults.adapter = adapter;
    const request = client.post('/vehicles', { model: 'A data' });
    generation += 1; token = 'account-B';
    await expect(request).rejects.toBeDefined();
    expect(seen).toEqual(['Bearer account-A']);
  });

  it.each(['GET', 'POST'])('never retries an old account’s delayed %s under a new account', async (method) => {
    let generation = 1;
    let token = 'account-A';
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const sent = new Promise<void>((resolve) => { started = resolve; });
    const refresh = jest.fn(async () => 'account-B');
    const adapter = jest.fn<ReturnType<AxiosAdapter>, Parameters<AxiosAdapter>>(async (config) => {
      started(); await gate;
      const response = { data: {}, status: 401, statusText: '', headers: {}, config };
      throw new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, config, null, response);
    });
    const client = createApiClient({ origin: ORIGIN, getAccessToken: () => token, getSessionGeneration: () => generation, refreshAccessToken: refresh });
    client.defaults.adapter = adapter;
    const request = client.request({ method, url: '/vehicles', data: method === 'POST' ? { model: 'old-account-data' } : undefined });
    await sent;
    generation += 2; token = 'account-B';
    release();
    await expect(request).rejects.toBeDefined();
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  const unauthorizedOnce = (): AxiosAdapter => {
    let calls = 0;
    return async (config) => (calls++ === 0 ? answer(401, { message: 'expired' })(config) : succeed(config));
  };

  it('repeats the request once with a refreshed token', async () => {
    const refresh = jest.fn(async (_refused: string) => 'new-token');
    const { client, spy } = setUp(unauthorizedOnce(), 'old-token', refresh);

    await expect(client.get('/vehicles')).resolves.toMatchObject({ status: 200 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith('old-token', undefined);
    expect(spy.mock.calls[1]![0].headers.get('Authorization')).toBe('Bearer new-token');
  });

  it('gives up when the session has ended', async () => {
    const { client, spy } = setUp(unauthorizedOnce(), 'old-token', async () => null);

    await expect(client.get('/vehicles')).rejects.toMatchObject({ kind: 'http', status: 401 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does not refresh twice for one request', async () => {
    const refresh = jest.fn(async (_refused: string) => 'new-token');
    const { client, spy } = setUp(answer(401, {}), 'old-token', refresh);

    await expect(client.get('/vehicles')).rejects.toMatchObject({ status: 401 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('does not refresh for a request sent without a token', async () => {
    const refresh = jest.fn(async (_refused: string) => 'new-token');
    const { client } = setUp(answer(401, {}), null, refresh);

    await expect(client.get('/vehicles')).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('errors', () => {
  it.each([403, 500, 0])('discards a delayed %s error from a previous session', async (status) => {
    let generation = 1;
    let release!: () => void;
    let sent!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { sent = resolve; });
    const client = createApiClient({ origin: ORIGIN, getAccessToken: () => 'token', getSessionGeneration: () => generation });
    client.defaults.adapter = async (config) => {
      sent(); await gate;
      if (!status) throw new AxiosError('offline', AxiosError.ERR_NETWORK, config);
      const response = { data: { message: 'old account information' }, status, statusText: '', headers: {}, config };
      throw new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, config, null, response);
    };
    const request = client.get('/profile');
    await started; generation += 1; release();
    await expect(request).rejects.toMatchObject({ kind: 'unknown', status: undefined, details: [] });
  });

  it('keep the status and every validation message', async () => {
    const { client } = setUp(answer(400, { statusCode: 400, message: ['first', 'second'] }));

    expect(await failureOf(client)).toMatchObject({
      kind: 'http',
      status: 400,
      details: ['first', 'second'],
    });
  });

  it('accept a body that is not from the API', async () => {
    const { client } = setUp(answer(502, '<html>Bad gateway</html>'));

    expect(await failureOf(client)).toMatchObject({ kind: 'http', status: 502, details: [] });
  });

  it.each([
    [AxiosError.ERR_NETWORK, 'network'],
    [AxiosError.ECONNABORTED, 'timeout'],
    [AxiosError.ETIMEDOUT, 'timeout'],
  ])('map %s to "%s"', async (code, kind) => {
    const { client } = setUp(async (config) => {
      throw new AxiosError('failed', code, config);
    });

    expect((await failureOf(client)).kind).toBe(kind);
  });

  it('recognise a cancelled request', async () => {
    const controller = new AbortController();
    controller.abort();
    const { client } = setUp(succeed);

    await expect(client.get('/x', { signal: controller.signal })).rejects.toMatchObject({
      kind: 'cancelled',
    });
  });

  it('do not expose the request when serialised', async () => {
    const { client } = setUp(answer(401, { message: 'no' }), 'stored-token');

    expect(JSON.stringify(await failureOf(client))).not.toMatch(/secret|stored-token/);
  });
});

it('getUserMessage never shows the text of the server', () => {
  const error = new ApiError('http', 'duplicate key value', { status: 500 });

  expect(getUserMessage(error)).toBe('Something went wrong. Please try again.');
  expect(getUserMessage(new ApiError('http', 'x', { status: 429 }))).toMatch(/Too many attempts/);
});
