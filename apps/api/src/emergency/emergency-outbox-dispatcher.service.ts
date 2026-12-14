
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

import {
  EmergencyCandidateStatus,
  EmergencyRequestStatus,
  EmergencyOutboxEventStatus,
  Prisma,
} from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service.js';

import {
  EMERGENCY_OFFER_QUEUE,
  EMERGENCY_OFFER_EXPIRY_JOB,
  EMERGENCY_OFFER_EXPIRY_EVENT,
} from './emergency-queue.constants.js';

interface ClaimedOutboxEvent {
  id: string;
  candidateId: string;
  eventType: string;
  attempts: number;
  lockedAt: Date;
}

@Injectable()
export class EmergencyOutboxDispatcherService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    EmergencyOutboxDispatcherService.name,
  );

  private interval: ReturnType<typeof setInterval> | undefined;

  private isRunning = false;

  private readonly pollIntervalMs = 1000;

  private readonly batchSize = 25;

  private readonly lockTimeoutMs = 60_000;

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,

    @InjectQueue(EMERGENCY_OFFER_QUEUE)
    private readonly offerExpiryQueue: Queue,
  ) {}

  onModuleInit(): void {
    if (process.env.EMERGENCY_OUTBOX_DISPATCHER_ENABLED === 'false') {
      return;
    }

    void this.dispatchPendingEvents();

    this.interval = setInterval(() => {
      void this.dispatchPendingEvents();
    }, this.pollIntervalMs);
  }

  onModuleDestroy(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  async dispatchPendingEvents(): Promise<void> {
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;

    try {
      const events = await this.claimEvents();

      for (const event of events) {
        await this.processEvent(event);
      }
    } catch (error) {
      this.logger.error(
        'Emergency outbox dispatch cycle failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }

  private async claimEvents(): Promise<ClaimedOutboxEvent[]> {
    return this.prisma.$queryRaw<ClaimedOutboxEvent[]>(
      Prisma.sql`
        WITH picked AS (
          SELECT "id"
          FROM "EmergencyOutboxEvent"
          WHERE
            (
              "status" = 'PENDING'::"EmergencyOutboxEventStatus"
              AND "availableAt" <= NOW()
            )
            OR
            (
              "status" = 'PROCESSING'::"EmergencyOutboxEventStatus"
              AND "lockedAt" <= NOW() - INTERVAL '60 seconds'
            )
          ORDER BY "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${this.batchSize}
        )
        UPDATE "EmergencyOutboxEvent" AS event
        SET
          "status" = 'PROCESSING'::"EmergencyOutboxEventStatus",
          "lockedAt" = NOW(),
          "attempts" = event."attempts" + 1,
          "updatedAt" = NOW()
        FROM picked
        WHERE event."id" = picked."id"
        RETURNING
          event."id",
          event."candidateId",
          event."eventType",
          event."attempts",
          event."lockedAt"
      `,
    );
  }

  private async processEvent(
    event: ClaimedOutboxEvent,
  ): Promise<void> {
    if (event.eventType !== EMERGENCY_OFFER_EXPIRY_EVENT) {
      await this.markFailed(
        event,
        `Unsupported outbox event type: ${event.eventType}`,
      );

      return;
    }

    try {
      const candidate =
        await this.prisma.emergencyCandidate.findUnique({
          where: {
            id: event.candidateId,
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

      // An accepted, rejected, cancelled, expired, or otherwise
      // inactive offer does not need an expiry job.
      if (
        !candidate ||
        candidate.status !== EmergencyCandidateStatus.PENDING ||
        !candidate.offerExpiresAt ||
        candidate.request.status !==
          EmergencyRequestStatus.PENDING ||
        candidate.request.offeredCandidateId !== candidate.id
      ) {
        await this.markProcessed(event);
        return;
      }

      const delay = Math.max(
        0,
        candidate.offerExpiresAt.getTime() - Date.now(),
      );

      // BullMQ job IDs must not contain colons.
      // Reusing this deterministic ID makes retries idempotent
      // while the job exists in Redis.
      await this.offerExpiryQueue.add(
        EMERGENCY_OFFER_EXPIRY_JOB,
        {
          candidateId: candidate.id,
        },
        {
          jobId: `expire-${candidate.id}`,
          delay,
          attempts: 5,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );

      await this.markProcessed(event);
    } catch (error) {
      await this.scheduleRetry(event, error);
    }
  }

  private async markProcessed(
    event: ClaimedOutboxEvent,
  ): Promise<void> {
    await this.prisma.emergencyOutboxEvent.updateMany({
      where: {
        id: event.id,
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: {
        status: EmergencyOutboxEventStatus.PROCESSED,
        processedAt: new Date(),
        lockedAt: null,
        lastError: null,
      },
    });
  }

  private async markFailed(
    event: ClaimedOutboxEvent,
    reason: string,
  ): Promise<void> {
    await this.prisma.emergencyOutboxEvent.updateMany({
      where: {
        id: event.id,
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: {
        status: EmergencyOutboxEventStatus.FAILED,
        lockedAt: null,
        lastError: reason.slice(0, 1000),
      },
    });

    this.logger.error(
      `Emergency outbox event ${event.id} failed: ${reason}`,
    );
  }

  private async scheduleRetry(
    event: ClaimedOutboxEvent,
    error: unknown,
  ): Promise<void> {
    const message =
      error instanceof Error ? error.message : String(error);

    // Exponential retry delay, capped at 60 seconds.
    const exponent = Math.min(event.attempts - 1, 6);

    const delayMs = Math.min(
      60_000,
      1000 * 2 ** Math.max(0, exponent),
    );

    const availableAt = new Date(Date.now() + delayMs);

    await this.prisma.emergencyOutboxEvent.updateMany({
      where: {
        id: event.id,
        status: EmergencyOutboxEventStatus.PROCESSING,
      },
      data: {
        status: EmergencyOutboxEventStatus.PENDING,
        availableAt,
        lockedAt: null,
        lastError: message.slice(0, 1000),
      },
    });

    this.logger.warn(
      `Emergency outbox event ${event.id} will retry in ${delayMs}ms: ${message}`,
    );
  }
}
