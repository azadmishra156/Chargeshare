import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  BookingFixture,
  HOUR_MS,
  type TestDriver,
  type TestHost,
} from '../test/booking-fixture.js';

const BOOKINGS = 23;

describe('Booking list pagination', () => {
  let fixture: BookingFixture;
  let driver: TestDriver;
  let host: TestHost;
  let newDriver: TestDriver;
  let newHost: TestHost;

  beforeAll(async () => {
    fixture = await BookingFixture.start();
    [driver, newDriver, host, newHost] = await Promise.all([
      fixture.driver(), fixture.driver(), fixture.host(), fixture.host(),
    ]);
    const chargerId = await fixture.charger(host.id);
    // Every start time is shared by several bookings, so only the tie-breaker
    // gives the pages a fixed order.
    const base = Date.now() + 24 * HOUR_MS;
    for (let index = 0; index < BOOKINGS; index += 1) {
      await fixture.insertReservation(
        driver, chargerId, new Date(base + (index % 3) * HOUR_MS),
        { status: 'PENDING', requestExpiresAt: new Date(base) },
      );
    }
    await fixture.insertReservation(driver, chargerId, new Date(base), { status: 'REJECTED' });
    // Emergency reservations stay out of both lists and their totals.
    await fixture.insertReservation(driver, chargerId, new Date(base), { isEmergency: true });
  });

  afterAll(() => fixture?.stop());

  describe.each([
    ['bookings', () => driver, () => newDriver, BOOKINGS + 1],
    ['bookings/host/reservations', () => host, () => newHost, BOOKINGS + 1],
    ['bookings/host/requests', () => host, () => newHost, BOOKINGS],
  ] as const)('GET /%s', (path, owner, newcomer, total) => {
    const list = (query: Record<string, unknown> = {}) =>
      fixture.as(owner()).get(path).query(query);

    it('returns the first 20 by default', async () => {
      const { body } = await list().expect(200);
      expect(body).toMatchObject({ page: 1, pageSize: 20, total, totalPages: 2 });
      expect(body.results).toHaveLength(20);
    });

    it('covers every booking exactly once, in a stable order', async () => {
      const ids: string[] = [];
      for (let page = 1; page <= Math.ceil(total / 5); page += 1) {
        const { body } = await list({ page, pageSize: 5 }).expect(200);
        ids.push(...body.results.map((row: { id: string }) => row.id));
      }
      expect(new Set(ids).size).toBe(total);
      const all = await list({ pageSize: 50 }).expect(200);
      expect(ids).toEqual(all.body.results.map((row: { id: string }) => row.id));
    });

    it('returns an empty page past the end and for someone without bookings', async () => {
      const past = await list({ page: 9 }).expect(200);
      expect(past.body).toMatchObject({ page: 9, total, totalPages: 2, results: [] });
      const none = await fixture.as(newcomer()).get(path).expect(200);
      expect(none.body).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0, results: [] });
    });

    it.each([
      { page: 0 }, { page: -1 }, { page: 1.5 }, { page: 'x' }, { page: 10_001 },
      { pageSize: 0 }, { pageSize: 51 }, { pageSize: 'all' }, { offset: 5 },
    ])('refuses %o', async (query) => {
      await list(query).expect(400);
    });
  });

  it('counts only what the filters select', async () => {
    const { body } = await fixture.as(driver).get('bookings')
      .query({ scope: 'HISTORY', pageSize: 5 }).expect(200);
    expect(body).toMatchObject({ total: 1, totalPages: 1 });
    expect(body.results[0].status).toBe('REJECTED');
  });
});
