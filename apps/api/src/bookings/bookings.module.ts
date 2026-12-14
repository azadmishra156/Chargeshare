import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BookingExpiryProcessor } from './booking-expiry.processor.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { SCHEDULED_BOOKING_QUEUE } from './booking-queue.constants.js';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    BullModule.registerQueue({ name: SCHEDULED_BOOKING_QUEUE }),
  ],
  controllers: [BookingsController],
  providers: [BookingsService, BookingExpiryProcessor],
})
export class BookingsModule {}
