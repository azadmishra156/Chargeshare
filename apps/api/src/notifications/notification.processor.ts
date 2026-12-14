import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_QUEUE,
} from './notification.constants.js';
import { NotificationsService } from './notifications.service.js';

@Processor(NOTIFICATION_QUEUE)
export class NotificationProcessor extends WorkerHost {
  constructor(private readonly notifications: NotificationsService) {
    super();
  }

  async process(job: Job<{ notificationId: string }>): Promise<void> {
    if (job.name !== NOTIFICATION_DELIVERY_JOB) {
      throw new Error(`Unsupported notification job: ${job.name}`);
    }

    await this.notifications.deliver(job.data.notificationId);
  }
}
