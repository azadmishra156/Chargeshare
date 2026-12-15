import {
  Inject,
  Injectable,
  Logger,
  type NestMiddleware,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { Redis } from 'ioredis';
import { createHash } from 'node:crypto';

type RateRule = {
  limit: number;
  windowMs: number;
};

/** Answers without Redis, so orchestration probes survive an outage. */
const HEALTH_PATH = '/v1/health';

/** Web and native routes of one action share a limit, so neither doubles it. */
function isAuthRoute(path: string, action: string): boolean {
  return path.endsWith(`/auth/${action}`) || path.endsWith(`/auth/native/${action}`);
}

const RATE_RULES: Array<{ matches: (path: string, method: string) => boolean; rule: RateRule; name: string }> = [
  { name: 'auth-login', matches: (p, m) => m === 'POST' && isAuthRoute(p, 'login'), rule: { limit: 5, windowMs: 60_000 } },
  { name: 'auth-register', matches: (p, m) => m === 'POST' && isAuthRoute(p, 'register'), rule: { limit: 3, windowMs: 60_000 } },
  { name: 'auth-refresh', matches: (p, m) => m === 'POST' && isAuthRoute(p, 'refresh'), rule: { limit: 10, windowMs: 60_000 } },
  // Unauthenticated and runs an Argon2 check, like refresh.
  { name: 'auth-native-logout', matches: (p, m) => m === 'POST' && p.endsWith('/auth/native/logout'), rule: { limit: 10, windowMs: 60_000 } },
  { name: 'verification-upload', matches: (p, m) => m === 'POST' && p.endsWith('/host/verification-documents'), rule: { limit: 5, windowMs: 3_600_000 } },
  { name: 'emergency-create', matches: (p, m) => m === 'POST' && p.endsWith('/emergency/requests'), rule: { limit: 5, windowMs: 60_000 } },
];

const INCREMENT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { current, ttl }
`;

/** Express routing ignores case and a trailing slash, so the rules must too. */
function routedPath(path: string): string {
  return path.toLowerCase().replace(/\/+$/, '') || '/';
}

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly logger = new Logger(RateLimitMiddleware.name);
  private readonly redis: Redis;
  private readonly defaultRule: RateRule;
  private readonly disabled: boolean;
  private connecting: Promise<void> | undefined;

  constructor(@Inject(ConfigService) config: ConfigService) {
    const redisUrl = config.getOrThrow<string>('REDIS_URL');
    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      enableOfflineQueue: false,
      retryStrategy: (attempt: number) => Math.min(attempt * 250, 2_000),
    });
    this.redis.on('error', () => {
      // Avoid logging connection strings or credentials.
      this.logger.warn('Redis rate-limit store is temporarily unavailable');
    });

    const limit = Number(config.get<string>('API_RATE_LIMIT', '120'));
    const windowMs = Number(config.get<string>('API_RATE_WINDOW_MS', '60000'));
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1000) {
      throw new Error('API_RATE_LIMIT and API_RATE_WINDOW_MS must be valid positive integers.');
    }
    this.defaultRule = { limit, windowMs };
    this.disabled =
      config.get<string>('RATE_LIMIT_DISABLED', 'false').toLowerCase() ===
      'true';
  }

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (this.disabled) {
      next();
      return;
    }

    const path = routedPath(
      req.path || req.originalUrl.split('?')[0] || '/',
    );
    const method = req.method.toUpperCase();
    if (path === HEALTH_PATH && (method === 'GET' || method === 'HEAD')) {
      next();
      return;
    }

    const selected = RATE_RULES.find((entry) => entry.matches(path, method));
    const rule = selected?.rule ?? this.defaultRule;
    const ruleName = selected?.name ?? 'api';
    const remoteAddress = req.ip || req.socket.remoteAddress || 'unknown';
    const ipDigest = createHash('sha256').update(remoteAddress).digest('hex');
    const key = `chargeshare:rate:${ruleName}:${ipDigest}`;

    try {
      await this.ensureConnected();
      const result = await this.redis.eval(
        INCREMENT_SCRIPT,
        1,
        key,
        String(rule.windowMs),
      ) as [number | string, number | string];

      const total = Number(result[0]);
      const ttl = Math.max(1, Number(result[1]));
      res.setHeader('RateLimit-Limit', String(rule.limit));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, rule.limit - total)));
      res.setHeader('RateLimit-Reset', String(Math.ceil(ttl / 1000)));

      if (total > rule.limit) {
        res.setHeader('Retry-After', String(Math.ceil(ttl / 1000)));
        res.status(429).json({
          statusCode: 429,
          message: 'Too many requests. Please try again later.',
        });
        return;
      }

      next();
    } catch {
      // Fail closed: authentication and other API routes must not silently
      // become unthrottled when the shared rate-limit store is unavailable.
      res.status(503).json({
        statusCode: 503,
        message: 'Service temporarily unavailable. Please try again.',
      });
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => this.redis.disconnect());
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === 'ready') {
      return;
    }

    if (!this.connecting) {
      this.connecting = this.redis.connect().finally(() => {
        this.connecting = undefined;
      });
    }

    await this.connecting;
  }
}
