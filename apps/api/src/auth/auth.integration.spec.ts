import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import type { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';

process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TOKEN_TTL_DAYS = '1';

describe('Authentication HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accessToken: string;
  let refreshedAccessToken: string;
  const email = `auth-test-${Date.now()}@example.test`;
  const phone = `+9198765${String(Date.now()).slice(-5)}`;

  beforeAll(async () => {
    const { AppModule } = await import('../app.module.js');
    const { HttpExceptionFilter } = await import('../common/http-exception.filter.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.setGlobalPrefix('v1');
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (prisma) await prisma.user.deleteMany({ where: { email } });
    if (app) await app.close();
  });

  it('registers a HOST without exposing credential material', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ phone, email, password: 'CorrectHorseBatteryStaple1', displayName: 'Charging Host', role: 'HOST' })
      .expect(201);

    accessToken = response.body.accessToken;
    expect(response.body.user.roles).toEqual(['HOST']);
    expect(response.body).not.toHaveProperty('refreshToken');
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(response.headers['set-cookie']).toEqual(expect.arrayContaining([expect.stringContaining('HttpOnly')]));
  });

  it('protects, retrieves, and updates the current profile', async () => {
    await request(app.getHttpServer())
      .get('/v1/users/me')
      .expect(401)
      .expect(({ body }) => expect(body).toMatchObject({ statusCode: 401, error: 'UNAUTHORIZED', path: '/v1/users/me' }));
    const profile = await request(app.getHttpServer())
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(profile.body).not.toHaveProperty('passwordHash');
    expect(profile.body).not.toHaveProperty('refreshTokenHash');

    await request(app.getHttpServer())
      .patch('/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ displayName: 'Updated Host' })
      .expect(200)
      .expect(({ body }) => expect(body.displayName).toBe('Updated Host'));
  });

  it('rotates refresh tokens and revokes the session on logout', async () => {
    const agent = request.agent(app.getHttpServer());
    const login = await agent.post('/v1/auth/login').send({ phone, password: 'CorrectHorseBatteryStaple1' }).expect(200);
    const refreshed = await agent.post('/v1/auth/refresh').send({}).expect(200);
    refreshedAccessToken = refreshed.body.accessToken;
    expect(refreshedAccessToken).not.toBe(login.body.accessToken);

    await agent.post('/v1/auth/logout').set('Authorization', `Bearer ${refreshedAccessToken}`).send({}).expect(204);
    await request(app.getHttpServer())
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${refreshedAccessToken}`)
      .expect(401);
  });
  it('does not revoke a valid session family when an invalid refresh secret is submitted', async () => {
    const login = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({
        phone,
        password: 'CorrectHorseBatteryStaple1',
      })
      .expect(200);

const cookieHeader = login.headers['set-cookie'];
const cookie = Array.isArray(cookieHeader)
  ? cookieHeader
  : cookieHeader
    ? [cookieHeader]
    : [];
    const cookieValue = cookie
      .find((value) => value.startsWith('chargeshare_refresh='));

    expect(cookieValue).toBeDefined();

    const validToken = cookieValue!.split(';')[0].split('=').slice(1).join('=');
    const [sessionId] = validToken.split('.');

    const sessionBefore = await prisma.authSession.findUnique({
      where: { id: sessionId },
    });

    expect(sessionBefore).not.toBeNull();
    expect(sessionBefore!.revokedAt).toBeNull();

    const invalidToken = `${sessionId}.${randomBytes(48).toString('base64url')}`;

    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: invalidToken })
      .expect(401);

    const sessionAfter = await prisma.authSession.findUnique({
      where: { id: sessionId },
    });

    expect(sessionAfter!.revokedAt).toBeNull();

    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: validToken })
      .expect(200);
  });
});
