import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomBytes, randomInt } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';

process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TOKEN_TTL_DAYS = '1';

const PASSWORD = 'CorrectHorseBatteryStaple1';

describe('Native authentication flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const phones: string[] = [];

  const http = () => request(app.getHttpServer());
  const sessionOf = (token: string) =>
    prisma.authSession.findUniqueOrThrow({ where: { id: token.split('.')[0] } });
  const profileStatus = async (accessToken: string) =>
    (await http().get('/v1/users/me').set('Authorization', `Bearer ${accessToken}`)).status;

  async function registerNative() {
    const phone = `+919${String(randomInt(0, 1e9)).padStart(9, '0')}`;
    phones.push(phone);
    const response = await http()
      .post('/v1/auth/native/register')
      .send({ phone, password: PASSWORD, displayName: 'Native Driver' })
      .expect(201);
    return { phone, ...(response.body as { accessToken: string; refreshToken: string }) };
  }

  const refresh = (refreshToken: string) =>
    http().post('/v1/auth/native/refresh').send({ refreshToken });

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
    if (prisma) await prisma.user.deleteMany({ where: { phone: { in: phones } } });
    if (app) await app.close();
  });

  describe('registration and login', () => {
    it('return the refresh token in the body and never set a cookie', async () => {
      const { phone, refreshToken } = await registerNative();

      const login = await http().post('/v1/auth/native/login').send({ phone, password: PASSWORD }).expect(200);
      for (const body of [login.body, { refreshToken }]) {
        expect(body.refreshToken).toMatch(/^[0-9a-f-]{36}\.[\w-]{64}$/);
      }
      expect(login.body.user).toMatchObject({ phone, roles: ['DRIVER'] });
      expect(login.body.user).not.toHaveProperty('passwordHash');
      expect(login.headers['set-cookie']).toBeUndefined();
      expect(login.headers['cache-control']).toBe('no-store');
      expect(await profileStatus(login.body.accessToken)).toBe(200);
    });

    it('store only an Argon2id hash, marked as a native session', async () => {
      const { refreshToken } = await registerNative();
      const session = await sessionOf(refreshToken);

      expect(session.clientType).toBe('NATIVE');
      expect(session.refreshTokenHash).toMatch(/^\$argon2id\$/);
      expect(session.refreshTokenHash).not.toContain(refreshToken.split('.')[1]);
    });

    it('reject a wrong password and an email in place of the phone number', async () => {
      const { phone } = await registerNative();

      await http().post('/v1/auth/native/login').send({ phone, password: 'wrong password' }).expect(401);
      await http().post('/v1/auth/native/login').send({ email: 'a@example.test', password: PASSWORD }).expect(400);
    });

    it('answer an unknown phone and a wrong password alike, without echoing the password', async () => {
      const { phone } = await registerNative();
      const unknown = `+917${String(randomInt(0, 1e9)).padStart(9, '0')}`;

      const wrong = await http().post('/v1/auth/native/login').send({ phone, password: 'not the password 1' }).expect(401);
      const missing = await http().post('/v1/auth/native/login').send({ phone: unknown, password: PASSWORD }).expect(401);

      expect(wrong.body.message).toBe(missing.body.message);
      expect(JSON.stringify(wrong.body)).not.toContain('not the password 1');
      expect(JSON.stringify(missing.body)).not.toContain(PASSWORD);
    });

    it('registration returns the user and both tokens in the body, never a cookie', async () => {
      const phone = `+916${String(randomInt(0, 1e9)).padStart(9, '0')}`;
      phones.push(phone);

      const response = await http()
        .post('/v1/auth/native/register')
        .send({ phone, password: PASSWORD, displayName: 'Asha Rao' })
        .expect(201);

      expect(Object.keys(response.body).sort()).toEqual(['accessToken', 'refreshToken', 'user']);
      expect(response.body.user).toMatchObject({ phone, displayName: 'Asha Rao', roles: ['DRIVER'] });
      expect(response.body.user).not.toHaveProperty('passwordHash');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('registration refuses a phone number that is taken, on either client', async () => {
      const { phone } = await registerNative();

      const native = await http().post('/v1/auth/native/register').send({ phone, password: PASSWORD }).expect(409);
      await http().post('/v1/auth/register').send({ phone, password: PASSWORD }).expect(409);
      expect(native.body.message).not.toContain(PASSWORD);
    });

    it.each([
      ['a short password', { password: 'short' }],
      ['a non-Indian number', { phone: '+14155550123' }],
      ['an unknown field', { confirmPassword: PASSWORD }],
    ])('registration rejects %s', async (_name, override) => {
      const phone = `+916${String(randomInt(0, 1e9)).padStart(9, '0')}`;
      await http()
        .post('/v1/auth/native/register')
        .send({ phone, password: PASSWORD, ...override })
        .expect(400);
      expect(await prisma.user.findUnique({ where: { phone } })).toBeNull();
    });
  });

  describe('refresh', () => {
    it('rotates the token and ends the old session', async () => {
      const first = await registerNative();
      const second = (await refresh(first.refreshToken).expect(200)).body;
      const third = (await refresh(second.refreshToken).expect(200)).body;

      expect(new Set([first.refreshToken, second.refreshToken, third.refreshToken]).size).toBe(3);
      const old = await sessionOf(first.refreshToken);
      expect(old.revokedAt).not.toBeNull();
      expect(old.replacedBySessionId).toBe(second.refreshToken.split('.')[0]);
      expect((await sessionOf(third.refreshToken)).clientType).toBe('NATIVE');

      expect(await profileStatus(first.accessToken)).toBe(401);
      expect(await profileStatus(third.accessToken)).toBe(200);
    });

    it('ends the whole family when a rotated token is used again', async () => {
      const first = await registerNative();
      const second = (await refresh(first.refreshToken).expect(200)).body;

      await refresh(first.refreshToken).expect(401);

      await refresh(second.refreshToken).expect(401);
      expect(await profileStatus(second.accessToken)).toBe(401);
      const family = await prisma.authSession.findMany({
        where: { familyId: (await sessionOf(first.refreshToken)).familyId },
      });
      expect(family.every((session) => session.revokedAt !== null)).toBe(true);
    });

    it('fails closed when the same token is refreshed twice at once', async () => {
      const first = await registerNative();

      const answers = await Promise.all([refresh(first.refreshToken), refresh(first.refreshToken)]);

      // At most one rotation can win; the other counts as reuse and ends the family.
      expect(answers.filter((answer) => answer.status === 200).length).toBeLessThanOrEqual(1);
      const family = await prisma.authSession.findMany({
        where: { familyId: (await sessionOf(first.refreshToken)).familyId },
      });
      expect(family.every((session) => session.revokedAt !== null)).toBe(true);
      for (const answer of answers.filter((item) => item.status === 200)) {
        await refresh(answer.body.refreshToken).expect(401);
      }
    });

    it('leaves the family alone for a wrong secret', async () => {
      const { refreshToken } = await registerNative();
      const forged = `${refreshToken.split('.')[0]}.${randomBytes(48).toString('base64url')}`;

      await refresh(forged).expect(401);
      await refresh(refreshToken).expect(200);
    });

    it.each([
      ['no token', {}, 400],
      ['a short token', { refreshToken: 'short' }, 400],
      ['a malformed token', { refreshToken: 'x'.repeat(40) }, 401],
      ['an unknown session', { refreshToken: `${crypto.randomUUID()}.${'a'.repeat(64)}` }, 401],
    ])('rejects %s', async (_name, body, status) => {
      await http().post('/v1/auth/native/refresh').send(body).expect(status);
    });

    it('does not read the web cookie', async () => {
      const web = await http()
        .post('/v1/auth/register')
        .send({ phone: `+918${String(randomInt(0, 1e9)).padStart(9, '0')}`, password: PASSWORD })
        .expect(201);
      phones.push(web.body.user.phone);
      const cookie = String(web.headers['set-cookie']).split(';')[0]!;

      await http().post('/v1/auth/native/refresh').set('Cookie', cookie).send({}).expect(400);
    });
  });

  describe('web and native flows', () => {
    it('leave the web login as it was: token in an httpOnly cookie only, web session', async () => {
      const native = await registerNative();

      const web = await http().post('/v1/auth/login').send({ phone: native.phone, password: PASSWORD }).expect(200);

      expect(Object.keys(web.body).sort()).toEqual(['accessToken', 'user']);
      const cookie = String(web.headers['set-cookie']);
      expect(cookie).toMatch(/^chargeshare_refresh=/);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\/v1\/auth/);
      const webToken = cookie.split(';')[0]!.split('=').slice(1).join('=');
      expect((await sessionOf(decodeURIComponent(webToken))).clientType).toBe('WEB');
    });

    it('reject each other’s tokens without ending the other session', async () => {
      const native = await registerNative();
      const web = await http().post('/v1/auth/login').send({ phone: native.phone, password: PASSWORD }).expect(200);
      const webToken = String(web.headers['set-cookie']).split(';')[0]!.split('=').slice(1).join('=');

      await http().post('/v1/auth/refresh').send({ refreshToken: native.refreshToken }).expect(401);
      await refresh(webToken).expect(401);

      expect((await sessionOf(native.refreshToken)).revokedAt).toBeNull();
      expect((await sessionOf(webToken)).revokedAt).toBeNull();
      await refresh(native.refreshToken).expect(200);
      await http().post('/v1/auth/refresh').send({ refreshToken: webToken }).expect(200);
    });

    it('keep their own families when one of them logs out', async () => {
      const native = await registerNative();
      const agent = request.agent(app.getHttpServer());
      const web = await agent.post('/v1/auth/login').send({ phone: native.phone, password: PASSWORD }).expect(200);

      await agent.post('/v1/auth/logout').set('Authorization', `Bearer ${web.body.accessToken}`).expect(204);

      await agent.post('/v1/auth/refresh').send({}).expect(401);
      await refresh(native.refreshToken).expect(200);
    });
  });

  describe('logout', () => {
    it('ends the family, even with an expired access token', async () => {
      const first = await registerNative();
      const second = (await refresh(first.refreshToken).expect(200)).body;

      await http().post('/v1/auth/native/logout').send({ refreshToken: second.refreshToken }).expect(204);

      await refresh(second.refreshToken).expect(401);
      expect(await profileStatus(second.accessToken)).toBe(401);
      expect((await sessionOf(second.refreshToken)).revokedAt).not.toBeNull();
    });

    it('accepts a rotated token of the family, so a stale app can still sign out', async () => {
      const first = await registerNative();
      const second = (await refresh(first.refreshToken).expect(200)).body;

      await http().post('/v1/auth/native/logout').send({ refreshToken: first.refreshToken }).expect(204);

      await refresh(second.refreshToken).expect(401);
    });

    it('rejects a token it cannot verify', async () => {
      const { refreshToken } = await registerNative();
      const forged = `${refreshToken.split('.')[0]}.${randomBytes(48).toString('base64url')}`;

      await http().post('/v1/auth/native/logout').send({ refreshToken: forged }).expect(401);
      await refresh(refreshToken).expect(200);
    });
  });
});
