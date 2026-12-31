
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

describe('Nearby charger discovery', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let driverToken: string;
  let hostToken: string;
  let driverId: string;
  let hostId: string;

  const stamp = String(Date.now()).slice(-6);

  const emails = [
    `discover-driver-${stamp}@example.test`,
    `discover-host-${stamp}@example.test`,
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

    const register = async (
      phone: string,
      email: string,
      role: 'DRIVER' | 'HOST',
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
      ).body;

    const driver = await register(
      `+916111${stamp}`,
      emails[0],
      'DRIVER',
    );

    const host = await register(
      `+916222${stamp}`,
      emails[1],
      'HOST',
    );

    driverToken = driver.accessToken;
    hostToken = host.accessToken;
    driverId = driver.user.id;
    hostId = host.user.id;

    await prisma.vehicle.create({
      data: {
        ownerId: driverId,
        brand: 'Manual',
        model: 'Test',
        manufacturingYear: 2025,
        batteryCapacityKwh: 50,
        connectorTypes: ['CCS_2'],
        acChargingLimitKw: 7.2,
        dcChargingSupported: true,
        dcChargingLimitKw: 50,
        isDefault: true,
      },
    });

    const add = (
      title: string,
      latitude: number,
      longitude: number,
      data: {
        verification?: 'VERIFIED' | 'PENDING';
        availability?: boolean;
        price?: number;
        power?: number;
        city?: string;
      } = {},
    ) =>
      prisma.charger.create({
        data: {
          hostId,
          title,
          addressLine1: 'Private address',
          locality: 'Kothrud',
          city: data.city ?? 'Pune',
          state: 'Maharashtra',
          postalCode: '411038',
          latitude,
          longitude,
          access: 'PRIVATE',
          powerType: 'AC_DC',
          status: 'ACTIVE',
          verification: data.verification ?? 'VERIFIED',
          availabilityConfirmedAt:
            data.availability === false ? null : new Date(),
          pricePerKwhPaise: data.price ?? 1200,
          parkingCapacity: 1,
          vehicleAccessInfo: 'Private gate access details',
          connectors: {
            create: [
              {
                type: 'CCS_2',
                maxPowerKw: data.power ?? 50,
                quantity: 1,
              },
            ],
          },
        },
      });

    await add('Nearest compatible', 18.5204, 73.8567);
    await add('Second compatible', 18.5304, 73.8567, {
      price: 1500,
    });
    await add('Unavailable', 18.521, 73.8567, {
      availability: false,
    });
    await add('Pending', 18.522, 73.8567, {
      verification: 'PENDING',
    });
    await add('Wrong destination', 18.523, 73.8567, {
      city: 'Mumbai',
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.charger.deleteMany({
        where: {
          hostId,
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

  const nearby = (
    query = '',
    latitude = 18.5204,
    longitude = 73.8567,
    radiusMeters = 5_000,
  ) =>
    request(app.getHttpServer())
      .get(
        `/v1/discovery/chargers/nearby?latitude=${latitude}&longitude=${longitude}&radiusMeters=${radiusMeters}${query}`,
      )
      .set('Authorization', `Bearer ${driverToken}`);

  it('requires a DRIVER account', async () => {
    await request(app.getHttpServer())
      .get(
        '/v1/discovery/chargers/nearby?latitude=18.5&longitude=73.8&radiusMeters=1000',
      )
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(403);
  });

  it('returns a complete public projection with coarse distance and approximate map coordinates', async () => {
    const result = await nearby('&destination=Pune&pageSize=10').expect(
      200,
    );

    expect(result.body.results).toHaveLength(2);

    const first = result.body.results[0];

    expect(first).toMatchObject({
      title: 'Nearest compatible',
      locality: 'Kothrud',
      city: 'Pune',
    });

    expect(first.distanceBand).toBe('UNDER_1_KM');
    expect(first.mapLatitude).toBe(18.52);
    expect(first.mapLongitude).toBe(73.86);

    const publicResultKeys = [
      'city',
      'connectors',
      'distanceBand',
      'emergencyEnabled',
      'hostName',
      'id',
      'locality',
      'mapLatitude',
      'mapLongitude',
      'parkingCapacity',
      'parkingFeePaise',
      'powerType',
      'pricePerKwhPaise',
      'state',
      'title',
    ].sort();

    const privateFields = [
      'addressLine1',
      'addressLine2',
      'postalCode',
      'countryCode',
      'latitude',
      'longitude',
      'hostId',
      'propertyId',
      'vehicleAccessInfo',
      'description',
      'location',
      'verification',
      'availabilityConfirmedAt',
      'distanceMeters',
      'distanceKilometers',
      'searchDistanceMeters',
    ];

    for (const item of result.body.results) {
      expect(Object.keys(item).sort()).toEqual(publicResultKeys);
      for (const field of privateFields) {
        expect(item).not.toHaveProperty(field);
      }
    }
    expect(JSON.stringify(result.body.results)).not.toContain('Private address');
    expect(JSON.stringify(result.body.results)).not.toContain('Private gate access details');
  });

  it('does not reveal exact location through repeated, manipulated search centers', async () => {
    const first = await nearby('&pageSize=10', 18.5204, 73.8567).expect(200);
    const shifted = await nearby('&pageSize=10', 18.53, 73.85).expect(200);
    const atPrivateCoordinates = await nearby('', 18.5204, 73.8567, 100).expect(200);
    const atPublishedMarker = await nearby('', 18.52, 73.86, 100).expect(200);

    const originalCharger = first.body.results.find(
      (item: { title: string }) => item.title === 'Nearest compatible',
    );
    const shiftedCharger = shifted.body.results.find(
      (item: { title: string }) => item.title === 'Nearest compatible',
    );

    expect(originalCharger).toBeDefined();
    expect(shiftedCharger).toBeDefined();
    expect(shiftedCharger).toMatchObject({
      mapLatitude: originalCharger.mapLatitude,
      mapLongitude: originalCharger.mapLongitude,
      distanceBand: '1_3_KM',
    });
    for (const item of shifted.body.results) {
      expect(Object.keys(item).sort()).toEqual(Object.keys(originalCharger).sort());
      expect(item).not.toHaveProperty('distanceMeters');
      expect(item).not.toHaveProperty('distanceKilometers');
      expect(item).not.toHaveProperty('latitude');
      expect(item).not.toHaveProperty('longitude');
      expect(item).not.toHaveProperty('addressLine1');
      expect(item).not.toHaveProperty('vehicleAccessInfo');
    }
    expect(shiftedCharger).not.toHaveProperty('distanceMeters');
    expect(shiftedCharger).not.toHaveProperty('distanceKilometers');
    // Radius membership uses the public rounded point, never the exact DB point.
    expect(atPrivateCoordinates.body.results).toEqual([]);
    expect(atPublishedMarker.body.results).toContainEqual(
      expect.objectContaining({
        title: 'Nearest compatible',
        mapLatitude: 18.52,
        mapLongitude: 73.86,
      }),
    );
  });

  it('filters by selected vehicle connector compatibility, power, price and paginates', async () => {
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: {
        ownerId: driverId,
      },
    });

    const first = await nearby(
      `&vehicleId=${vehicle.id}&destination=Pune&minPowerKw=40&maxPricePerKwhPaise=1300&page=1&pageSize=1`,
    ).expect(200);

    expect(first.body.results).toHaveLength(1);
    expect(first.body.results[0].title).toBe('Nearest compatible');

    const second = await nearby(
      `&vehicleId=${vehicle.id}&destination=Pune&page=2&pageSize=1`,
    ).expect(200);

    expect(second.body.results).toHaveLength(1);
    expect(second.body.results[0].title).toBe('Second compatible');
  });
});
