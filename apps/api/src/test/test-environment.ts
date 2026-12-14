/**
 * Points a test process at dedicated infrastructure so that a plain
 * `vitest run` can never read or write development data.
 *
 * TEST_DATABASE_URL / TEST_REDIS_URL win when set. Otherwise the configured
 * database name gets a `_test` suffix and Redis moves to logical database 1.
 */
export function resolveTestEnvironment(
  env: Record<string, string | undefined>,
): { databaseUrl?: string; redisUrl?: string } {
  return {
    databaseUrl: testDatabaseUrl(env),
    redisUrl: testRedisUrl(env),
  };
}

function testDatabaseUrl(
  env: Record<string, string | undefined>,
): string | undefined {
  const source = env.TEST_DATABASE_URL ?? env.DATABASE_URL;
  if (!source) return undefined;

  const url = new URL(source);
  if (!url.pathname.endsWith('_test')) {
    if (env.TEST_DATABASE_URL) {
      throw new Error('TEST_DATABASE_URL must name a database ending in _test');
    }
    url.pathname = `${url.pathname}_test`;
  }
  return url.toString();
}

function testRedisUrl(
  env: Record<string, string | undefined>,
): string | undefined {
  if (env.TEST_REDIS_URL) return env.TEST_REDIS_URL;
  if (!env.REDIS_URL) return undefined;

  const url = new URL(env.REDIS_URL);
  if (Number(url.pathname.slice(1) || 0) === 0) url.pathname = '/1';
  return url.toString();
}
