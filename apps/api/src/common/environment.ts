const MAX_PROXY_HOPS = 10;
const MIN_SECRET_BYTES = 32;

/**
 * Validates the configuration at startup, so a mistake stops the API instead of
 * weakening it. Messages name the variable and never repeat its value.
 */
export function validateEnvironment(
  config: Record<string, unknown>,
): Record<string, unknown> {
  for (const key of ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'REDIS_URL']) {
    if (!text(config, key)) throw new Error(`${key} must be configured.`);
  }

  requireProtocol(config, 'DATABASE_URL', ['postgresql:', 'postgres:']);
  requireProtocol(config, 'REDIS_URL', ['redis:', 'rediss:']);
  if (Buffer.byteLength(text(config, 'JWT_ACCESS_SECRET')) < MIN_SECRET_BYTES) {
    throw new Error(
      `JWT_ACCESS_SECRET must be at least ${MIN_SECRET_BYTES} bytes long.`,
    );
  }
  for (const key of ['JWT_ACCESS_TTL_SECONDS', 'REFRESH_TOKEN_TTL_DAYS']) {
    const value = text(config, key);
    if (value && !/^[1-9]\d{0,8}$/.test(value)) {
      throw new Error(`${key} must be a positive integer.`);
    }
  }
  parseProxyHops(text(config, 'TRUST_PROXY_HOPS'));

  const origins = parseOrigins(text(config, 'CORS_ORIGINS'));
  if (isProduction(config)) {
    if (!origins.length) {
      throw new Error('CORS_ORIGINS must be configured in production.');
    }
    if (origins.some((origin) => !origin.startsWith('https://'))) {
      throw new Error('CORS_ORIGINS must use https:// in production.');
    }
    if (text(config, 'RATE_LIMIT_DISABLED').toLowerCase() === 'true') {
      throw new Error('RATE_LIMIT_DISABLED cannot be used in production.');
    }
    if (text(config, 'OBJECT_STORAGE_ENDPOINT')) {
      requireProtocol(config, 'OBJECT_STORAGE_ENDPOINT', ['https:']);
    }
  }
  return config;
}

export function isProduction(config: Record<string, unknown>): boolean {
  return text(config, 'NODE_ENV') === 'production';
}

/** Splits CORS_ORIGINS and refuses anything that is not an exact origin. */
export function parseOrigins(value: string): string[] {
  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  for (const origin of origins) {
    const url = URL.canParse(origin) ? new URL(origin) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.origin !== origin) {
      throw new Error(
        'CORS_ORIGINS must list exact origins such as https://app.example.com.',
      );
    }
  }
  return origins;
}

/**
 * How many proxies in front of the API may be believed about the client's IP.
 * Too high a number lets clients spoof their address and avoid IP limits.
 */
export function parseProxyHops(value: string): number {
  const hops = Number(value || '0');
  if (!Number.isInteger(hops) || hops < 0 || hops > MAX_PROXY_HOPS) {
    throw new Error(
      `TRUST_PROXY_HOPS must be an integer between 0 and ${MAX_PROXY_HOPS}.`,
    );
  }
  return hops;
}

function text(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  return typeof value === 'string' ? value.trim() : '';
}

function requireProtocol(
  config: Record<string, unknown>,
  key: string,
  protocols: string[],
): void {
  const value = text(config, key);
  if (!URL.canParse(value) || !protocols.includes(new URL(value).protocol)) {
    const allowed = protocols.map((protocol) => `${protocol}//`).join(' or ');
    throw new Error(`${key} must be a valid ${allowed} URL.`);
  }
}
