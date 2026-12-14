import { ReservationStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  BookingFixture,
  HOUR_MS,
  type TestDriver,
  type TestHost,
} from '../test/booking-fixture.js';

const DRIVER_CONSTRAINT = 'Reservation_driver_no_active_overlap';

describe('Driver double-booking protection', () => {
  let fixture: BookingFixture;
  let driver: TestDriver;
  let otherDriver: TestDriver;
  let host: TestHost;
  let otherHost: TestHost;
  let chargerA: string;
  let chargerB: string;
  let slot: Date;

  const later = (hours: number) => new Date(slot.getTime() + hours * HOUR_MS);

  beforeAll(async () => {
    fixture = await BookingFixture.start();
  });

  // Fresh people and chargers per test, so no test depends on another's slots.
  beforeEach(async () => {
    [driver, otherDriver, host, otherHost] = await Promise.all([
      fixture.driver(), fixture.driver(), fixture.host(), fixture.host(),
    ]);
    chargerA = await fixture.charger(host.id);
    chargerB = await fixture.charger(otherHost.id);
    slot = new Date(Date.now() + 5 * HOUR_MS);
  });

  afterAll(() => fixture?.stop());

  describe('database constraint', () => {
    it.each([
      ['CONFIRMED', 'CONFIRMED'],
      ['IN_PROGRESS', 'CONFIRMED'],
      ['CONFIRMED', 'IN_PROGRESS'],
    ] as const)('refuses %s overlapping %s at another charger', async (first, second) => {
      await fixture.insertReservation(driver, chargerA, slot, { status: first });
      await expect(
        fixture.insertReservation(driver, chargerB, later(0.5), { status: second }),
      ).rejects.toThrow(DRIVER_CONSTRAINT);
    });

    it.each([
      'PENDING', 'PENDING_PAYMENT', 'REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'DISPUTED',
    ] as const)('ignores %s reservations', async (status) => {
      await fixture.insertReservation(driver, chargerA, slot, { status });
      await fixture.insertReservation(driver, chargerB, slot);
      // Nor is a non-blocking row refused because a blocking one exists.
      await fixture.insertReservation(driver, chargerA, slot, { status });
    });

    it('allows back-to-back reservations and different drivers at the same time', async () => {
      await fixture.insertReservation(driver, chargerA, slot);
      await fixture.insertReservation(driver, chargerB, later(1));
      await fixture.insertReservation(driver, chargerB, later(-1));
      await fixture.insertReservation(otherDriver, chargerB, slot);
    });

    it('lets exactly one of many simultaneous writers through without any precheck', async () => {
      const chargers = await Promise.all(
        Array.from({ length: 6 }, () => fixture.charger(host.id)),
      );
      const results = await Promise.allSettled(
        chargers.map((id) => fixture.insertReservation(driver, id, slot)),
      );
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    });

    it('refuses a status change that would create an overlap', async () => {
      await fixture.insertReservation(driver, chargerA, slot);
      const pending = await fixture.insertReservation(driver, chargerB, slot, { status: 'PENDING' });
      await expect(
        fixture.prisma.reservation.update({
          where: { id: pending.id }, data: { status: 'CONFIRMED' },
        }),
      ).rejects.toThrow(DRIVER_CONSTRAINT);
    });
  });

  it('answers 409 when accepting a booking the driver can no longer attend', async () => {
    // Pending requests do not block each other.
    const first = await fixture.pendingBooking(driver, chargerA, slot);
    const second = await fixture.pendingBooking(driver, chargerB, later(0.5));
    await fixture.accept(host, first).expect(201);

    const refused = await fixture.accept(otherHost, second).expect(409);
    expect(refused.body.message).toContain('driver already has a confirmed reservation');
    const stored = await fixture.prisma.reservation.findUniqueOrThrow({ where: { id: second } });
    expect(stored.status).toBe(ReservationStatus.PENDING);

    // Cancelling the confirmed one frees the driver again.
    await fixture.as(driver).post(`bookings/${first}/cancel`).expect(201);
    await fixture.accept(otherHost, second).expect(201);
  });

  it('accepts back-to-back bookings and different drivers at the same time', async () => {
    const ids = await Promise.all([
      fixture.pendingBooking(driver, chargerA, slot),
      fixture.pendingBooking(driver, chargerB, later(1)),
      fixture.pendingBooking(otherDriver, chargerB, slot),
    ]);
    await fixture.accept(host, ids[0]!).expect(201);
    await fixture.accept(otherHost, ids[1]!).expect(201);
    await fixture.accept(otherHost, ids[2]!).expect(201);
  });

  it('refuses new overlapping requests early and reports them in availability', async () => {
    await fixture.accept(host, await fixture.pendingBooking(driver, chargerA, slot)).expect(201);
    await fixture.book(driver, chargerB, slot).expect(409);
    await fixture.book(driver, chargerB, later(1)).expect(201);
    await fixture.book(otherDriver, chargerB, slot).expect(201);

    const availability = (chargerId: string) =>
      fixture.as(driver).get(`bookings/chargers/${chargerId}/availability`).query({
        vehicleId: driver.vehicleId, connector: 'CCS_2',
        startsAt: slot.toISOString(), durationMinutes: 60,
      }).expect(200);
    expect((await availability(chargerB)).body).toMatchObject({ available: false, reason: 'DRIVER_BUSY' });
    expect((await availability(chargerA)).body).toMatchObject({ available: false, reason: 'SLOT_TAKEN' });
  });

  it('confirms exactly one of the driver\'s overlapping bookings accepted at once', async () => {
    const chargers = await Promise.all(
      Array.from({ length: 6 }, () => fixture.charger(host.id)),
    );
    const ids = await Promise.all(
      chargers.map((id, index) => fixture.pendingBooking(driver, id, later(index / 10))),
    );
    const results = await Promise.all(ids.map((id) => fixture.accept(host, id)));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(
      await fixture.prisma.reservation.count({ where: { driverId: driver.id, status: 'CONFIRMED' } }),
    ).toBe(1);
  });

  describe('together with emergency charging', () => {
    const soon = () => new Date(Date.now() + 0.5 * HOUR_MS);

    it('refuses an emergency acceptance that overlaps a confirmed booking', async () => {
      const candidate = await fixture.emergencyOffer(driver, otherHost, chargerB);
      const booking = await fixture.pendingBooking(driver, chargerA, soon());
      await fixture.accept(host, booking).expect(201);

      const refused = await fixture.acceptEmergency(otherHost, candidate).expect(409);
      expect(refused.body.message).toContain('driver already has a confirmed reservation');
      const offer = await fixture.prisma.emergencyCandidate.findUniqueOrThrow({
        where: { id: candidate }, include: { request: true },
      });
      expect([offer.status, offer.request.status]).toEqual(['PENDING', 'PENDING']);
    });

    it('refuses a booking acceptance that overlaps an accepted emergency', async () => {
      const booking = await fixture.pendingBooking(driver, chargerA, soon());
      const candidate = await fixture.emergencyOffer(driver, otherHost, chargerB);
      await fixture.acceptEmergency(otherHost, candidate).expect(201);
      await fixture.accept(host, booking).expect(409);
    });

    it('does not start an emergency request the driver has no time for', async () => {
      await fixture.accept(host, await fixture.pendingBooking(driver, chargerA, soon())).expect(201);
      const body = (requestedMinutes: number) => ({
        vehicleId: driver.vehicleId, latitude: 28.6139, longitude: 77.209, radiusMeters: 100,
        candidateLimit: 1, requestedMinutes, idempotencyKey: randomUUID(),
      });
      await fixture.as(driver).post('emergency/requests').send(body(60)).expect(409);
      await fixture.as(driver).post('emergency/requests').send(body(15)).expect(201);
    });

    it.each(['driver', 'host'] as const)('frees driver and charger when the %s ends it early', async (side) => {
      const booking = await fixture.pendingBooking(driver, chargerA, soon());
      const candidate = await fixture.emergencyOffer(driver, otherHost, chargerB);
      const { requestId } = await fixture.prisma.emergencyCandidate.findUniqueOrThrow({ where: { id: candidate } });
      const [user, path] = side === 'driver'
        ? [driver, `emergency/requests/${requestId}/end`]
        : [otherHost, `emergency/host/candidates/${candidate}/end`];
      const strangers = side === 'driver' ? otherDriver : host;

      await fixture.as(user).post(path).expect(404);
      await fixture.acceptEmergency(otherHost, candidate).expect(201);
      await fixture.accept(host, booking).expect(409);
      await fixture.as(strangers).post(path).expect(404);

      const results = await Promise.all(Array.from({ length: 3 }, () => fixture.as(user).post(path)));
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      const ended = results.find(({ status }) => status === 201)!.body;
      expect(Object.keys(ended).sort()).toEqual(['endsAt', 'id', 'startsAt', 'status']);
      expect(ended.status).toBe(ReservationStatus.COMPLETED);
      expect(new Date(ended.endsAt).getTime()).toBeLessThanOrEqual(Date.now());

      await fixture.accept(host, booking).expect(201);
      await fixture.accept(otherHost, await fixture.pendingBooking(otherDriver, chargerB, soon())).expect(201);
    });

    it('does not end an emergency whose slot is already over', async () => {
      const candidate = await fixture.emergencyOffer(driver, otherHost, chargerB);
      const { body } = await fixture.acceptEmergency(otherHost, candidate).expect(201);
      await fixture.prisma.reservation.update({
        where: { id: body.reservation.id },
        data: { startsAt: new Date(Date.now() - 2 * HOUR_MS), endsAt: new Date(Date.now() - HOUR_MS) },
      });
      await fixture.as(otherHost).post(`emergency/host/candidates/${candidate}/end`).expect(409);
    });

    it('lets only one win when a booking and an emergency are accepted at once', async () => {
      const booking = await fixture.pendingBooking(driver, chargerA, soon());
      const candidate = await fixture.emergencyOffer(driver, otherHost, chargerB);
      const results = await Promise.all([
        fixture.accept(host, booking),
        fixture.acceptEmergency(otherHost, candidate),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    });

    it('lets only one of two emergency offers for the same driver win', async () => {
      const candidates = [
        await fixture.emergencyOffer(driver, host, chargerA),
        await fixture.emergencyOffer(driver, otherHost, chargerB),
      ];
      const results = await Promise.all([
        fixture.acceptEmergency(host, candidates[0]!),
        fixture.acceptEmergency(otherHost, candidates[1]!),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    });
  });
});
