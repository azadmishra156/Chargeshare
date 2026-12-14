import { describe, expect, it, vi } from 'vitest';

import { BookingExpiryProcessor } from './booking-expiry.processor.js';
import { SCHEDULED_BOOKING_EXPIRY_JOB } from './booking-queue.constants.js';

describe('BookingExpiryProcessor', () => {
  it('expires a booking idempotently through the booking service', async () => {
    const bookings = { expirePending: vi.fn().mockResolvedValue(true) };
    const processor = new BookingExpiryProcessor(bookings as never);

    await processor.process({
      name: SCHEDULED_BOOKING_EXPIRY_JOB,
      data: { reservationId: 'f2f1eab7-487c-4944-8db5-e0e4265663af' },
    } as never);

    expect(bookings.expirePending).toHaveBeenCalledWith(
      'f2f1eab7-487c-4944-8db5-e0e4265663af',
    );
  });

  it('rejects an unknown queue job type', async () => {
    const processor = new BookingExpiryProcessor({ expirePending: vi.fn() } as never);

    await expect(
      processor.process({ name: 'unexpected', data: { reservationId: 'id' } } as never),
    ).rejects.toThrow('Unsupported scheduled booking job');
  });
});
