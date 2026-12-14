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

import { EmergencyService } from './emergency.service.js';

describe('EmergencyService - notification failure fallback', () => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),

    emergencyCandidate: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    emergencyRequest: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    emergencyOutboxEvent: {
      create: vi.fn().mockResolvedValue({
        id: 'outbox-event-1',
      }),
    },
  };

  const prisma = {
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),

    emergencyOutboxEvent: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };

  const queue = {
    add: vi.fn().mockResolvedValue({ id: 'expiry-job' }),
  };

  const notifications = {
    notifyHost: vi.fn(),
  };

  let service: EmergencyService;

  beforeEach(() => {
    vi.clearAllMocks();

    service = new EmergencyService(
      prisma as never,
      notifications as never,
      {} as never,
      queue as never,
    );
  });

  it('skips an offline host and offers the request to the next candidate', async () => {
    const request = {
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 120_000),
      offeredCandidateId: null,
    };

    const firstCandidate = {
      id: 'candidate-1',
      hostId: 'host-1',
      expiresAt: new Date(Date.now() + 120_000),
    };

    const secondCandidate = {
      id: 'candidate-2',
      hostId: 'host-2',
      expiresAt: new Date(Date.now() + 120_000),
    };

    tx.emergencyRequest.findUnique
      .mockResolvedValueOnce(request)
      .mockResolvedValueOnce(request);

    tx.emergencyCandidate.findFirst
      .mockResolvedValueOnce(firstCandidate)
      .mockResolvedValueOnce(secondCandidate);

    notifications.notifyHost
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await (service as any).notifyNextCandidate('request-1');

    expect(notifications.notifyHost).toHaveBeenCalledTimes(2);

    expect(notifications.notifyHost).toHaveBeenNthCalledWith(
      1,
      'candidate-1',
      'host-1',
      'request-1',
    );

    expect(notifications.notifyHost).toHaveBeenNthCalledWith(
      2,
      'candidate-2',
      'host-2',
      'request-1',
    );

    expect(tx.emergencyCandidate.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'candidate-1',
        status: EmergencyCandidateStatus.PENDING,
      },
      data: {
        status: EmergencyCandidateStatus.EXPIRED,
        respondedAt: expect.any(Date),
      },
    });

    expect(tx.emergencyRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'request-1',
        status: EmergencyRequestStatus.PENDING,
        offeredCandidateId: 'candidate-1',
      },
      data: {
        offeredCandidateId: null,
      },
    });

    expect(tx.emergencyOutboxEvent.create).toHaveBeenCalledTimes(2);

    expect(queue.add).toHaveBeenCalledTimes(2);

    expect(prisma.emergencyOutboxEvent.updateMany).toHaveBeenCalledTimes(2);
  });
});