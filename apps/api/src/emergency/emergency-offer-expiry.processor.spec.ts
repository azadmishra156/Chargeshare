
import type { Job } from 'bullmq';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { EmergencyService } from './emergency.service.js';
import { EmergencyOfferExpiryProcessor } from './emergency-offer-expiry.processor.js';

import {
  EMERGENCY_OFFER_EXPIRY_JOB,
} from './emergency-queue.constants.js';

describe('EmergencyOfferExpiryProcessor', () => {
  const emergencyService = {
    expireCandidate: vi.fn(),
  };

  let processor: EmergencyOfferExpiryProcessor;

  beforeEach(() => {
    vi.clearAllMocks();

    processor = new EmergencyOfferExpiryProcessor(
      emergencyService as unknown as EmergencyService,
    );
  });

  it('processes a valid expiry job', async () => {
    emergencyService.expireCandidate.mockResolvedValueOnce(true);

    const job = {
      name: EMERGENCY_OFFER_EXPIRY_JOB,
      data: {
        candidateId: 'candidate-1',
      },
    } as Job<{ candidateId: string }>;

    await processor.process(job);

    expect(emergencyService.expireCandidate).toHaveBeenCalledTimes(1);

    expect(emergencyService.expireCandidate).toHaveBeenCalledWith(
      'candidate-1',
    );
  });

  it('rejects unsupported job names', async () => {
    const job = {
      name: 'unsupported-job',
      data: {
        candidateId: 'candidate-1',
      },
    } as Job<{ candidateId: string }>;

    await expect(
      processor.process(job),
    ).rejects.toThrow('Unsupported emergency job: unsupported-job');

    expect(emergencyService.expireCandidate).not.toHaveBeenCalled();
  });

  it('rejects a job without candidateId', async () => {
    const job = {
      name: EMERGENCY_OFFER_EXPIRY_JOB,
      data: {},
    } as Job<{ candidateId: string }>;

    await expect(
      processor.process(job),
    ).rejects.toThrow(
      'Emergency offer job is missing candidateId',
    );

    expect(emergencyService.expireCandidate).not.toHaveBeenCalled();
  });

  it('propagates errors from EmergencyService for queue retry handling', async () => {
    emergencyService.expireCandidate.mockRejectedValueOnce(
      new Error('Database temporarily unavailable'),
    );

    const job = {
      name: EMERGENCY_OFFER_EXPIRY_JOB,
      data: {
        candidateId: 'candidate-1',
      },
    } as Job<{ candidateId: string }>;

    await expect(
      processor.process(job),
    ).rejects.toThrow('Database temporarily unavailable');

    expect(emergencyService.expireCandidate).toHaveBeenCalledWith(
      'candidate-1',
    );
  });
});
