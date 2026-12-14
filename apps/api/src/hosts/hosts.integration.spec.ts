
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

process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TOKEN_TTL_DAYS = '1';

describe('Host property ownership HTTP security', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let hostAToken: string;
  let hostBToken: string;

  const stamp = String(Date.now()).slice(-6);

  const emails = [
    `property-host-a-${stamp}@example.test`,
    `property-host-b-${stamp}@example.test`,
  ];

  beforeAll(async () => {
    const { AppModule } = await import('../app.module.js');
    const { HttpExceptionFilter } = await import(
      '../common/http-exception.filter.js'
    );

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();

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

    const registerHost = async (
      phone: string,
      email: string,
    ): Promise<string> => {
      const response = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          phone,
          email,
          password: 'CorrectHorseBatteryStaple1',
          role: 'HOST',
        })
        .expect(201);

      return response.body.accessToken;
    };

    hostAToken = await registerHost(
      `+918111${stamp}`,
      emails[0],
    );

    hostBToken = await registerHost(
      `+918222${stamp}`,
      emails[1],
    );
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.hostProperty.deleteMany({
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

  it('prevents one host from updating another host property', async () => {
    // Host B creates a private property.
    const created = await request(app.getHttpServer())
      .post('/v1/host/properties')
      .set('Authorization', `Bearer ${hostBToken}`)
      .send({
        name: 'Host B Private Property',
        description: 'Original private property description',
        accessNotes: 'Original access instructions',
        parkingCapacity: 2,
      })
      .expect(201);

    const propertyId = created.body.id;

    expect(propertyId).toBeDefined();

    // Host A attempts to modify Host B's property.
    await request(app.getHttpServer())
      .patch(`/v1/host/properties/${propertyId}`)
      .set('Authorization', `Bearer ${hostAToken}`)
      .send({
        name: 'Hijacked Property',
        description: 'Unauthorized modification',
        accessNotes: 'Unauthorized access instructions',
        parkingCapacity: 99,
      })
      .expect(404);

    // Confirm the original database record remains unchanged.
    const property = await prisma.hostProperty.findUnique({
      where: {
        id: propertyId,
      },
    });

    expect(property).toMatchObject({
      id: propertyId,
      name: 'Host B Private Property',
      description: 'Original private property description',
      accessNotes: 'Original access instructions',
      parkingCapacity: 2,
    });

    // Host A must not see Host B's property in their own property list.
    const hostAProperties = await request(app.getHttpServer())
      .get('/v1/host/properties')
      .set('Authorization', `Bearer ${hostAToken}`)
      .expect(200);

    expect(
      hostAProperties.body.some(
        (item: { id: string }) => item.id === propertyId,
      ),
    ).toBe(false);

    // Host B must still be able to see their own unchanged property.
    const hostBProperties = await request(app.getHttpServer())
      .get('/v1/host/properties')
      .set('Authorization', `Bearer ${hostBToken}`)
      .expect(200);

    expect(hostBProperties.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: propertyId,
          name: 'Host B Private Property',
          parkingCapacity: 2,
        }),
      ]),
    );
  });
});
