import {
  ChargerStatus,
  EmergencyCandidateStatus,
  EmergencyRequestStatus,
  ReservationStatus,
  VerificationStatus,
} from '@prisma/client';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { EmergencyService } from './emergency.service.js';

// ==================================================
// EXISTING EMERGENCY SERVICE TESTS
// ==================================================

describe('EmergencyService - offer expiry and acceptance', () => {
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

    reservation: {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    hostProfile: {
      findFirst: vi.fn().mockResolvedValue({ id: 'verified-profile' }),
    },
  };

  const prisma = {
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
  };

  const gateway = {
    emitDriver: vi.fn(),
  };

  let service: EmergencyService;
  let advanceToNextCandidate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    service = new EmergencyService(
      prisma as never,
      {} as never,
      gateway as never,
      {} as never,
    );

    advanceToNextCandidate = vi.fn().mockResolvedValue(undefined);

    (service as any).notifyNextCandidate = advanceToNextCandidate;
  });

  it('expires an overdue offer and advances to the next candidate', async () => {
    tx.emergencyCandidate.findUnique.mockResolvedValue({
      requestId: 'request-1',
    });

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: 'candidate-1',
    });

    tx.emergencyCandidate.findFirst.mockResolvedValue({
      id: 'candidate-1',
    });

    const result = await service.expireCandidate('candidate-1');

    expect(result).toBe(true);

    expect(tx.emergencyCandidate.update).toHaveBeenCalledWith({
      where: { id: 'candidate-1' },
      data: {
        status: EmergencyCandidateStatus.EXPIRED,
        respondedAt: expect.any(Date),
      },
    });

    expect(tx.emergencyRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'request-1',
        offeredCandidateId: 'candidate-1',
        status: EmergencyRequestStatus.PENDING,
      },
      data: {
        offeredCandidateId: null,
      },
    });

    expect(advanceToNextCandidate).toHaveBeenCalledWith('request-1');
  });

  it('does not expire an offer that has not reached its expiry time', async () => {
    tx.emergencyCandidate.findUnique.mockResolvedValue({
      requestId: 'request-1',
    });

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: 'candidate-1',
    });

    tx.emergencyCandidate.findFirst.mockResolvedValue(null);

    const result = await service.expireCandidate('candidate-1');

    expect(result).toBe(false);
    expect(tx.emergencyCandidate.update).not.toHaveBeenCalled();
    expect(advanceToNextCandidate).not.toHaveBeenCalled();
  });

  it('does not process an offer when the request is no longer pending', async () => {
    tx.emergencyCandidate.findUnique.mockResolvedValue({
      requestId: 'request-1',
    });

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.ACCEPTED,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: null,
    });

    const result = await service.expireCandidate('candidate-1');

    expect(result).toBe(false);
    expect(tx.emergencyCandidate.findFirst).not.toHaveBeenCalled();
    expect(advanceToNextCandidate).not.toHaveBeenCalled();
  });

  it('expires the entire request when its deadline has passed', async () => {
    tx.emergencyCandidate.findUnique.mockResolvedValue({
      requestId: 'request-1',
    });

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() - 60_000),
      offeredCandidateId: 'candidate-1',
    });

    const result = await service.expireCandidate('candidate-1');

    expect(result).toBe(false);

    expect(tx.emergencyRequest.update).toHaveBeenCalledWith({
      where: { id: 'request-1' },
      data: {
        status: EmergencyRequestStatus.EXPIRED,
        offeredCandidateId: null,
      },
    });

    expect(tx.emergencyCandidate.updateMany).toHaveBeenCalled();

    expect(advanceToNextCandidate).not.toHaveBeenCalled();
  });

  it('rejects an active offer and advances to the next candidate', async () => {
    const activeCandidate = {
      id: 'candidate-1',
      requestId: 'request-1',
      hostId: 'host-1',
      status: EmergencyCandidateStatus.PENDING,
      offeredAt: new Date(Date.now() - 5_000),
      offerExpiresAt: new Date(Date.now() + 25_000),
      request: {
        offeredCandidateId: 'candidate-1',
        status: EmergencyRequestStatus.PENDING,
      },
    };

    tx.emergencyCandidate.findFirst
      .mockResolvedValueOnce({ requestId: 'request-1' })
      .mockResolvedValueOnce(activeCandidate);

    const result = await service.reject('host-1', 'candidate-1');

    expect(result).toEqual({
      status: EmergencyCandidateStatus.REJECTED,
    });

    expect(tx.emergencyCandidate.update).toHaveBeenCalledWith({
      where: { id: 'candidate-1' },
      data: {
        status: EmergencyCandidateStatus.REJECTED,
        respondedAt: expect.any(Date),
      },
    });

    expect(tx.emergencyRequest.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'request-1',
        offeredCandidateId: 'candidate-1',
        status: EmergencyRequestStatus.PENDING,
      },
      data: {
        offeredCandidateId: null,
      },
    });

    expect(advanceToNextCandidate).toHaveBeenCalledWith('request-1');
  });

  it('accepts an active offer and creates a confirmed emergency reservation', async () => {
    const now = Date.now();

    const reservation = {
      id: 'reservation-1',
      chargerId: 'charger-1',
      driverId: 'driver-1',
      emergencyRequestId: 'request-1',
      status: ReservationStatus.CONFIRMED,
      isEmergency: true,
      totalAmountPaise: 0,
    };

    const activeCandidate = {
      id: 'candidate-1',
      requestId: 'request-1',
      hostId: 'host-1',
      chargerId: 'charger-1',
      status: EmergencyCandidateStatus.PENDING,
      offeredAt: new Date(now - 5_000),
      offerExpiresAt: new Date(now + 25_000),

      request: {
        id: 'request-1',
        driverId: 'driver-1',
        requestedMinutes: 30,
        status: EmergencyRequestStatus.PENDING,
        expiresAt: new Date(now + 60_000),
        offeredCandidateId: 'candidate-1',
      },

      charger: {
        status: ChargerStatus.ACTIVE,
        verification: VerificationStatus.VERIFIED,
        availabilityConfirmedAt: new Date(),
        emergencyEnabled: true,
      },
    };

    tx.emergencyCandidate.findFirst
      .mockResolvedValueOnce({ requestId: 'request-1' })
      .mockResolvedValueOnce(activeCandidate);

    tx.emergencyRequest.updateMany.mockResolvedValueOnce({
      count: 1,
    });

    tx.reservation.create.mockResolvedValueOnce(reservation);

    const result = await service.accept('host-1', 'candidate-1');

    expect(result).toEqual({ reservation });

    expect(tx.emergencyRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'request-1',
          status: EmergencyRequestStatus.PENDING,
          offeredCandidateId: 'candidate-1',
        }),

        data: {
          status: EmergencyRequestStatus.ACCEPTED,
          acceptedCandidateId: 'candidate-1',
          offeredCandidateId: null,
        },
      }),
    );

    expect(tx.reservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        chargerId: 'charger-1',
        driverId: 'driver-1',
        emergencyRequestId: 'request-1',
        status: ReservationStatus.CONFIRMED,
        totalAmountPaise: 0,
        isEmergency: true,
      }),
    });

    expect(tx.emergencyCandidate.update).toHaveBeenCalledWith({
      where: { id: 'candidate-1' },
      data: {
        status: EmergencyCandidateStatus.ACCEPTED,
        respondedAt: expect.any(Date),
      },
    });

    expect(tx.emergencyCandidate.updateMany).toHaveBeenCalledWith({
      where: {
        requestId: 'request-1',
        id: { not: 'candidate-1' },
        status: EmergencyCandidateStatus.PENDING,
      },

      data: {
        status: EmergencyCandidateStatus.EXPIRED,
        respondedAt: expect.any(Date),
      },
    });

    expect(gateway.emitDriver).toHaveBeenCalledWith(
      'driver-1',
      'emergency.accepted',
      { requestId: 'request-1' },
    );
  });

  it('rejects an otherwise active offer when the host is no longer verified', async () => {
    const now = Date.now();
    tx.emergencyCandidate.findFirst
      .mockResolvedValueOnce({ requestId: 'request-1' })
      .mockResolvedValueOnce({
        id: 'candidate-1',
        requestId: 'request-1',
        hostId: 'host-1',
        status: EmergencyCandidateStatus.PENDING,
        offeredAt: new Date(now - 1_000),
        offerExpiresAt: new Date(now + 20_000),
        request: {
          id: 'request-1',
          driverId: 'driver-1',
          requestedMinutes: 30,
          status: EmergencyRequestStatus.PENDING,
          expiresAt: new Date(now + 60_000),
          offeredCandidateId: 'candidate-1',
        },
        charger: {
          status: ChargerStatus.ACTIVE,
          verification: VerificationStatus.VERIFIED,
          availabilityConfirmedAt: new Date(),
          emergencyEnabled: true,
        },
      });
    tx.hostProfile.findFirst.mockResolvedValueOnce(null);

    await expect(service.accept('host-1', 'candidate-1')).rejects.toThrow(
      'Host verification is not approved',
    );
    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(tx.emergencyRequest.updateMany).not.toHaveBeenCalled();
  });

  it('does not create a reservation when another host already accepted', async () => {
    const now = Date.now();

    const activeCandidate = {
      id: 'candidate-1',
      requestId: 'request-1',
      hostId: 'host-1',
      chargerId: 'charger-1',
      status: EmergencyCandidateStatus.PENDING,
      offeredAt: new Date(now - 5_000),
      offerExpiresAt: new Date(now + 25_000),

      request: {
        id: 'request-1',
        driverId: 'driver-1',
        requestedMinutes: 30,
        status: EmergencyRequestStatus.PENDING,
        expiresAt: new Date(now + 60_000),
        offeredCandidateId: 'candidate-1',
      },

      charger: {
        status: ChargerStatus.ACTIVE,
        verification: VerificationStatus.VERIFIED,
        availabilityConfirmedAt: new Date(),
        emergencyEnabled: true,
      },
    };

    tx.emergencyCandidate.findFirst
      .mockResolvedValueOnce({ requestId: 'request-1' })
      .mockResolvedValueOnce(activeCandidate);

    tx.emergencyRequest.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(
      service.accept('host-1', 'candidate-1'),
    ).rejects.toThrow('Another host already accepted');

    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(tx.emergencyCandidate.update).not.toHaveBeenCalled();
    expect(gateway.emitDriver).not.toHaveBeenCalled();
  });
});

