import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ChargerStatus,
  PrismaClient,
  ReservationStatus,
  VerificationStatus,
} from '@prisma/client';

import { BookingsService } from './bookings.service.js';
import {
  SCHEDULED_BOOKING_EXPIRY_JOB,
  SCHEDULED_BOOKING_QUEUE,
} from './booking-queue.constants.js';
import { chargerFreeSql } from '../common/reservation-conflict.js';
import { HttpExceptionFilter } from '../common/http-exception.filter.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('Scheduled booking HTTP flow', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let bookings: BookingsService;
  let queue: Queue;
  let driverToken: string;
  let secondDriverToken: string;
  let hostToken: string;
  let otherHostToken: string;
  let driverId: string;
  let secondDriverId: string;
  let hostId: string;
  let otherHostId: string;
  let vehicleId: string;
  let secondVehicleId: string;
  let chargerId: string;
  let emergencyPrivacyChargerId: string | undefined;
  const suffix = randomUUID();
  const emails: string[] = [];

  const future = (hours: number) =>
    new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url');
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.setGlobalPrefix('v1');
    await app.init();
    prisma = app.get(PrismaService);
    bookings = app.get(BookingsService);
    queue = app.get<Queue>(getQueueToken(SCHEDULED_BOOKING_QUEUE));

    async function register(role: 'DRIVER' | 'HOST', label: string) {
      const email = `booking-${label}-${suffix}@example.test`;
      emails.push(email);
      const response = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          phone: `+91${Math.floor(6000000000 + Math.random() * 3999999999)}`,
          email,
          password: 'CorrectHorseBatteryStaple1',
          role,
        })
        .expect(201);
      return { id: response.body.user.id as string, token: response.body.accessToken as string };
    }

    const driver = await register('DRIVER', 'driver');
    const secondDriver = await register('DRIVER', 'driver-two');
    const host = await register('HOST', 'host');
    const otherHost = await register('HOST', 'other-host');
    ({ id: driverId, token: driverToken } = driver);
    ({ id: secondDriverId, token: secondDriverToken } = secondDriver);
    ({ id: hostId, token: hostToken } = host);
    ({ id: otherHostId, token: otherHostToken } = otherHost);

    // Emergency scenarios below model hosts who completed review. Pending
    // hosts are covered by the verification eligibility regression tests.
    for (const id of [hostId, otherHostId]) {
      await prisma.user.update({
        where: { id },
        data: { verificationStatus: VerificationStatus.VERIFIED },
      });
      await prisma.hostProfile.create({
        data: { userId: id, verification: VerificationStatus.VERIFIED },
      });
    }

    const [vehicle, secondVehicle, charger] = await Promise.all([
      prisma.vehicle.create({
        data: {
          ownerId: driverId, brand: 'Test', model: 'Driver EV', manufacturingYear: 2025,
          batteryCapacityKwh: 50, connectorTypes: ['CCS_2'], acChargingLimitKw: 7.2,
          dcChargingSupported: true, dcChargingLimitKw: 50, isDefault: true,
        },
      }),
      prisma.vehicle.create({
        data: {
          ownerId: secondDriverId, brand: 'Test', model: 'Second EV', manufacturingYear: 2025,
          batteryCapacityKwh: 60, connectorTypes: ['CCS_2'], acChargingLimitKw: 7.2,
          dcChargingSupported: true, dcChargingLimitKw: 60, isDefault: true,
        },
      }),
      prisma.charger.create({
        data: {
          hostId, title: 'Scheduled Booking Test Charger', addressLine1: 'Test street',
          locality: 'Ashok Nagar', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001',
          latitude: 12.9716, longitude: 77.5946, pricePerKwhPaise: 1000,
          parkingCapacity: 1, status: ChargerStatus.ACTIVE,
          verification: VerificationStatus.VERIFIED, availabilityConfirmedAt: new Date(),
          connectors: { create: [{ type: 'CCS_2', maxPowerKw: 50, quantity: 1 }] },
        },
      }),
    ]);
    vehicleId = vehicle.id;
    secondVehicleId = secondVehicle.id;
    chargerId = charger.id;
  });

  afterAll(async () => {
    if (prisma) {
      const created = await prisma.reservation.findMany({ where: { chargerId }, select: { id: true } });
      await Promise.all(created.map(({ id }) => queue.remove(`booking-expire-${id}`)));
      const testChargerIds = [chargerId, emergencyPrivacyChargerId].filter(
        (id): id is string => Boolean(id),
      );
      await prisma.reservation.deleteMany({ where: { chargerId: { in: testChargerIds } } });
      await prisma.emergencyRequest.deleteMany({ where: { driverId: { in: [driverId, secondDriverId] } } });
      await prisma.charger.deleteMany({ where: { id: { in: testChargerIds } } });
      await prisma.vehicle.deleteMany({ where: { id: { in: [vehicleId, secondVehicleId] } } });
      await prisma.user.deleteMany({ where: { email: { in: emails } } });
    }
    if (app) await app.close();
  });

  function createBooking(token = driverToken, startsAt = future(4), vehicle = vehicleId) {
    return request(app.getHttpServer())
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({ chargerId, vehicleId: vehicle, connector: 'CCS_2', startsAt, durationMinutes: 60 });
  }

  it('creates a pending compatible future booking and exposes public-safe details', async () => {
    const response = await createBooking().expect(201);
    expect(response.body.status).toBe(ReservationStatus.PENDING);
    expect(response.body.vehicle.id).toBe(vehicleId);
    expect(response.body.charger.id).toBe(chargerId);
    expect(response.body).not.toHaveProperty('driver.phone');
    expect(response.body.requestExpiresAt).toBeTruthy();
  });

  it('rejects invalid time, duration, ownership, and connector specifications', async () => {
    await createBooking(driverToken, new Date(Date.now() - 60_000).toISOString()).expect(400);
    await request(app.getHttpServer())
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ chargerId, vehicleId: secondVehicleId, connector: 'CCS_2', startsAt: future(5), durationMinutes: 60 })
      .expect(404);
    await request(app.getHttpServer())
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ chargerId, vehicleId, connector: 'TYPE_2_AC', startsAt: future(5), durationMinutes: 60 })
      .expect(400);
    await createBooking(driverToken, future(5)).send({ durationMinutes: 10 }).expect(400);
  });

  it('enforces host ownership, acceptance, duplicate acceptance, and rejection', async () => {
    const pending = await createBooking(driverToken, future(6)).expect(201);
    await request(app.getHttpServer())
      .post(`/v1/bookings/host/reservations/${pending.body.id}/accept`)
      .set('Authorization', `Bearer ${otherHostToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/v1/bookings/host/reservations/${pending.body.id}/accept`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(201)
      .expect(({ body }) => expect(body.status).toBe(ReservationStatus.CONFIRMED));
    await request(app.getHttpServer())
      .post(`/v1/bookings/host/reservations/${pending.body.id}/accept`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(409);

    const rejected = await createBooking(driverToken, future(8)).expect(201);
    await request(app.getHttpServer())
      .post(`/v1/bookings/host/reservations/${rejected.body.id}/reject`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(201)
      .expect(({ body }) => expect(body.status).toBe(ReservationStatus.REJECTED));
  });

  it('prevents confirmed, concurrent, and emergency overlaps at the database boundary', async () => {
    const startsAt = future(10);
    const first = await createBooking(driverToken, startsAt).expect(201);
    const second = await createBooking(secondDriverToken, startsAt, secondVehicleId).expect(201);
    const results = await Promise.all([
      request(app.getHttpServer()).post(`/v1/bookings/host/reservations/${first.body.id}/accept`).set('Authorization', `Bearer ${hostToken}`),
      request(app.getHttpServer()).post(`/v1/bookings/host/reservations/${second.body.id}/accept`).set('Authorization', `Bearer ${hostToken}`),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);

    await createBooking(secondDriverToken, startsAt, secondVehicleId).expect(409);
    const emergencyStart = new Date(Date.now() + 12 * 60 * 60 * 1000);
    await prisma.reservation.create({
      data: {
        chargerId, driverId, status: ReservationStatus.CONFIRMED, isEmergency: true,
        startsAt: emergencyStart, endsAt: new Date(emergencyStart.getTime() + 60 * 60 * 1000), totalAmountPaise: 0,
      },
    });
    await createBooking(secondDriverToken, emergencyStart.toISOString(), secondVehicleId).expect(409);
  });

  it('supports driver cancellation, availability checks, and idempotent expiration', async () => {
    const pending = await createBooking(driverToken, future(14)).expect(201);
    await request(app.getHttpServer())
      .get(`/v1/bookings/chargers/${chargerId}/availability`)
      .set('Authorization', `Bearer ${driverToken}`)
      .query({ vehicleId, connector: 'CCS_2', startsAt: future(14), durationMinutes: 60 })
      .expect(200)
      .expect(({ body }) => expect(body.available).toBe(true));
    await request(app.getHttpServer())
      .post(`/v1/bookings/${pending.body.id}/cancel`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(201)
      .expect(({ body }) => expect(body.status).toBe(ReservationStatus.CANCELLED));

    const expiring = await createBooking(driverToken, future(16)).expect(201);
    await prisma.reservation.update({ where: { id: expiring.body.id }, data: { requestExpiresAt: new Date(Date.now() - 1000) } });
    expect(await bookings.expirePending(expiring.body.id)).toBe(true);
    expect(await bookings.expirePending(expiring.body.id)).toBe(false);
    await request(app.getHttpServer())
      .get(`/v1/bookings/${expiring.body.id}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe(ReservationStatus.EXPIRED));
  });

  const as = (token: string) => ({
    get: (path: string) =>
      request(app.getHttpServer()).get(`/v1/${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string) =>
      request(app.getHttpServer()).post(`/v1/${path}`).set('Authorization', `Bearer ${token}`),
  });
  const accept = (id: string, token = hostToken) =>
    as(token).post(`bookings/host/reservations/${id}/accept`);
  const slotQuery = (startsAt: string) => ({
    vehicleId, connector: 'CCS_2', startsAt, durationMinutes: 60,
  });

  it('requires authentication and the matching role', async () => {
    await request(app.getHttpServer()).get('/v1/bookings').expect(401);
    await as(hostToken).get('bookings').expect(403);
    await createBooking(hostToken).expect(403);
    await as(driverToken).get('bookings/host/requests').expect(403);
    await as(driverToken).get('bookings/host/reservations').expect(403);
  });

  it('hides a booking from other drivers and other hosts', async () => {
    const { body } = await createBooking(driverToken, future(30)).expect(201);
    await as(secondDriverToken).get(`bookings/${body.id}`).expect(404);
    await as(secondDriverToken).post(`bookings/${body.id}/cancel`).expect(404);
    await as(otherHostToken).get(`bookings/host/reservations/${body.id}`).expect(404);
    await as(otherHostToken).post(`bookings/host/reservations/${body.id}/reject`).expect(404);
    await as(otherHostToken).post(`bookings/host/reservations/${body.id}/cancel`).expect(404);
    const others = await as(otherHostToken).get('bookings/host/reservations').expect(200);
    expect(others.body).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0, results: [] });

    const own = await as(driverToken).get(`bookings/${body.id}`).expect(200);
    expect(own.body.status).toBe(ReservationStatus.PENDING);
  });

  it('rejects ambiguous start times and durations above the configured limit', async () => {
    await createBooking(driverToken, '2099-01-01T10:00:00').expect(400);
    await createBooking(driverToken, '2099-01-01').expect(400);
    await createBooking(driverToken, future(32)).send({ durationMinutes: 481 }).expect(400);
  });

  it('refuses a charger that is not eligible for bookings', async () => {
    await prisma.charger.update({ where: { id: chargerId }, data: { status: 'PAUSED', availabilityConfirmedAt: null } });
    try {
      await createBooking(driverToken, future(34)).expect(400);
    } finally {
      await prisma.charger.update({ where: { id: chargerId }, data: { status: 'ACTIVE', availabilityConfirmedAt: new Date() } });
    }
  });

  it('gives hosts the request inbox and filtered reservations without driver contact data', async () => {
    const pending = await createBooking(driverToken, future(36)).expect(201);
    const confirmed = await createBooking(driverToken, future(38)).expect(201);
    const rejected = await createBooking(driverToken, future(40)).expect(201);
    await accept(confirmed.body.id).expect(201);
    await as(hostToken).post(`bookings/host/reservations/${rejected.body.id}/reject`).expect(201);

    const ids = (body: { results: Array<{ id: string }> }) => body.results.map((item) => item.id);
    const inbox = await as(hostToken).get('bookings/host/requests').query({ pageSize: 50 }).expect(200);
    expect(ids(inbox.body)).toContain(pending.body.id);
    expect(ids(inbox.body)).not.toContain(confirmed.body.id);

    const upcoming = await as(hostToken).get('bookings/host/reservations').query({ scope: 'UPCOMING', status: 'CONFIRMED', pageSize: 50 }).expect(200);
    expect(ids(upcoming.body)).toContain(confirmed.body.id);
    expect(ids(upcoming.body)).not.toContain(pending.body.id);

    const history = await as(hostToken).get('bookings/host/reservations').query({ scope: 'HISTORY', pageSize: 50 }).expect(200);
    expect(ids(history.body)).toContain(rejected.body.id);
    expect(ids(history.body)).not.toContain(confirmed.body.id);

    const item = inbox.body.results.find((row: { id: string }) => row.id === pending.body.id);
    expect(Object.keys(item.driver)).toEqual(['displayName']);
    expect(item).not.toHaveProperty('driverId');

    const driverHistory = await as(driverToken).get('bookings').query({ scope: 'HISTORY', pageSize: 50 }).expect(200);
    expect(ids(driverHistory.body)).toContain(rejected.body.id);
    await as(driverToken).get('bookings').query({ scope: 'SOMETIMES' }).expect(400);
  });

  it('shares the exact charger address with the driver only after acceptance', async () => {
    const { body } = await createBooking(driverToken, future(42)).expect(201);
    expect(body.charger).not.toHaveProperty('addressLine1');
    await accept(body.id).expect(201);
    const confirmed = await as(driverToken).get(`bookings/${body.id}`).expect(200);
    expect(confirmed.body.charger.addressLine1).toBe('Test street');
  });

  it('reports a slot as taken, allows back-to-back bookings, and frees it on cancellation', async () => {
    const startsAt = future(44);
    const adjacent = new Date(new Date(startsAt).getTime() + 60 * 60_000).toISOString();
    const path = `bookings/chargers/${chargerId}/availability`;
    const { body } = await createBooking(driverToken, startsAt).expect(201);

    // A request the host has not answered does not block the slot.
    expect((await as(driverToken).get(path).query(slotQuery(startsAt)).expect(200)).body.available).toBe(true);
    await accept(body.id).expect(201);
    expect((await as(driverToken).get(path).query(slotQuery(startsAt)).expect(200)).body)
      .toMatchObject({ available: false, reason: 'SLOT_TAKEN' });

    const next = await createBooking(secondDriverToken, adjacent, secondVehicleId).expect(201);
    await accept(next.body.id).expect(201);

    await as(hostToken).post(`bookings/host/reservations/${body.id}/cancel`).expect(201);
    await as(hostToken).post(`bookings/host/reservations/${body.id}/cancel`).expect(409);
    await as(driverToken).post(`bookings/${body.id}/cancel`).expect(409);
    const replacement = await createBooking(secondDriverToken, startsAt, secondVehicleId).expect(201);
    await accept(replacement.body.id).expect(201);
  });

  it('leaves nearby discovery unchanged but filters it for a requested slot', async () => {
    const startsAt = future(48);
    const { body } = await createBooking(driverToken, startsAt).expect(201);
    await accept(body.id).expect(201);

    const nearby = async (query: Record<string, unknown>) => {
      const response = await as(driverToken).get('discovery/chargers/nearby')
        // Discovery radius is measured from the public rounded marker, which
        // can be roughly 1 km from the stored charger coordinate.
        .query({ latitude: 12.9716, longitude: 77.5946, radiusMeters: 1_000, pageSize: 50, ...query }).expect(200);
      return response.body.results.map((row: { id: string }) => row.id);
    };
    expect(await nearby({})).toContain(chargerId);
    expect(await nearby({ startsAt, durationMinutes: 60 })).not.toContain(chargerId);
    expect(await nearby({ startsAt: future(50), durationMinutes: 60 })).toContain(chargerId);
    await as(driverToken).get('discovery/chargers/nearby')
      .query({ latitude: 18.5, longitude: 73.8, startsAt }).expect(400);
  });

  it('finds booked slots correctly when the database session is not in UTC', async () => {
    const startsAt = future(66);
    const { body } = await createBooking(driverToken, startsAt).expect(201);
    await accept(body.id).expect(201);

    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('options', '-c TimeZone=Asia/Kolkata');
    const client = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const isFree = async (start: Date) => (await client.$queryRaw<Array<{ free: boolean }>>`
        SELECT ${chargerFreeSql(start, new Date(start.getTime() + 60 * 60_000))} AS free
        FROM "Charger" c WHERE c.id = ${chargerId}::uuid`)[0]!.free;
      expect(await isFree(new Date(startsAt))).toBe(false);
      expect(await isFree(new Date(new Date(startsAt).getTime() + 5.5 * 60 * 60_000))).toBe(true);
    } finally {
      await client.$disconnect();
    }
  });

  it('accepts exactly one of several simultaneous acceptances of the same request', async () => {
    const { body } = await createBooking(driverToken, future(52)).expect(201);
    const results = await Promise.all(Array.from({ length: 5 }, () => accept(body.id)));
    expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409, 409, 409]);
  });

  it('confirms exactly one of many overlapping requests accepted at once', async () => {
    const base = Date.now() + 54 * 60 * 60_000;
    const requests = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      createBooking(driverToken, new Date(base + index * 5 * 60_000).toISOString()).expect(201)));
    const results = await Promise.all(requests.map(({ body }) => accept(body.id)));
    expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
  });

  it('keeps a consistent final state when cancellation races acceptance', async () => {
    const { body } = await createBooking(driverToken, future(58)).expect(201);
    const [accepted, cancelled] = await Promise.all([
      accept(body.id),
      as(driverToken).post(`bookings/${body.id}/cancel`),
    ]);
    // Cancelling is legal before and after acceptance, so it always wins.
    expect(cancelled.status).toBe(201);
    expect([201, 409]).toContain(accepted.status);
    const final = await prisma.reservation.findUniqueOrThrow({ where: { id: body.id } });
    expect(final.status).toBe(ReservationStatus.CANCELLED);
  });

  it('persists the expiry when a host answers too late', async () => {
    const { body } = await createBooking(driverToken, future(60)).expect(201);
    await prisma.reservation.update({ where: { id: body.id }, data: { requestExpiresAt: new Date(Date.now() - 1000) } });
    await accept(body.id).expect(409);
    const stored = await prisma.reservation.findUniqueOrThrow({ where: { id: body.id } });
    expect(stored.status).toBe(ReservationStatus.EXPIRED);
    await as(driverToken).post(`bookings/${body.id}/cancel`).expect(409);
  });

  it('schedules a delayed job and expires the booking through the real queue worker', async () => {
    const { body } = await createBooking(driverToken, future(62)).expect(201);
    const job = await queue.getJob(`booking-expire-${body.id}`);
    expect(job?.data).toEqual({ reservationId: body.id });
    expect(job!.opts.delay).toBeGreaterThan(29 * 60_000);

    await prisma.reservation.update({ where: { id: body.id }, data: { requestExpiresAt: new Date(Date.now() - 1000) } });
    // Delivered twice, as an at-least-once queue may do.
    await queue.add(SCHEDULED_BOOKING_EXPIRY_JOB, { reservationId: body.id }, { removeOnComplete: true });
    await queue.add(SCHEDULED_BOOKING_EXPIRY_JOB, { reservationId: body.id }, { removeOnComplete: true });
    await expect.poll(
      async () => (await prisma.reservation.findUniqueOrThrow({ where: { id: body.id } })).status,
      { timeout: 10_000 },
    ).toBe(ReservationStatus.EXPIRED);
  });

  it('completes finished bookings once and never touches emergency reservations', async () => {
    const ended = (hoursAgo: number, isEmergency: boolean) => prisma.reservation.create({
      data: {
        chargerId, driverId, vehicleId, isEmergency, status: ReservationStatus.CONFIRMED, totalAmountPaise: 0,
        startsAt: new Date(Date.now() - (hoursAgo + 1) * 60 * 60_000),
        endsAt: new Date(Date.now() - hoursAgo * 60 * 60_000),
      },
    });
    const scheduled = await ended(2, false);
    const emergency = await ended(4, true);

    const sweeps = await Promise.all([bookings.settleDueBookings(scheduled.id), bookings.settleDueBookings(scheduled.id)]);
    expect(sweeps.reduce((total, sweep) => total + sweep.completed, 0)).toBe(1);
    await bookings.settleDueBookings(emergency.id);

    const status = async (id: string) => (await prisma.reservation.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(scheduled.id)).toBe(ReservationStatus.COMPLETED);
    expect(await status(emergency.id)).toBe(ReservationStatus.CONFIRMED);
  });

  it('keeps emergency charging off a slot held by a confirmed booking', async () => {
    const startsAt = new Date(Date.now() + 20 * 60_000).toISOString();
    const { body } = await createBooking(driverToken, startsAt).expect(201);
    await accept(body.id).expect(201);
    await prisma.charger.update({ where: { id: chargerId }, data: { emergencyEnabled: true } });

    // The charger is not offered for a window that runs into the booking.
    const created = await as(secondDriverToken).post('emergency/requests').send({
      vehicleId: secondVehicleId, latitude: 12.9716, longitude: 77.5946, radiusMeters: 100,
      candidateLimit: 20, requestedMinutes: 60, idempotencyKey: randomUUID(),
    }).expect(201);
    expect(await prisma.emergencyCandidate.count({ where: { requestId: created.body.id, chargerId } })).toBe(0);

    // An offer made before the booking was confirmed is refused cleanly.
    const expiresAt = new Date(Date.now() + 60_000);
    const offer = await prisma.emergencyRequest.create({
      data: {
        driverId: secondDriverId, vehicleId: secondVehicleId, idempotencyKey: randomUUID(),
        latitude: 12.9716, longitude: 77.5946, radiusMeters: 1000, candidateLimit: 1, requestedMinutes: 60, expiresAt,
        candidates: {
          create: [{
            chargerId, hostId, rank: 1, distanceMeters: 1, compatibleConnectors: ['CCS_2'],
            expiresAt, offeredAt: new Date(), offerExpiresAt: expiresAt,
          }],
        },
      },
      include: { candidates: true },
    });
    const candidateId = offer.candidates[0]!.id;
    await prisma.emergencyRequest.update({ where: { id: offer.id }, data: { offeredCandidateId: candidateId } });
    await as(hostToken).post(`emergency/host/candidates/${candidateId}/accept`).expect(409);
    const unchanged = await prisma.emergencyRequest.findUniqueOrThrow({ where: { id: offer.id } });
    expect(unchanged.status).toBe('PENDING');

    // Once the booking is cancelled the same emergency offer succeeds.
    await as(driverToken).post(`bookings/${body.id}/cancel`).expect(201);
    await as(hostToken).post(`emergency/host/candidates/${candidateId}/accept`).expect(201);
  });

  it('withholds emergency address and access details until the authorized host accepts', async () => {
    const emergencyCharger = await prisma.charger.create({
      data: {
        hostId, title: 'Emergency Privacy Fixture',
        addressLine1: '12 Private Lane', locality: 'Ashok Nagar',
        city: 'Bengaluru', state: 'Karnataka', postalCode: '560001',
        latitude: 12.9716, longitude: 77.5946, pricePerKwhPaise: 1000,
        parkingCapacity: 1, status: ChargerStatus.ACTIVE,
        verification: VerificationStatus.VERIFIED,
        availabilityConfirmedAt: new Date(), emergencyEnabled: true,
        vehicleAccessInfo: 'Use the rear gate beside the private garage.',
        connectors: { create: [{ type: 'CCS_2', maxPowerKw: 50, quantity: 1 }] },
      },
    });
    emergencyPrivacyChargerId = emergencyCharger.id;
    const expiresAt = new Date(Date.now() + 60_000);
    const offer = await prisma.emergencyRequest.create({
      data: {
        driverId, vehicleId, idempotencyKey: randomUUID(), latitude: 12.9716,
        longitude: 77.5946, radiusMeters: 1000, candidateLimit: 1,
        requestedMinutes: 60, expiresAt,
        candidates: { create: [{
          chargerId: emergencyCharger.id, hostId, rank: 1, distanceMeters: 1,
          compatibleConnectors: ['CCS_2'], expiresAt, offeredAt: new Date(),
          offerExpiresAt: expiresAt,
        }] },
      }, include: { candidates: true },
    });
    const candidateId = offer.candidates[0]!.id;
    await prisma.emergencyRequest.update({
      where: { id: offer.id }, data: { offeredCandidateId: candidateId },
    });

    const before = await as(driverToken).get(`emergency/requests/${offer.id}`).expect(200);
    expect(before.body.charger).toBeUndefined();
    expect(JSON.stringify(before.body)).not.toContain('12 Private Lane');
    expect(JSON.stringify(before.body)).not.toContain('rear gate beside the private garage');

    await as(otherHostToken)
      .post(`emergency/host/candidates/${candidateId}/accept`).expect(404);
    const stillPrivate = await as(driverToken)
      .get(`emergency/requests/${offer.id}`).expect(200);
    expect(stillPrivate.body.charger).toBeUndefined();
    expect(JSON.stringify(stillPrivate.body)).not.toContain('12 Private Lane');

    const accepted = await as(hostToken)
      .post(`emergency/host/candidates/${candidateId}/accept`);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
    const after = await as(driverToken).get(`emergency/requests/${offer.id}`).expect(200);
    expect(after.body.charger).toMatchObject({
      addressLine1: '12 Private Lane',
      vehicleAccessInfo: 'Use the rear gate beside the private garage.',
    });
  });

  it('refuses to delete a vehicle that has bookings', async () => {
    await createBooking(driverToken, future(64)).expect(201);
    await request(app.getHttpServer()).delete(`/v1/vehicles/${vehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`).expect(409);
  });
});
