import { describe, expect, it } from 'vitest';

import { validateEnvironment } from './environment.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/chargeshare',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 's'.repeat(32),
};
const production = {
  ...base,
  NODE_ENV: 'production',
  CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
};

describe('validateEnvironment', () => {
  it('accepts a minimal development and a complete production configuration', () => {
    expect(validateEnvironment(base)).toBe(base);
    validateEnvironment({ ...base, CORS_ORIGINS: 'http://localhost:3001' });
    validateEnvironment({
      ...production,
      TRUST_PROXY_HOPS: '1',
      OBJECT_STORAGE_ENDPOINT: 'https://storage.example.com',
    });
  });

  it.each([
    [{ DATABASE_URL: '' }, 'DATABASE_URL'],
    [{ DATABASE_URL: 'mysql://u:p@localhost/db' }, 'DATABASE_URL'],
    [{ REDIS_URL: 'localhost:6379' }, 'REDIS_URL'],
    [{ JWT_ACCESS_SECRET: 's'.repeat(31) }, 'JWT_ACCESS_SECRET'],
    [{ JWT_ACCESS_TTL_SECONDS: '15m' }, 'JWT_ACCESS_TTL_SECONDS'],
    [{ REFRESH_TOKEN_TTL_DAYS: '0' }, 'REFRESH_TOKEN_TTL_DAYS'],
    [{ TRUST_PROXY_HOPS: 'true' }, 'TRUST_PROXY_HOPS'],
    [{ TRUST_PROXY_HOPS: '-1' }, 'TRUST_PROXY_HOPS'],
    [{ CORS_ORIGINS: '*' }, 'CORS_ORIGINS'],
    [{ CORS_ORIGINS: 'https://app.example.com/' }, 'CORS_ORIGINS'],
  ])('refuses %o', (change, name) => {
    expect(() => validateEnvironment({ ...base, ...change })).toThrow(name);
  });

  it.each([
    [{ CORS_ORIGINS: '' }, 'CORS_ORIGINS'],
    [{ CORS_ORIGINS: 'http://app.example.com' }, 'CORS_ORIGINS'],
    [{ RATE_LIMIT_DISABLED: 'TRUE' }, 'RATE_LIMIT_DISABLED'],
    [{ OBJECT_STORAGE_ENDPOINT: 'http://storage.internal' }, 'OBJECT_STORAGE_ENDPOINT'],
  ])('refuses %o in production', (change, name) => {
    expect(() => validateEnvironment({ ...production, ...change })).toThrow(name);
  });

  it('never repeats a configured value in its message', () => {
    expect(() =>
      validateEnvironment({ ...base, DATABASE_URL: 'mysql://user:hunter2@host/db' }),
    ).toThrow(/^(?!.*hunter2).*$/);
  });
});
