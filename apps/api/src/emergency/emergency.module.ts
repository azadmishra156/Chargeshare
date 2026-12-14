
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { AuthModule } from '../auth/auth.module.js';

import { EmergencyController } from './emergency.controller.js';
import { EmergencyGateway } from './emergency.gateway.js';
import { EmergencyNotificationService } from './notification.service.js';
import { EmergencyService } from './emergency.service.js';
import { EmergencyOfferExpiryProcessor } from './emergency-offer-expiry.processor.js';
import { EmergencyOutboxDispatcherService } from './emergency-outbox-dispatcher.service.js';

import { SocketSessionService } from './socket-session.service.js';

import { EMERGENCY_OFFER_QUEUE } from './emergency-queue.constants.js';

@Module({
  imports: [
    AuthModule,

    BullModule.registerQueue({
      name: EMERGENCY_OFFER_QUEUE,
    }),
  ],

  controllers: [
    EmergencyController,
  ],

  providers: [
    EmergencyGateway,
    EmergencyNotificationService,
    EmergencyService,
    EmergencyOfferExpiryProcessor,
    EmergencyOutboxDispatcherService,
    SocketSessionService,
  ],

  exports: [
    EmergencyGateway,
  ],
})
export class EmergencyModule {}
