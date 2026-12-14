import { beforeEach, describe, expect, it, vi } from 'vitest';

const redisState = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  fail: false,
}));

vi.mock('ioredis', () => {
  class MockRedis {
    status = 'ready';

    on(): this {
      return this;
    }

    async connect(): Promise<void> {}

    async eval(
      _script: string,
      _keyCount: number,
      key: string,
      _windowMs: string,
    ): Promise<[number, number]> {
      if (redisState.fail) {
        throw new Error('redis unavailable');
      }
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return [count, 60_000];
    }

    async quit(): Promise<'OK'> {
      return 'OK';
    }

    disconnect(): void {}
  }

  return { Redis: MockRedis };
});

import { RateLimitMiddleware } from './rate-limit.middleware.js';

function makeResponse() {
  const headers = new Map<string, string>();
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    headers,
    setHeader(name: string, value: string) {
      headers.set(name, value);
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return response;
}

function makeRequest(path = '/v1/api/example', method = 'GET') {
  return {
    path,
    originalUrl: path,
    method,
    ip: '192.0.2.10',
    socket: { remoteAddress: '192.0.2.10' },
  };
}

describe('RateLimitMiddleware', () => {
  beforeEach(() => {
    redisState.counts.clear();
    redisState.fail = false;
  });

  it('applies the configured shared default limit', async () => {
    const middleware = new RateLimitMiddleware({
      getOrThrow: () => 'redis://localhost:6379',
      get: (_key: string, fallback: string) => fallback,
    } as never);

    const next = vi.fn();
    for (let index = 0; index < 120; index += 1) {
      await middleware.use(
        makeRequest() as never,
        makeResponse() as never,
        next,
      );
    }

    const response = makeResponse();
    await middleware.use(
      makeRequest() as never,
      response as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(120);
    expect(response.statusCode).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
  });

  it('applies the stricter login limit', async () => {
    const middleware = new RateLimitMiddleware({
      getOrThrow: () => 'redis://localhost:6379',
      get: (_key: string, fallback: string) => fallback,
    } as never);

    const next = vi.fn();
    for (let index = 0; index < 5; index += 1) {
      await middleware.use(
        makeRequest('/v1/auth/login', 'POST') as never,
        makeResponse() as never,
        next,
      );
    }

    const response = makeResponse();
    await middleware.use(
      makeRequest('/v1/auth/login', 'POST') as never,
      response as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(5);
    expect(response.statusCode).toBe(429);
  });

  it('fails closed when Redis is unavailable', async () => {
    redisState.fail = true;
    const middleware = new RateLimitMiddleware({
      getOrThrow: () => 'redis://localhost:6379',
      get: (_key: string, fallback: string) => fallback,
    } as never);

    const next = vi.fn();
    const response = makeResponse();
    await middleware.use(
      makeRequest() as never,
      response as never,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(503);
  });
});
