
import type { Queue } from 'bullmq';

import {
  EmergencyCandidateStatus,
  EmergencyOutboxEventStatus,
  EmergencyRequestStatus,
} from '@prisma/client';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { PrismaService } from '../prisma/prisma.service.js';

import { EmergencyOutboxDispatcherService } from './emergency-outbox-dispatcher.service.js';

import {
  EMERGENCY_OFFER_EXPIRY_EVENT,
  EMERGENCY_OFFER_EXPIRY_JOB,
} from './emergency-queue.constants.js';

describe('EmergencyOutboxDispatcherService', () => {
  const lockedAt = new Date('2026-12-01T10:00:00.000Z');

  const createEvent = (overrides = {}) => ({
    id: 'outbox-1',
    candidateId: 'candidate-1',
    eventType: EMERGENCY_OFFER_EXPIRY_EVENT,
    attempts: 1,
    lockedAt,
    ...overrides,
  });

  const createCandidate = (overrides = {}) => ({
    id: 'candidate-1',
    status: EmergencyCandidateStatus.PENDING,
    offerExpiresAt: new Date(Date.now() + 30_000),
    request: {
      status: EmergencyRequestStatus.PENDING,
      offeredCandidateId: 'candidate-1',
    },
    ...overrides,
  });

  const createHarness = () => {
    const prisma = {
      $queryRaw: vi.fn(),

      emergencyCandidate: {
        findUnique: vi.fn(),
      },

      emergencyOutboxEvent: {
        updateMany: vi.fn().mockResolvedValue({
          count: 1,
        }),
      },
    };

    const queue = {
      add: vi.fn().mockResolvedValue({}),
    };

    const service = new EmergencyOutboxDispatcherService(
      prisma as unknown as PrismaService,
      queue as unknown as Queue,
    );

    return {
      service,
      prisma,
      queue,
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules an expiry job for a valid pending offer', async () => {
    const { service, prisma, queue } = createHarness();

    prisma.$queryRaw.mockResolvedValueOnce([
      createEvent(),
    ]);

    prisma.emergencyCandidate.findUnique.mockResolvedValueOnce(
      createCandidate(),
    );

    await service.dispatchPendingEvents();

    expect(
      prisma.emergencyCandidate.findUnique,
    ).toHaveBeenCalledWith({
      where: {
        id: 'candidate-1',
      },
      select: {
        id: true,
        status: true,
        offerExpiresAt: true,
        request: {
          select: {
            status: true,
            offeredCandidateId: true,
          },
        },
      },
    });

    expect(queue.add).toHaveBeenCalledTimes(1);

    expect(queue.add).toHaveBeenCalledWith(
      EMERGENCY_OFFER_EXPIRY_JOB,
      {
        candidateId: 'candidate-1',
      },
      expect.objectContaining({
        jobId: 'expire-candidate-1',
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: true,
        removeOnFail: 1000,
      }),
    );

    expect(
      prisma.emergencyOutboxEvent.updateMany,
    ).toHaveBeenCalledWith({
      where: {
        id: 'outbox-1',
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: expect.objectContaining({
        status: EmergencyOutboxEventStatus.PROCESSED,
        lockedAt: null,
        lastError: null,
      }),
    });
  });

  it('reprocesses an event returned after a stale processing lock', async () => {
    const { service, prisma, queue } = createHarness();

    const staleEvent = createEvent({
      lockedAt: new Date(Date.now() - 61_000),
      attempts: 2,
    });

    prisma.$queryRaw.mockResolvedValueOnce([
      staleEvent,
    ]);

    prisma.emergencyCandidate.findUnique.mockResolvedValueOnce(
      createCandidate(),
    );

    await service.dispatchPendingEvents();

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);

    const query = prisma.$queryRaw.mock.calls[0]?.[0] as {
      sql?: string;
    };

    expect(query.sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(query.sql).toContain("INTERVAL '60 seconds'");

    expect(queue.add).toHaveBeenCalledTimes(1);

    expect(
      prisma.emergencyOutboxEvent.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'outbox-1',
          status: EmergencyOutboxEventStatus.PROCESSING,
        }),
        data: expect.objectContaining({
          status: EmergencyOutboxEventStatus.PROCESSED,
        }),
      }),
    );
  });

  it('marks an inactive candidate event as processed without scheduling a job', async () => {
    const { service, prisma, queue } = createHarness();

    prisma.$queryRaw.mockResolvedValueOnce([
      createEvent(),
    ]);

    prisma.emergencyCandidate.findUnique.mockResolvedValueOnce(
      createCandidate({
        status: EmergencyCandidateStatus.ACCEPTED,
      }),
    );

    await service.dispatchPendingEvents();

    expect(queue.add).not.toHaveBeenCalled();

    expect(
      prisma.emergencyOutboxEvent.updateMany,
    ).toHaveBeenCalledWith({
      where: {
        id: 'outbox-1',
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: expect.objectContaining({
        status: EmergencyOutboxEventStatus.PROCESSED,
      }),
    });
  });

  it('marks an unsupported event type as failed', async () => {
    const { service, prisma, queue } = createHarness();

    prisma.$queryRaw.mockResolvedValueOnce([
      createEvent({
        eventType: 'UNSUPPORTED_EVENT',
      }),
    ]);

    await service.dispatchPendingEvents();

    expect(
      prisma.emergencyCandidate.findUnique,
    ).not.toHaveBeenCalled();

    expect(queue.add).not.toHaveBeenCalled();

    expect(
      prisma.emergencyOutboxEvent.updateMany,
    ).toHaveBeenCalledWith({
      where: {
        id: 'outbox-1',
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: {
        status: EmergencyOutboxEventStatus.FAILED,
        lockedAt: null,
        lastError:
          'Unsupported outbox event type: UNSUPPORTED_EVENT',
      },
    });
  });

  it('retries a queue failure with exponential backoff', async () => {
    const { service, prisma, queue } = createHarness();

    const attempts = 3;
    const before = Date.now();

    prisma.$queryRaw.mockResolvedValueOnce([
      createEvent({
        attempts,
      }),
    ]);

    prisma.emergencyCandidate.findUnique.mockResolvedValueOnce(
      createCandidate(),
    );

    queue.add.mockRejectedValueOnce(
      new Error('Redis temporarily unavailable'),
    );

    await service.dispatchPendingEvents();

    expect(queue.add).toHaveBeenCalledTimes(1);

    const updateCall =
      prisma.emergencyOutboxEvent.updateMany.mock.calls[0]?.[0];

    expect(updateCall).toBeDefined();

    expect(updateCall.where).toEqual({
      id: 'outbox-1',
      status: EmergencyOutboxEventStatus.PROCESSING,
    });

    expect(updateCall.data.status).toBe(
      EmergencyOutboxEventStatus.PENDING,
    );

    expect(updateCall.data.lockedAt).toBeNull();

    expect(updateCall.data.lastError).toBe(
      'Redis temporarily unavailable',
    );

    // Attempt 3 gives a retry delay of 4 seconds.
    const availableAt = updateCall.data.availableAt as Date;

    expect(availableAt.getTime()).toBeGreaterThanOrEqual(
      before + 4000,
    );

    expect(availableAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 4100,
    );
  });

  it('does not start another dispatch cycle while one is running', async () => {
    const { service, prisma } = createHarness();

    let resolveQuery!: (events: ReturnType<typeof createEvent>[]) => void;

    const pendingQuery = new Promise<
      ReturnType<typeof createEvent>[]
    >((resolve) => {
      resolveQuery = resolve;
    });

    prisma.$queryRaw.mockReturnValueOnce(pendingQuery);

    const firstDispatch = service.dispatchPendingEvents();

    await Promise.resolve();

    const secondDispatch = service.dispatchPendingEvents();

    await secondDispatch;

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);

    resolveQuery([]);

    await firstDispatch;

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