// ==================================================
// SEQUENTIAL OFFER TESTS
// ==================================================

describe('EmergencyService - sequential host offers', () => {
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
    add: vi.fn().mockResolvedValue({ id: 'expiry-job-1' }),
  };

  const notifications = {
    notifyHost: vi.fn().mockResolvedValue(true),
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

  it('offers the request to the highest-ranked pending candidate first', async () => {
    const candidate = {
      id: 'candidate-1',
      hostId: 'host-1',
      expiresAt: new Date(Date.now() + 60_000),
      offerExpiresAt: new Date(Date.now() + 30_000),
    };

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: null,
    });

    tx.emergencyCandidate.findFirst.mockResolvedValue(candidate);

    await (service as any).notifyNextCandidate('request-1');

    expect(tx.emergencyCandidate.findFirst).toHaveBeenCalledWith({
      where: {
        requestId: 'request-1',
        status: EmergencyCandidateStatus.PENDING,
        offeredAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      orderBy: { rank: 'asc' },
    });

    expect(tx.emergencyCandidate.update).toHaveBeenCalledWith({
      where: { id: 'candidate-1' },
      data: {
        offeredAt: expect.any(Date),
        offerExpiresAt: expect.any(Date),
      },
    });

    expect(tx.emergencyRequest.update).toHaveBeenCalledWith({
      where: { id: 'request-1' },
      data: {
        offeredCandidateId: 'candidate-1',
      },
    });

    expect(tx.emergencyOutboxEvent.create).toHaveBeenCalledWith({
      data: {
        candidateId: 'candidate-1',
        eventType: 'EMERGENCY_OFFER_EXPIRY',
      },
      select: {
        id: true,
      },
    });

    expect(queue.add).toHaveBeenCalledWith(
      expect.any(String),
      { candidateId: 'candidate-1' },
      expect.objectContaining({
        jobId: 'expire-candidate-1',
      }),
    );

    expect(prisma.emergencyOutboxEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'outbox-event-1',
          status: {
            in: ['PENDING', 'PROCESSING'],
          },
        },
        data: expect.objectContaining({
          status: 'PROCESSED',
          processedAt: expect.any(Date),
          lockedAt: null,
          lastError: null,
        }),
      }),
    );

    expect(notifications.notifyHost).toHaveBeenCalledWith(
      'candidate-1',
      'host-1',
      'request-1',
    );
  });

  it('does not notify another host while an active offer exists', async () => {
    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: 'candidate-1',
    });

    tx.emergencyCandidate.findUnique.mockResolvedValue({
      id: 'candidate-1',
      status: EmergencyCandidateStatus.PENDING,
      offerExpiresAt: new Date(Date.now() + 20_000),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await (service as any).notifyNextCandidate('request-1');

    expect(tx.emergencyCandidate.findFirst).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(notifications.notifyHost).not.toHaveBeenCalled();
  });

  it('expires an old offer and advances to the next unoffered candidate', async () => {
    const nextCandidate = {
      id: 'candidate-2',
      hostId: 'host-2',
      expiresAt: new Date(Date.now() + 60_000),
      offerExpiresAt: new Date(Date.now() + 30_000),
    };

    tx.emergencyRequest.findUnique.mockResolvedValue({
      id: 'request-1',
      status: EmergencyRequestStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
      offeredCandidateId: 'candidate-1',
    });

    tx.emergencyCandidate.findUnique.mockResolvedValue({
      id: 'candidate-1',
      status: EmergencyCandidateStatus.PENDING,
      offerExpiresAt: new Date(Date.now() - 1_000),
      expiresAt: new Date(Date.now() + 60_000),
    });

    tx.emergencyCandidate.findFirst.mockResolvedValue(nextCandidate);

    await (service as any).notifyNextCandidate('request-1');

    expect(tx.emergencyCandidate.update).toHaveBeenCalledWith({
      where: { id: 'candidate-1' },
      data: {
        status: EmergencyCandidateStatus.EXPIRED,
        respondedAt: expect.any(Date),
      },
    });

    expect(tx.emergencyCandidate.findFirst).toHaveBeenCalledWith({
      where: {
        requestId: 'request-1',
        status: EmergencyCandidateStatus.PENDING,
        offeredAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      orderBy: { rank: 'asc' },
    });

    expect(tx.emergencyRequest.update).toHaveBeenCalledWith({
      where: { id: 'request-1' },
      data: { offeredCandidateId: null },
    });

    expect(tx.emergencyRequest.update).toHaveBeenCalledWith({
      where: { id: 'request-1' },
      data: { offeredCandidateId: 'candidate-2' },
    });

    expect(tx.emergencyOutboxEvent.create).toHaveBeenCalledWith({
      data: {
        candidateId: 'candidate-2',
        eventType: 'EMERGENCY_OFFER_EXPIRY',
      },
      select: {
        id: true,
      },
    });

    expect(notifications.notifyHost).toHaveBeenCalledWith(
      'candidate-2',
      'host-2',
      'request-1',
    );
  });
});

describe('EmergencyService - verification eligibility', () => {
  it('lists an offer only to a currently verified host and host profile', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new EmergencyService(
      { emergencyCandidate: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.listForHost('host-1');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          hostId: 'host-1',
          charger: {
            host: {
              verificationStatus: VerificationStatus.VERIFIED,
              hostProfile: { verification: VerificationStatus.VERIFIED },
            },
          },
        }),
      }),
    );
  });
});
