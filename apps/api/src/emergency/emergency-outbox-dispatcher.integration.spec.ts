
import { randomUUID } from 'node:crypto';

import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';

import { Queue } from 'bullmq';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

import { EmergencyOutboxDispatcherService } from './emergency-outbox-dispatcher.service.js';

import {
  EMERGENCY_OFFER_EXPIRY_EVENT,
  EMERGENCY_OFFER_EXPIRY_JOB,
  EMERGENCY_OFFER_QUEUE,
} from './emergency-queue.constants.js';

import {
  EmergencyCandidateStatus,
  EmergencyOutboxEventStatus,
} from '@prisma/client';

interface Fixture {
  driverId: string;
  hostId: string;
  vehicleId: string;
  chargerId: string;
  requestId: string;
  candidateId: string;
  outboxEventId: string;
  jobId: string;
}

describe('Emergency outbox dispatcher integration', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let queue: Queue;
  let fixture: Fixture | undefined;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
        }),
        PrismaModule,
      ],
    }).compile();

    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);

    const redisUrl = new URL(
      process.env.REDIS_URL ?? 'redis://localhost:6379',
    );

    queue = new Queue(EMERGENCY_OFFER_QUEUE, {
      connection: {
        host: redisUrl.hostname,
        port: Number(redisUrl.port || 6379),
        username: redisUrl.username
          ? decodeURIComponent(redisUrl.username)
          : undefined,
        password: redisUrl.password
          ? decodeURIComponent(redisUrl.password)
          : undefined,
        db: Number(redisUrl.pathname.slice(1) || 0),
        maxRetriesPerRequest: null,
        ...(redisUrl.protocol === 'rediss:'
          ? { tls: {} }
          : {}),
      },
    });

    await queue.waitUntilReady();
  });

  async function createFixture(): Promise<Fixture> {
    const unique = randomUUID();

    const driver = await prisma.user.create({
      data: {
        phone: `+91${Date.now().toString().slice(-10)}${Math.floor(
          Math.random() * 1000000,
        )
          .toString()
          .padStart(6, '0')}`,
        email: `outbox-driver-${unique}@example.test`,
        passwordHash: 'integration-test-placeholder',
        roles: ['DRIVER'],
      },
    });

    const host = await prisma.user.create({
      data: {
        phone: `+92${Date.now().toString().slice(-10)}${Math.floor(
          Math.random() * 1000000,
        )
          .toString()
          .padStart(6, '0')}`,
        email: `outbox-host-${unique}@example.test`,
        passwordHash: 'integration-test-placeholder',
        roles: ['HOST'],
      },
    });

    const vehicle = await prisma.vehicle.create({
      data: {
        ownerId: driver.id,
        brand: 'Integration',
        model: 'Test Vehicle',
        manufacturingYear: 2025,
        batteryCapacityKwh: 50,
        connectorTypes: ['CCS_2'],
        acChargingLimitKw: 7.2,
        dcChargingSupported: true,
        dcChargingLimitKw: 50,
        isDefault: true,
      },
    });

    const charger = await prisma.charger.create({
      data: {
        hostId: host.id,
        title: 'Outbox Integration Charger',
        addressLine1: 'Integration Test Address',
        locality: 'Test Locality',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411038',
        latitude: 18.5204,
        longitude: 73.8567,
        access: 'PRIVATE',
        powerType: 'AC_DC',
        status: 'ACTIVE',
        verification: 'VERIFIED',
        availabilityConfirmedAt: new Date(),
        pricePerKwhPaise: 1000,
        parkingCapacity: 1,
        emergencyEnabled: true,
      },
    });

    const request = await prisma.emergencyRequest.create({
      data: {
        driverId: driver.id,
        vehicleId: vehicle.id,
        idempotencyKey: `outbox-${unique}`,
        latitude: 18.5204,
        longitude: 73.8567,
        radiusMeters: 5000,
        candidateLimit: 1,
        requestedMinutes: 30,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const candidate = await prisma.emergencyCandidate.create({
      data: {
        requestId: request.id,
        chargerId: charger.id,
        hostId: host.id,
        rank: 1,
        distanceMeters: 100,
        compatibleConnectors: ['CCS_2'],
        status: 'PENDING',
        expiresAt: request.expiresAt,
        offeredAt: new Date(),
        offerExpiresAt: new Date(Date.now() + 20 * 60 * 1000),
      },
    });

    await prisma.emergencyRequest.update({
      where: {
        id: request.id,
      },
      data: {
        offeredCandidateId: candidate.id,
      },
    });

    const outboxEvent = await prisma.emergencyOutboxEvent.create({
      data: {
        candidateId: candidate.id,
        eventType: EMERGENCY_OFFER_EXPIRY_EVENT,
        // In the past, as the database clock can be slightly behind this one.
        availableAt: new Date(Date.now() - 1000),
      },
    });

    return {
      driverId: driver.id,
      hostId: host.id,
      vehicleId: vehicle.id,
      chargerId: charger.id,
      requestId: request.id,
      candidateId: candidate.id,
      outboxEventId: outboxEvent.id,
      jobId: `expire-${candidate.id}`,
    };
  }

  beforeEach(async () => {
    fixture = await createFixture();
  });

  afterEach(async () => {
    if (!fixture) {
      return;
    }

    const job = await queue.getJob(fixture.jobId);

    if (job) {
      await job.remove();
    }

    await prisma.emergencyOutboxEvent.deleteMany({
      where: {
        candidateId: fixture.candidateId,
      },
    });

    await prisma.emergencyCandidate.deleteMany({
      where: {
        id: fixture.candidateId,
      },
    });

    await prisma.emergencyRequest.deleteMany({
      where: {
        id: fixture.requestId,
      },
    });

    await prisma.charger.deleteMany({
      where: {
        id: fixture.chargerId,
      },
    });

    await prisma.vehicle.deleteMany({
      where: {
        id: fixture.vehicleId,
      },
    });

    await prisma.user.deleteMany({
      where: {
        id: {
          in: [fixture.driverId, fixture.hostId],
        },
      },
    });

    fixture = undefined;
  });

  afterAll(async () => {
    if (queue) {
      await queue.close();
    }

    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('dispatches a real pending outbox event to Redis', async () => {
    const dispatcher = new EmergencyOutboxDispatcherService(
      prisma,
      queue,
    );

    await dispatcher.dispatchPendingEvents();

    const event = await prisma.emergencyOutboxEvent.findUniqueOrThrow({
      where: {
        id: fixture!.outboxEventId,
      },
    });

    expect(event.status).toBe(
      EmergencyOutboxEventStatus.PROCESSED,
    );

    expect(event.attempts).toBe(1);

    const job = await queue.getJob(fixture!.jobId);

    expect(job).toBeDefined();

    expect(job?.name).toBe(EMERGENCY_OFFER_EXPIRY_JOB);

    expect(job?.data).toEqual({
      candidateId: fixture!.candidateId,
    });

    expect(await job?.getState()).toBe('delayed');
  });

  it('recovers an event with a stale PROCESSING lock', async () => {
    await prisma.emergencyOutboxEvent.update({
      where: {
        id: fixture!.outboxEventId,
      },
      data: {
        status: EmergencyOutboxEventStatus.PROCESSING,
        lockedAt: new Date(Date.now() - 61_000),
        attempts: 1,
      },
    });

    const dispatcher = new EmergencyOutboxDispatcherService(
      prisma,
      queue,
    );

    await dispatcher.dispatchPendingEvents();

    const event = await prisma.emergencyOutboxEvent.findUniqueOrThrow({
      where: {
        id: fixture!.outboxEventId,
      },
    });

    expect(event.status).toBe(
      EmergencyOutboxEventStatus.PROCESSED,
    );

    expect(event.attempts).toBe(2);

    expect(event.lockedAt).toBeNull();

    expect(await queue.getJob(fixture!.jobId)).toBeDefined();
  });

  it('does not schedule an expiry job for an accepted candidate', async () => {
    await prisma.emergencyCandidate.update({
      where: {
        id: fixture!.candidateId,
      },
      data: {
        status: EmergencyCandidateStatus.ACCEPTED,
      },
    });

    const dispatcher = new EmergencyOutboxDispatcherService(
      prisma,
      queue,
    );

    await dispatcher.dispatchPendingEvents();

    const event = await prisma.emergencyOutboxEvent.findUniqueOrThrow({
      where: {
        id: fixture!.outboxEventId,
      },
    });

    expect(event.status).toBe(
      EmergencyOutboxEventStatus.PROCESSED,
    );

    expect(await queue.getJob(fixture!.jobId)).toBeUndefined();
  });

  it('reuses the deterministic job ID when the same event is dispatched again', async () => {
    const dispatcher = new EmergencyOutboxDispatcherService(
      prisma,
      queue,
    );

    await dispatcher.dispatchPendingEvents();

    const originalJob = await queue.getJob(fixture!.jobId);

    expect(originalJob).toBeDefined();

    await prisma.emergencyOutboxEvent.update({
      where: {
        id: fixture!.outboxEventId,
      },
      data: {
        status: EmergencyOutboxEventStatus.PENDING,
        processedAt: null,
        lockedAt: null,
        availableAt: new Date(Date.now() - 1000),
      },
    });

    await dispatcher.dispatchPendingEvents();

    const repeatedJob = await queue.getJob(fixture!.jobId);

    expect(repeatedJob).toBeDefined();

    expect(repeatedJob?.id).toBe(originalJob?.id);

    const event = await prisma.emergencyOutboxEvent.findUniqueOrThrow({
      where: {
        id: fixture!.outboxEventId,
      },
    });

    expect(event.status).toBe(
      EmergencyOutboxEventStatus.PROCESSED,
    );
  });

  it('handles concurrent dispatchers without creating different jobs', async () => {
    const firstDispatcher =
      new EmergencyOutboxDispatcherService(prisma, queue);

    const secondDispatcher =
      new EmergencyOutboxDispatcherService(prisma, queue);

    await Promise.all([
      firstDispatcher.dispatchPendingEvents(),
      secondDispatcher.dispatchPendingEvents(),
    ]);

    const event = await prisma.emergencyOutboxEvent.findUniqueOrThrow({
      where: {
        id: fixture!.outboxEventId,
      },
    });

    expect(event.status).toBe(
      EmergencyOutboxEventStatus.PROCESSED,
    );

    const job = await queue.getJob(fixture!.jobId);

    expect(job).toBeDefined();

    expect(job?.data.candidateId).toBe(fixture!.candidateId);
  });
});
