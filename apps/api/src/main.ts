
import 'reflect-metadata';

import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

import { AppModule } from './app.module.js';
import { isProduction, parseOrigins } from './common/environment.js';
import { hardenHttp } from './common/http-hardening.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  const origins = parseOrigins(config.get<string>('CORS_ORIGINS', ''));

  const rawPort = config.get<string>('PORT', '3000');
  const port = Number(rawPort);

  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('PORT must be a valid TCP port number.');
  }

  hardenHttp(app, {
    production: isProduction({ NODE_ENV: config.get<string>('NODE_ENV') }),
    trustProxyHops: config.get<string>('TRUST_PROXY_HOPS', '0'),
  });

  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    credentials: true,
  });

  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.useGlobalFilters(new HttpExceptionFilter());

  app.setGlobalPrefix('v1');

  await app.listen(port, '0.0.0.0');

  console.log(`ChargeShare API listening on port ${port}`);
}

void bootstrap();
