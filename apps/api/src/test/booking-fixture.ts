import { getQueueToken } from '@nestjs/bullmq';
import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ChargerStatus,
  Prisma,
  ReservationStatus,
  VerificationStatus,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';

import { SCHEDULED_BOOKING_QUEUE } from '../bookings/booking-queue.constants.js';
import { HttpExceptionFilter } from '../common/http-exception.filter.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const HOUR_MS = 60 * 60_000;

export interface TestDriver {
  id: string;
  token: string;
  vehicleId: string;
}

export interface TestHost {
  id: string;
  token: string;
}

/** The whole API on the test database, plus shortcuts to set up bookings. */
export class BookingFixture {
  private readonly userIds: string[] = [];

  private constructor(
    readonly app: INestApplication,
    readonly prisma: PrismaService,
  ) {}

  static async start(): Promise<BookingFixture> {
    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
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
    return new BookingFixture(app, app.get(PrismaService));
  }

  async stop(): Promise<void> {
    const mine = {
      OR: [
        { driverId: { in: this.userIds } },
        { charger: { hostId: { in: this.userIds } } },
      ],
    };
    const queue = this.app.get<Queue>(getQueueToken(SCHEDULED_BOOKING_QUEUE));
    const reservations = await this.prisma.reservation.findMany({
      where: mine,
      select: { id: true },
    });
    await Promise.all(
      reservations.map(({ id }) => queue.remove(`booking-expire-${id}`)),
    );
    await this.prisma.reservation.deleteMany({ where: mine });
    const owned = { in: this.userIds };
    await this.prisma.emergencyOutboxEvent.deleteMany({
      where: {
        candidateId: { in: await this.candidateIds() },
      },
    });
    await this.prisma.emergencyRequest.deleteMany({ where: { driverId: owned } });
    await this.prisma.charger.deleteMany({ where: { hostId: owned } });
    await this.prisma.vehicle.deleteMany({ where: { ownerId: owned } });
    await this.prisma.user.deleteMany({ where: { id: owned } });
    await this.app.close();
  }

  /** Outbox events have no foreign key, so nothing deletes them by itself. */
  private async candidateIds(): Promise<string[]> {
    const candidates = await this.prisma.emergencyCandidate.findMany({
      where: { request: { driverId: { in: this.userIds } } },
      select: { id: true },
    });
    return candidates.map(({ id }) => id);
  }

  async driver(): Promise<TestDriver> {
    const user = await this.register('DRIVER');
    const vehicle = await this.prisma.vehicle.create({
      data: {
        ownerId: user.id, brand: 'Test', model: 'EV', manufacturingYear: 2025,
        batteryCapacityKwh: 50, connectorTypes: ['CCS_2'], acChargingLimitKw: 7.2,
        dcChargingSupported: true, dcChargingLimitKw: 50, isDefault: true,
      },
    });
    return { ...user, vehicleId: vehicle.id };
  }

  host(): Promise<TestHost> {
    return this.register('HOST').then(async (host) => {
      // Emergency integration fixtures model a legitimately approved host.
      await this.prisma.user.update({
        where: { id: host.id },
        data: { verificationStatus: VerificationStatus.VERIFIED },
      });
      await this.prisma.hostProfile.create({
        data: { userId: host.id, verification: VerificationStatus.VERIFIED },
      });
      return host;
    });
  }

  async charger(hostId: string): Promise<string> {
    const charger = await this.prisma.charger.create({
      data: {
        hostId, title: 'Fixture Charger', addressLine1: 'Private street 7',
        locality: 'Ashok Nagar', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001',
        latitude: 28.6139, longitude: 77.209, pricePerKwhPaise: 1000, emergencyEnabled: true,
        status: ChargerStatus.ACTIVE, verification: VerificationStatus.VERIFIED,
        availabilityConfirmedAt: new Date(),
        connectors: { create: [{ type: 'CCS_2', maxPowerKw: 50, quantity: 1 }] },
      },
    });
    return charger.id;
  }

  as({ token }: { token: string }) {
    const server = this.app.getHttpServer();
    const authorize = (test: request.Test) =>
      test.set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) => authorize(request(server).get(`/v1/${path}`)),
      post: (path: string) => authorize(request(server).post(`/v1/${path}`)),
    };
  }

  /** Requests a one-hour booking through the API. */
  book(driver: TestDriver, chargerId: string, startsAt: Date) {
    return this.as(driver).post('bookings').send({
      chargerId, vehicleId: driver.vehicleId, connector: 'CCS_2',
      startsAt: startsAt.toISOString(), durationMinutes: 60,
    });
  }

  async pendingBooking(
    driver: TestDriver,
    chargerId: string,
    startsAt: Date,
  ): Promise<string> {
    const { body } = await this.book(driver, chargerId, startsAt).expect(201);
    return body.id as string;
  }

  accept(host: TestHost, id: string) {
    return this.as(host).post(`bookings/host/reservations/${id}/accept`);
  }

  /** Writes a one-hour reservation directly, bypassing every service check. */
  insertReservation(
    driver: TestDriver,
    chargerId: string,
    startsAt: Date,
    data: Partial<Prisma.ReservationUncheckedCreateInput> = {},
  ) {
    return this.prisma.reservation.create({
      data: {
        chargerId, driverId: driver.id, vehicleId: driver.vehicleId, startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR_MS),
        status: ReservationStatus.CONFIRMED, totalAmountPaise: 0, ...data,
      },
    });
  }

  /** An emergency request already offered to the charger's host. */
  async emergencyOffer(
    driver: TestDriver,
    host: TestHost,
    chargerId: string,
  ): Promise<string> {
    const expiresAt = new Date(Date.now() + 120_000);
    const offer = await this.prisma.emergencyRequest.create({
      data: {
        driverId: driver.id, vehicleId: driver.vehicleId, idempotencyKey: randomUUID(),
        latitude: 28.6139, longitude: 77.209, radiusMeters: 1000, candidateLimit: 1,
        requestedMinutes: 60, expiresAt,
        candidates: {
          create: [{
            chargerId, hostId: host.id, rank: 1, distanceMeters: 1, compatibleConnectors: ['CCS_2'],
            expiresAt, offeredAt: new Date(), offerExpiresAt: expiresAt,
          }],
        },
      },
      include: { candidates: true },
    });
    const candidateId = offer.candidates[0]!.id;
    await this.prisma.emergencyRequest.update({
      where: { id: offer.id },
      data: { offeredCandidateId: candidateId },
    });
    return candidateId;
  }

  acceptEmergency(host: TestHost, candidateId: string) {
    return this.as(host).post(`emergency/host/candidates/${candidateId}/accept`);
  }

  private async register(role: 'DRIVER' | 'HOST'): Promise<TestHost> {
    const { body } = await request(this.app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        phone: `+91${Math.floor(6000000000 + Math.random() * 3999999999)}`,
        email: `fixture-${randomUUID()}@example.test`,
        displayName: `Fixture ${role}`,
        password: 'CorrectHorseBatteryStaple1',
        role,
      })
      .expect(201);
    this.userIds.push(body.user.id);
    return { id: body.user.id, token: body.accessToken };
  }
}
