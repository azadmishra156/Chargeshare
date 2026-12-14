import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

import { BookingsService } from './bookings.service.js';
import {
  SCHEDULED_BOOKING_EXPIRY_JOB,
  SCHEDULED_BOOKING_QUEUE,
} from './booking-queue.constants.js';

@Processor(SCHEDULED_BOOKING_QUEUE)
export class BookingExpiryProcessor extends WorkerHost {
  constructor(private readonly bookings: BookingsService) {
    super();
  }

  async process(job: Job<{ reservationId: string }>): Promise<void> {
    if (job.name !== SCHEDULED_BOOKING_EXPIRY_JOB) {
      throw new Error(`Unsupported scheduled booking job: ${job.name}`);
    }

    await this.bookings.expirePending(job.data.reservationId);
  }
}
