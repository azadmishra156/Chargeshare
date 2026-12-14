import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

import { EmergencyService } from './emergency.service.js';
import {
  EMERGENCY_OFFER_QUEUE,
  EMERGENCY_OFFER_EXPIRY_JOB,
} from './emergency-queue.constants.js';

@Processor(EMERGENCY_OFFER_QUEUE)
export class EmergencyOfferExpiryProcessor extends WorkerHost {
  constructor(
    private readonly emergencyService: EmergencyService,
  ) {
    super();
  }

  async process(
    job: Job<{ candidateId: string }>,
  ): Promise<void> {
    if (job.name !== EMERGENCY_OFFER_EXPIRY_JOB) {
      throw new Error(`Unsupported emergency job: ${job.name}`);
    }

    const candidateId = job.data?.candidateId;

    if (!candidateId) {
      throw new Error('Emergency offer job is missing candidateId');
    }

    await this.emergencyService.expireCandidate(candidateId);
  }
}