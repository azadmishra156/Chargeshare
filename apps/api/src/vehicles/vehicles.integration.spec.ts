
import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';

process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.REFRESH_TOKEN_TTL_DAYS = '1';

describe('Vehicle HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let driverToken: string;
  let secondDriverToken: string;
  let hostToken: string;

  let firstVehicleId: string;
  let secondVehicleId: string;

  const stamp = String(Date.now()).slice(-6);

  const driverEmail = `vehicle-driver-${stamp}@example.test`;
  const secondDriverEmail = `vehicle-driver2-${stamp}@example.test`;
  const hostEmail = `vehicle-host-${stamp}@example.test`;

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

    const driver = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        phone: `+918765${stamp}`,
        email: driverEmail,
        password: 'CorrectHorseBatteryStaple1',
        role: 'DRIVER',
      })
      .expect(201);

    driverToken = driver.body.accessToken;

    const secondDriver = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        phone: `+918654${stamp}`,
        email: secondDriverEmail,
        password: 'CorrectHorseBatteryStaple1',
        role: 'DRIVER',
      })
      .expect(201);

    secondDriverToken = secondDriver.body.accessToken;

    const host = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        phone: `+917654${stamp}`,
        email: hostEmail,
        password: 'CorrectHorseBatteryStaple1',
        role: 'HOST',
      })
      .expect(201);

    hostToken = host.body.accessToken;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: {
          email: {
            in: [driverEmail, secondDriverEmail, hostEmail],
          },
        },
      });
    }

    if (app) {
      await app.close();
    }
  });

  it('forbids HOST-only accounts from driver vehicle endpoints', async () => {
    await request(app.getHttpServer())
      .get('/v1/vehicles')
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(403)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          statusCode: 403,
          error: 'Forbidden',
        }),
      );
  });

  it('creates, lists, retrieves, and updates owned manual vehicle entries', async () => {
    const first = await request(app.getHttpServer())
      .post('/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        brand: 'Manual Brand',
        model: 'Manual Model',
        variant: 'Long Range',
        manufacturingYear: 2025,
        batteryCapacityKwh: 75,
        connectorTypes: ['TYPE_2_AC', 'CCS_2'],
        acChargingLimitKw: 11,
        dcChargingSupported: true,
        dcChargingLimitKw: 150,
      })
      .expect(201);

    firstVehicleId = first.body.id;

    expect(first.body.isDefault).toBe(true);
    expect(first.body).not.toHaveProperty('ownerId');

    const second = await request(app.getHttpServer())
      .post('/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        brand: 'Another Brand',
        model: 'City EV',
        manufacturingYear: 2024,
        batteryCapacityKwh: 32.5,
        connectorTypes: ['TYPE_2_AC'],
        acChargingLimitKw: 7.2,
        dcChargingSupported: false,
      })
      .expect(201);

    secondVehicleId = second.body.id;

    expect(second.body.isDefault).toBe(false);

    const list = await request(app.getHttpServer())
      .get('/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(list.body).toHaveLength(2);
    expect(list.body[0].id).toBe(firstVehicleId);

    await request(app.getHttpServer())
      .get(`/v1/vehicles/${secondVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.model).toBe('City EV'));

    await request(app.getHttpServer())
      .patch(`/v1/vehicles/${secondVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ dcChargingSupported: true })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/v1/vehicles/${firstVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        variant: 'Updated Range',
        acChargingLimitKw: 22,
      })
      .expect(200)
      .expect(({ body }) => expect(body.variant).toBe('Updated Range'));
  });

  it('prevents another driver from viewing or modifying vehicle records', async () => {
    // The second driver must not see the first driver's vehicles.
    const secondDriverList = await request(app.getHttpServer())
      .get('/v1/vehicles')
      .set('Authorization', `Bearer ${secondDriverToken}`)
      .expect(200);

    expect(secondDriverList.body).toHaveLength(0);

    // Another driver cannot retrieve the vehicle.
    await request(app.getHttpServer())
      .get(`/v1/vehicles/${firstVehicleId}`)
      .set('Authorization', `Bearer ${secondDriverToken}`)
      .expect(404);

    // Another driver cannot update the vehicle.
    await request(app.getHttpServer())
      .patch(`/v1/vehicles/${firstVehicleId}`)
      .set('Authorization', `Bearer ${secondDriverToken}`)
      .send({
        brand: 'Unauthorized Brand',
      })
      .expect(404);

    // Another driver cannot make the vehicle their default.
    await request(app.getHttpServer())
      .patch(`/v1/vehicles/${firstVehicleId}/default`)
      .set('Authorization', `Bearer ${secondDriverToken}`)
      .send({})
      .expect(404);

    // Another driver cannot delete the vehicle.
    await request(app.getHttpServer())
      .delete(`/v1/vehicles/${firstVehicleId}`)
      .set('Authorization', `Bearer ${secondDriverToken}`)
      .expect(404);

    // Verify the original owner still has the unchanged vehicle.
    await request(app.getHttpServer())
      .get(`/v1/vehicles/${firstVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          id: firstVehicleId,
          brand: 'Manual Brand',
          model: 'Manual Model',
          variant: 'Updated Range',
          isDefault: true,
        });
      });

    // Verify the unauthorized update did not create a vehicle.
    const ownerList = await request(app.getHttpServer())
      .get('/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(ownerList.body).toHaveLength(2);
  });

  it('changes the default vehicle and promotes a remaining vehicle after deletion', async () => {
    await request(app.getHttpServer())
      .patch(`/v1/vehicles/${secondVehicleId}/default`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({})
      .expect(200)
      .expect(({ body }) => expect(body.isDefault).toBe(true));

    await request(app.getHttpServer())
      .delete(`/v1/vehicles/${secondVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(204);

    const list = await request(app.getHttpServer())
      .get('/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(list.body).toHaveLength(1);

    expect(list.body[0]).toMatchObject({
      id: firstVehicleId,
      isDefault: true,
    });
  });
});
