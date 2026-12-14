import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isReservationConflictError } from '../common/reservation-conflict.js';
import { BookingsService } from './bookings.service.js';

function createService(options: {
  updateMany?: ReturnType<typeof vi.fn>;
  env?: Record<string, string>;
} = {}) {
  const updateMany =
    options.updateMany ?? vi.fn().mockResolvedValue({ count: 0 });
  const service = new BookingsService(
    { reservation: { updateMany } } as never,
    new ConfigService(options.env ?? {}),
    { add: vi.fn() } as never,
  );
  return { service, updateMany };
}

describe('BookingsService background processing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('sweeps at startup and on every interval until destroyed', async () => {
    vi.stubEnv('SCHEDULED_BOOKING_SWEEPER_ENABLED', 'true');
    vi.useFakeTimers();
    const { service, updateMany } = createService();

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(0);
    // One statement expires pending requests, one completes finished bookings.
    expect(updateMany).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(updateMany).toHaveBeenCalledTimes(4);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(updateMany).toHaveBeenCalledTimes(4);
  });

  it('survives a database outage and retries on the next sweep', async () => {
    vi.stubEnv('SCHEDULED_BOOKING_SWEEPER_ENABLED', 'true');
    vi.useFakeTimers();
    const updateMany = vi
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue({ count: 0 });
    const { service } = createService({ updateMany });
    const logged = vi
      .spyOn(service['logger'], 'error')
      .mockImplementation(() => undefined);

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(updateMany).toHaveBeenCalledTimes(3);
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

  it('does not hide unrelated failures', () => {
    expect(isReservationConflictError(new Error('connection refused'))).toBe(false);
  });
});
