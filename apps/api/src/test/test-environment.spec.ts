import { describe, expect, it } from 'vitest';

import { resolveTestEnvironment } from './test-environment.js';

describe('resolveTestEnvironment', () => {
  it('redirects development services to the test database and Redis index', () => {
    expect(
      resolveTestEnvironment({
        DATABASE_URL: 'postgresql://u:p@localhost:5433/chargeshare?schema=public',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toEqual({
      databaseUrl: 'postgresql://u:p@localhost:5433/chargeshare_test?schema=public',
      redisUrl: 'redis://localhost:6379/1',
    });
  });

  it('keeps a URL that already targets a test database', () => {
    const DATABASE_URL = 'postgresql://u:p@localhost:5433/chargeshare_test';
    expect(resolveTestEnvironment({ DATABASE_URL }).databaseUrl).toBe(DATABASE_URL);
  });

  it('refuses an explicit test URL that does not name a test database', () => {
    expect(() =>
      resolveTestEnvironment({
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5433/chargeshare',
      }),
    ).toThrow('_test');
  });

  it('is what this very test process runs against', () => {
    expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/_test$/);
    expect(new URL(process.env.REDIS_URL!).pathname).not.toMatch(/^\/?0?$/);
  });
});
