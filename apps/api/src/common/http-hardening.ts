import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

import { parseProxyHops } from './environment.js';

/** The API returns JSON only, so browsers may do nothing else with it. */
const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

/** Must run before other middleware, so that its errors carry the headers too. */
export function hardenHttp(
  app: NestExpressApplication,
  options: { production: boolean; trustProxyHops: string },
): void {
  app.disable('x-powered-by');
  app.set('trust proxy', parseProxyHops(options.trustProxyHops));
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.set(SECURITY_HEADERS);
    if (options.production) {
      response.set('Strict-Transport-Security', 'max-age=31536000');
    }
    next();
  });
}
