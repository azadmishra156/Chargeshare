import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { VerificationStatus, UserRole } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HttpExceptionFilter } from '../common/http-exception.filter.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('Administrator host and charger verification HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminId: string;
  let hostId: string;
  let hostToken: string;
  let adminToken: string;
  let profileId: string;
  let chargerId: string;
  let documentId: string;
  const suffix = randomUUID();

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    app.setGlobalPrefix('v1');
    await app.init();
    prisma = app.get(PrismaService);

    const register = async (role: 'DRIVER' | 'HOST', label: string) => {
      const response = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          phone: `+91${Math.floor(6000000000 + Math.random() * 3999999999)}`,
          email: `verification-${label}-${suffix}@example.test`,
          password: 'CorrectHorseBatteryStaple1',
          role,
        })
        .expect(201);
      return { id: response.body.user.id as string, token: response.body.accessToken as string };
    };

    const host = await register('HOST', 'host');
    const administrator = await register('DRIVER', 'admin');
    hostId = host.id;
    hostToken = host.token;
    adminId = administrator.id;
    await prisma.user.update({
      where: { id: adminId },
      data: { roles: { set: [UserRole.DRIVER, UserRole.ADMIN] } },
    });
    const login = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ phone: (await prisma.user.findUniqueOrThrow({ where: { id: adminId } })).phone, password: 'CorrectHorseBatteryStaple1' })
      .expect(200);
    adminToken = login.body.accessToken as string;

    const profile = await request(app.getHttpServer())
      .post('/v1/host/profile')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ displayName: 'Synthetic review host' })
      .expect(201);
    profileId = profile.body.id as string;
    const document = await prisma.hostVerificationDocument.create({
      data: {
        profileId,
        storageKey: `host-verification/${profileId}/${suffix}.pdf`,
        contentType: 'application/pdf',
        byteSize: 12,
        sha256: 'a'.repeat(64),
      },
    });
    documentId = document.id;

    const charger = await request(app.getHttpServer())
      .post('/v1/host/chargers')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Synthetic City Mall EV Charger',
        addressLine1: '12 Private Test Lane',
        locality: 'Test locality', city: 'Pune', state: 'Maharashtra',
        postalCode: '411001', latitude: 18.52, longitude: 73.85,
        access: 'PRIVATE', powerType: 'AC', pricePerKwhPaise: 1000,
        parkingCapacity: 1,
        connectors: [{ type: 'TYPE_2_AC', maxPowerKw: 7.2, quantity: 1 }],
      })
      .expect(201);
    chargerId = charger.body.id as string;
  }, 30_000);

  afterAll(async () => {
    if (prisma) {
      if (chargerId) await prisma.charger.deleteMany({ where: { id: chargerId } });
      if (documentId) await prisma.hostVerificationDocument.deleteMany({ where: { id: documentId } });
      const ids = [adminId, hostId].filter(Boolean);
      if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    if (app) await app.close();
  });

  it('requires ADMIN and exposes pending review without storage keys', async () => {
    await request(app.getHttpServer()).get('/v1/admin/verifications/hosts').expect(401);
    await request(app.getHttpServer())
      .get('/v1/admin/verifications/hosts')
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(403);

    const pending = await request(app.getHttpServer())
      .get('/v1/admin/verifications/hosts')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const profile = pending.body.find((item: { id: string }) => item.id === profileId);
    expect(profile.verification).toBe(VerificationStatus.PENDING);
    expect(profile.documents[0]).toMatchObject({ id: documentId, status: VerificationStatus.PENDING });
    expect(JSON.stringify(profile)).not.toContain('storageKey');

    const chargers = await request(app.getHttpServer())
      .get('/v1/admin/verifications/chargers')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(chargers.body.find((item: { id: string }) => item.id === chargerId)).toMatchObject({
      verification: VerificationStatus.PENDING,
      addressLine1: '12 Private Test Lane',
    });
  });

  it('approves a host and charger through guarded review routes', async () => {
    await request(app.getHttpServer())
      .patch(`/v1/admin/verifications/hosts/${profileId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED' })
      .expect(200);
    const host = await prisma.hostProfile.findUniqueOrThrow({ where: { id: profileId } });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: hostId } });
    const document = await prisma.hostVerificationDocument.findUniqueOrThrow({ where: { id: documentId } });
    expect(host.verification).toBe(VerificationStatus.VERIFIED);
    expect(user.verificationStatus).toBe(VerificationStatus.VERIFIED);
    expect(document.status).toBe(VerificationStatus.VERIFIED);

    await request(app.getHttpServer())
      .patch(`/v1/admin/verifications/chargers/${chargerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'VERIFIED' })
      .expect(200);
    const charger = await prisma.charger.findUniqueOrThrow({ where: { id: chargerId } });
    expect(charger.verification).toBe(VerificationStatus.VERIFIED);
    expect(charger.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .patch(`/v1/admin/verifications/hosts/${profileId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'REJECTED' })
      .expect(409);
  });
});
