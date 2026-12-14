import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isReservationConflictError,
  reservationConflictMessage,
} from '../common/reservation-conflict.js';
import { BookingsService } from './bookings.service.js';

function createService(options: {
  updateManyAndReturn?: ReturnType<typeof vi.fn>;
  env?: Record<string, string>;
} = {}) {
  const updateManyAndReturn =
    options.updateManyAndReturn ?? vi.fn().mockResolvedValue([]);
  const tx = { reservation: { updateManyAndReturn } };
  const service = new BookingsService(
    {
      $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    } as never,
    new ConfigService(options.env ?? {}),
    { add: vi.fn() } as never,
    { recordBookingEvent: vi.fn() } as never,
  );
  return { service, updateManyAndReturn };
}

describe('BookingsService background processing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('sweeps at startup and on every interval until destroyed', async () => {
    vi.stubEnv('SCHEDULED_BOOKING_SWEEPER_ENABLED', 'true');
    vi.useFakeTimers();
    const { service, updateManyAndReturn } = createService();

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(0);
    // One statement expires pending requests, one completes finished bookings.
    expect(updateManyAndReturn).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(updateManyAndReturn).toHaveBeenCalledTimes(4);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(updateManyAndReturn).toHaveBeenCalledTimes(4);
  });

  it('survives a database outage and retries on the next sweep', async () => {
    vi.stubEnv('SCHEDULED_BOOKING_SWEEPER_ENABLED', 'true');
    vi.useFakeTimers();
    const updateManyAndReturn = vi
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue([]);
    const { service } = createService({ updateManyAndReturn });
    const logged = vi
      .spyOn(service['logger'], 'error')
      .mockImplementation(() => undefined);

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(updateManyAndReturn).toHaveBeenCalledTimes(3);
    service.onModuleDestroy();
  });

  it.each([
    ['SCHEDULED_BOOKING_PENDING_TTL_MINUTES', '0'],
    ['SCHEDULED_BOOKING_MAX_DURATION_MINUTES', 'abc'],
  ])('refuses to start with an invalid %s', (name, value) => {
    const { service } = createService({ env: { [name]: value } });
    expect(() => service.onModuleInit()).toThrow(name);
  });
});

describe('isReservationConflictError', () => {
  it('recognises the exclusion constraint and the deadlock it can cause', () => {
    expect(
      isReservationConflictError(
        new Error('violates exclusion constraint "Reservation_no_active_overlap"'),
      ),
    ).toBe(true);
    expect(
      isReservationConflictError(
        new Prisma.PrismaClientKnownRequestError('write conflict or deadlock', {
          code: 'P2034',
          clientVersion: 'test',
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['Reservation_driver_no_active_overlap', 'This driver already has'],
    ['Reservation_no_active_overlap', 'This charger already has'],
  ])('explains a violation of %s', (constraint, expected) => {
    const error = new Error(`violates exclusion constraint "${constraint}"`);
    expect(isReservationConflictError(error)).toBe(true);
    expect(reservationConflictMessage(error)).toContain(expected);
  });

  it('does not hide unrelated failures', () => {
    expect(isReservationConflictError(new Error('connection refused'))).toBe(false);
  });
});
