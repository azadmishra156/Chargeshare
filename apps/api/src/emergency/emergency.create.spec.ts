
import { EmergencyRequestStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmergencyService } from './emergency.service.js';

describe('EmergencyService - creation response privacy', () => {
  const driverId = '11111111-1111-4111-8111-111111111111';
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const requestId = '33333333-3333-4333-8333-333333333333';
  const candidateId = '44444444-4444-4444-8444-444444444444';
  const chargerId = '55555555-5555-4555-8555-555555555555';
  const hostId = '66666666-6666-4666-8666-666666666666';

  const dto = {
    vehicleId,
    latitude: 18.5204,
    longitude: 73.8567,
    radiusMeters: 10000,
    candidateLimit: 5,
    requestedMinutes: 60,
    idempotencyKey: 'privacy-test-key',
  };

  let service: EmergencyService;
  let prisma: any;
  let tx: any;
  let gateway: any;

  const expiresAt = new Date(Date.now() + 300_000);

  const requestWithInternalCandidateData = () => ({
    id: requestId,
    driverId,
    status: EmergencyRequestStatus.PENDING,
    expiresAt,
    acceptedCandidateId: null,
    candidates: [
      {
        id: candidateId,
        requestId,
        chargerId,
        hostId,
        rank: 1,
        distanceMeters: 125,
        compatibleConnectors: ['CCS_2'],
        status: 'PENDING',
        expiresAt,
        offeredAt: new Date(),
        offerExpiresAt: new Date(Date.now() + 30_000),
        charger: {
          id: chargerId,
          hostId,
          title: 'Private Charger',
          addressLine1: 'Private Street 123',
          vehicleAccessInfo: 'Use the private side entrance',
        },
      },
    ],
  });

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      emergencyRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: requestId }),
      },
      emergencyCandidate: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    prisma = {
      emergencyRequest: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
      },
      vehicle: {
        findFirst: vi.fn(),
      },
      reservation: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      $queryRaw: vi.fn(),
      $transaction: vi.fn(
        async (callback: (transaction: any) => Promise<any>) =>
          callback(tx),
      ),
    };

    gateway = {
      emitDriver: vi.fn(),
    };

    service = new EmergencyService(
      prisma,
      {} as never,
      gateway,
      {} as never,
    );

    // Prevent the background offer workflow from running in these unit tests.
    (service as any).notifyNextCandidate = vi.fn().mockResolvedValue(undefined);
  });

  it('returns a safe response when an idempotent request already exists', async () => {
    prisma.emergencyRequest.findUnique.mockResolvedValue({
      id: requestId,
    });

    prisma.emergencyRequest.findFirst.mockResolvedValue(
      requestWithInternalCandidateData(),
    );

    const result = await service.create(driverId, dto);

    expect(prisma.emergencyRequest.findUnique).toHaveBeenCalledWith({
      where: {
        driverId_idempotencyKey: {
          driverId,
          idempotencyKey: dto.idempotencyKey,
        },
      },
    });

    expect(result).toEqual({
      id: requestId,
      status: EmergencyRequestStatus.PENDING,
      expiresAt,
      charger: undefined,
    });

    expect(result).not.toHaveProperty('candidates');
    expect(result).not.toHaveProperty('hostId');
    expect(result).not.toHaveProperty('chargerId');
  });

  it('returns a safe response after creating a new emergency request', async () => {
    prisma.emergencyRequest.findUnique.mockResolvedValue(null);

    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      connectorTypes: ['CCS_2'],
    });

    prisma.$queryRaw.mockResolvedValue([
      {
        id: chargerId,
        hostId,
        distance: 125,
        types: ['CCS_2'],
      },
    ]);

    prisma.emergencyRequest.findFirst.mockResolvedValue(
      requestWithInternalCandidateData(),
    );

    const result = await service.create(driverId, dto);

    expect(tx.emergencyRequest.create).toHaveBeenCalled();
    expect(tx.emergencyCandidate.createMany).toHaveBeenCalled();

    expect(gateway.emitDriver).toHaveBeenCalledWith(
      driverId,
      'emergency.created',
      { requestId },
    );

    expect(result).toEqual({
      id: requestId,
      status: EmergencyRequestStatus.PENDING,
      expiresAt,
      charger: undefined,
    });

    expect(result).not.toHaveProperty('candidates');
    expect(result).not.toHaveProperty('hostId');
    expect(result).not.toHaveProperty('chargerId');
  });

  it('recovers only the driver’s current request and serializes it safely', async () => {
    prisma.emergencyRequest.findFirst
      .mockResolvedValueOnce({ id: requestId })
      .mockResolvedValueOnce(requestWithInternalCandidateData());
    const result = await service.getCurrentForDriver(driverId);
    expect(result?.id).toBe(requestId);
    expect(prisma.emergencyRequest.findFirst.mock.calls[0][0].where.driverId).toBe(driverId);
    expect(prisma.emergencyRequest.findFirst.mock.calls[0][0].where.OR).toEqual([
      expect.objectContaining({ status: 'PENDING', expiresAt: { gt: expect.any(Date) } }),
      expect.objectContaining({ status: 'ACCEPTED', reservation: { is: expect.objectContaining({ endsAt: { gt: expect.any(Date) } }) } }),
    ]);
    expect(prisma.emergencyRequest.findFirst.mock.calls[1][0].where).toEqual({ id: requestId, driverId });
  });

  it('does not create a duplicate when a current request already exists', async () => {
    prisma.emergencyRequest.findUnique.mockResolvedValue(null);
    prisma.vehicle.findFirst.mockResolvedValue({ id: vehicleId, connectorTypes: ['CCS_2'] });
    prisma.$queryRaw.mockResolvedValue([]);
    tx.emergencyRequest.findFirst.mockResolvedValue({ id: requestId });
    prisma.emergencyRequest.findFirst.mockResolvedValue(requestWithInternalCandidateData());
    expect((await service.create(driverId, dto)).id).toBe(requestId);
    expect(tx.emergencyRequest.create).not.toHaveBeenCalled();
    expect(tx.emergencyCandidate.createMany).not.toHaveBeenCalled();
  });

  it('reports expired pending requests even if the expiry worker has not run', async () => {
    prisma.emergencyRequest.findFirst.mockResolvedValue({ ...requestWithInternalCandidateData(), expiresAt: new Date(0) });
    expect((await service.getForDriver(driverId, requestId)).status).toBe('EXPIRED');
  });

  it('reports a completed accepted reservation after a restart', async () => {
    prisma.emergencyRequest.findFirst.mockResolvedValue({
      ...requestWithInternalCandidateData(), status: 'ACCEPTED',
      reservation: { status: 'COMPLETED', endsAt: new Date() },
    });
    expect((await service.getForDriver(driverId, requestId)).status).toBe('COMPLETED');
  });

  it('returns no current request when there is no owned active request', async () => {
    prisma.emergencyRequest.findFirst.mockResolvedValue(null);
    expect(await service.getCurrentForDriver(driverId)).toBeNull();
  });
});
