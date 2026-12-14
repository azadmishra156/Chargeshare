import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { EmergencyModule } from '../emergency/emergency.module.js';
import { NotificationDispatcherService } from './notification-dispatcher.service.js';
import { NOTIFICATION_QUEUE } from './notification.constants.js';
import { NotificationProcessor } from './notification.processor.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [
    AuthModule,
    // Provides the authenticated Socket.IO gateway.
    EmergencyModule,
    BullModule.registerQueue({ name: NOTIFICATION_QUEUE }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationDispatcherService,
    NotificationProcessor,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
