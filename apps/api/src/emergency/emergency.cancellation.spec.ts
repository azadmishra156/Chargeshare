
import {
  EmergencyCandidateStatus,
  EmergencyRequestStatus,
} from '@prisma/client';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { ConflictException } from '@nestjs/common';
import { EmergencyService } from './emergency.service.js';

describe('EmergencyService - driver cancellation', () => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),

    emergencyCandidate: {
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },

    emergencyRequest: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };

  const prisma = {
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
  };

  let service: EmergencyService;

  beforeEach(() => {
    vi.clearAllMocks();

    service = new EmergencyService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('cancels the pending request and expires all pending candidates', async () => {
    const result = await service.cancel('driver-1', 'request-1');

    expect(result).toEqual({
      status: EmergencyRequestStatus.CANCELLED,
    });

    expect(tx.emergencyRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'request-1',
        driverId: 'driver-1',
        status: EmergencyRequestStatus.PENDING,
      },
      data: {
        status: EmergencyRequestStatus.CANCELLED,
        cancelledAt: expect.any(Date),
        offeredCandidateId: null,
      },
    });

    expect(tx.emergencyCandidate.updateMany).toHaveBeenCalledWith({
      where: {
        requestId: 'request-1',
        status: EmergencyCandidateStatus.PENDING,
      },
      data: {
        status: EmergencyCandidateStatus.EXPIRED,
        respondedAt: expect.any(Date),
      },
    });
  });

  it('rejects cancellation when the request is not pending', async () => {
    tx.emergencyRequest.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(
      service.cancel('driver-1', 'request-1'),
    ).rejects.toThrow(ConflictException);

    expect(tx.emergencyCandidate.updateMany).not.toHaveBeenCalled();
  });

  it('does not cancel a request belonging to another driver', async () => {
    tx.emergencyRequest.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(
      service.cancel('another-driver', 'request-1'),
    ).rejects.toThrow('Emergency request cannot be cancelled');

    expect(tx.emergencyCandidate.updateMany).not.toHaveBeenCalled();
  });
});
