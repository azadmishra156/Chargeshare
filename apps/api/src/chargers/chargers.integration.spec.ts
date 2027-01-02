
import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TOKEN_TTL_DAYS = '1';

describe('Host and charger HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageService;
  let hostToken: string;
  let otherHostToken: string;
  let driverToken: string;
  let propertyId: string;
  let chargerId: string;

  const stamp = String(Date.now()).slice(-6);

  const emails = [
    `host-${stamp}@example.test`,
    `host2-${stamp}@example.test`,
    `driver-${stamp}@example.test`,
  ];

  beforeAll(async () => {
    const { AppModule } = await import('../app.module.js');
    const { HttpExceptionFilter } = await import(
      '../common/http-exception.filter.js'
    );

    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = mod.createNestApplication();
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

    await app.init();

    prisma = app.get(PrismaService);
    storage = app.get(StorageService);

    const register = async (
      phone: string,
      email: string,
      role: 'HOST' | 'DRIVER',
    ) =>
      (
        await request(app.getHttpServer())
          .post('/v1/auth/register')
          .send({
            phone,
            email,
            password: 'CorrectHorseBatteryStaple1',
            role,
          })
          .expect(201)
      ).body.accessToken;

    hostToken = await register(`+918111${stamp}`, emails[0], 'HOST');
    otherHostToken = await register(
      `+918222${stamp}`,
      emails[1],
      'HOST',
    );
    driverToken = await register(
      `+918333${stamp}`,
      emails[2],
      'DRIVER',
    );
  });

  afterAll(async () => {
    if (prisma) {
      const documents = await prisma.hostVerificationDocument.findMany({
        where: {
          profile: {
            user: {
              email: {
                in: emails,
              },
            },
          },
        },
        select: {
          storageKey: true,
        },
      });

      if (storage) {
        for (const document of documents) {
          await storage.deleteObject(document.storageKey);
        }
      }

      await prisma.charger.deleteMany({
        where: {
          host: {
            email: {
              in: emails,
            },
          },
        },
      });

      await prisma.user.deleteMany({
        where: {
          email: {
            in: emails,
          },
        },
      });
    }

    if (app) {
      await app.close();
    }
  });

  it('creates a host profile, property, and securely uploads a verification document', async () => {
    await request(app.getHttpServer())
      .post('/v1/host/profile')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        displayName: 'Verified Host',
        description: 'Private driveway',
      })
      .expect(201);

    const property = await request(app.getHttpServer())
      .post('/v1/host/properties')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        name: 'Home Parking',
        parkingCapacity: 2,
      })
      .expect(201);

    propertyId = property.body.id;

    const pdfBuffer = Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF',
    );

    const upload = await request(app.getHttpServer())
      .post('/v1/host/verification-documents')
      .set('Authorization', `Bearer ${hostToken}`)
      .attach('file', pdfBuffer, {
        filename: 'verification.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(upload.body).not.toHaveProperty('storageKey');
    expect(upload.body).not.toHaveProperty('profileId');
    expect(upload.body.contentType).toBe('application/pdf');
    expect(upload.body.byteSize).toBe(pdfBuffer.length);
    expect(upload.body.sha256).toMatch(/^[a-f0-9]{64}$/);

    const profile = await request(app.getHttpServer())
      .get('/v1/host/profile')
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);

    expect(profile.body.documents).toHaveLength(1);
    expect(profile.body.documents[0]).not.toHaveProperty('storageKey');
    expect(profile.body.verification).toBe('PENDING');
  });

  it('denies drivers and rejects invalid charger specifications', async () => {
    await request(app.getHttpServer())
      .get('/v1/host/properties')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/v1/host/chargers')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Bad',
        addressLine1: '1 Test',
        locality: 'Test',
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        latitude: 18.52,
        longitude: 73.85,
        access: 'PRIVATE',
        powerType: 'AC',
        pricePerKwhPaise: 1000,
        parkingCapacity: 1,
        connectors: [],
      })
      .expect(400);
  });

  it('rejects address-like public titles on create and update with a clear validation error', async () => {
    const payload = {
      title: 'EV Charger Near City Mall',
      addressLine1: '12 Main Street',
      locality: 'Kothrud', city: 'Pune', state: 'Maharashtra', postalCode: '411038',
      latitude: 18.5074, longitude: 73.8077, access: 'PRIVATE', powerType: 'AC',
      pricePerKwhPaise: 1200, parkingCapacity: 1,
      connectors: [{ type: 'TYPE_2_AC', maxPowerKw: 7.2, quantity: 1 }],
    };
    const rejectedCreate = await request(app.getHttpServer())
      .post('/v1/host/chargers').set('Authorization', `Bearer ${hostToken}`)
      .send({ ...payload, title: '12 Main Street Charger' }).expect(400);
    expect(JSON.stringify(rejectedCreate.body)).toContain(
      'Public charger titles must not include private street addresses.',
    );

    const created = await request(app.getHttpServer())
      .post('/v1/host/chargers').set('Authorization', `Bearer ${hostToken}`)
      .send(payload).expect(201);
    await request(app.getHttpServer())
      .patch(`/v1/host/chargers/${created.body.id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'B-14 MG Rd EV Charger' }).expect(400);
    await prisma.charger.delete({ where: { id: created.body.id } });
  });

  it('creates, restricts, updates, deactivates, and publishes only verified chargers', async () => {
    const created = await request(app.getHttpServer())
      .post('/v1/host/chargers')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        propertyId,
        title: 'Driveway AC/DC',
        addressLine1: '1 Test Lane',
        locality: 'Kothrud',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411038',
        latitude: 18.5074,
        longitude: 73.8077,
        access: 'PRIVATE',
        powerType: 'AC_DC',
        pricePerKwhPaise: 1200,
        parkingFeePaise: 100,
        parkingCapacity: 2,
        vehicleAccessInfo: 'Sedans and SUVs',
        connectors: [
          {
            type: 'TYPE_2_AC',
            maxPowerKw: 7.2,
            quantity: 1,
          },
          {
            type: 'CCS_2',
            maxPowerKw: 50,
            quantity: 1,
          },
        ],
      })
      .expect(201);

    chargerId = created.body.id;

    expect(created.body.verification).toBe('PENDING');
    expect(created.body.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .patch(`/v1/host/chargers/${chargerId}`)
      .set('Authorization', `Bearer ${otherHostToken}`)
      .send({
        title: 'Hijack',
      })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/chargers')
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.some(
            (charger: { id: string }) => charger.id === chargerId,
          ),
        ).toBe(false);
      });

    await request(app.getHttpServer())
      .patch(`/v1/host/chargers/${chargerId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        title: 'Updated Charger',
        status: 'ACTIVE',
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body.title).toBe('Updated Charger');
      });

    await prisma.charger.update({
      where: {
        id: chargerId,
      },
      data: {
        verification: 'VERIFIED',
      },
    });

    await request(app.getHttpServer())
      .post(`/v1/host/chargers/${chargerId}/confirm-availability`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({})
      .expect(201);

    const publicList = await request(app.getHttpServer())
      .get('/v1/chargers')
      .expect(200);

    const publicCharger = publicList.body.find(
      (charger: { id: string }) => charger.id === chargerId,
    );

    expect(publicCharger).toBeDefined();

    expect(publicCharger).toMatchObject({
      id: chargerId,
      title: 'Updated Charger',
      locality: 'Kothrud',
      city: 'Pune',
      state: 'Maharashtra',
      access: 'PRIVATE',
      powerType: 'AC_DC',
      pricePerKwhPaise: 1200,
      parkingFeePaise: 100,
      parkingCapacity: 2,
      emergencyEnabled: false,
    });

    await request(app.getHttpServer())
      .patch(`/v1/host/chargers/${chargerId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Updated verified charger' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.verification).toBe('PENDING');
        expect(body.availabilityConfirmedAt).toBeNull();
      });

    await request(app.getHttpServer())
      .get('/v1/chargers')
      .expect(200)
      .expect(({ body }) => {
        expect(body.some((charger: { id: string }) => charger.id === chargerId)).toBe(false);
      });

    expect(publicCharger.connectors).toHaveLength(2);

    const privateFields = [
      'hostId',
      'propertyId',
      'addressLine1',
      'addressLine2',
      'postalCode',
      'countryCode',
      'latitude',
      'longitude',
      'location',
      'vehicleAccessInfo',
      'description',
      'verification',
      'status',
      'availabilityConfirmedAt',
    ];

    for (const field of privateFields) {
      expect(publicCharger).not.toHaveProperty(field);
    }

    await request(app.getHttpServer())
      .post(`/v1/host/chargers/${chargerId}/deactivate`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({})
      .expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe('PAUSED');
      });

    await request(app.getHttpServer())
      .get('/v1/chargers')
      .expect(200)
      .expect(({ body }) => {
        expect(
          body.some(
            (charger: { id: string }) => charger.id === chargerId,
          ),
        ).toBe(false);
      });
  });
});
