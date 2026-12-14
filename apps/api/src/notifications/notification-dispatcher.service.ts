import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { NotificationDispatchStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';

import { PrismaService } from '../prisma/prisma.service.js';
import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_QUEUE,
} from './notification.constants.js';
import { errorText } from './notifications.service.js';

const POLL_INTERVAL_MS = 1000;
const BATCH_SIZE = 50;
/** Longer than all BullMQ attempts of one job take together. */
const LOCK_TIMEOUT_MS = 60_000;
/** After this a live push is no longer useful; the inbox entry remains. */
const PUSH_WINDOW_MS = 60 * 60_000;

/**
 * Moves committed notifications from the database to BullMQ, following the
 * emergency outbox dispatcher. Safe to run in several API instances at once.
 */
@Injectable()
export class NotificationDispatcherService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private interval: ReturnType<typeof setInterval> | undefined;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue,
  ) {}

  onModuleInit(): void {
    if (process.env.NOTIFICATION_DISPATCHER_ENABLED === 'false') return;

    void this.dispatchPending();
    this.interval = setInterval(
      () => void this.dispatchPending(),
      POLL_INTERVAL_MS,
    );
  }

  onModuleDestroy(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
  }

  async dispatchPending(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await this.abandonStale();
      for (const { id, attempts } of await this.claim()) {
        await this.enqueue(id, attempts);
      }
    } catch (error) {
      this.logger.error(
        'Notification dispatch cycle failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }

  private async abandonStale(): Promise<void> {
    const now = Date.now();
    const { count } = await this.prisma.notification.updateMany({
      where: {
        createdAt: { lte: new Date(now - PUSH_WINDOW_MS) },
        OR: [
          { dispatchStatus: NotificationDispatchStatus.PENDING },
          {
            dispatchStatus: NotificationDispatchStatus.PROCESSING,
            lockedAt: { lte: new Date(now - LOCK_TIMEOUT_MS) },
          },
        ],
      },
      data: {
        dispatchStatus: NotificationDispatchStatus.FAILED,
        lockedAt: null,
      },
    });
    if (count) {
      this.logger.error(
        `Gave up pushing ${count} notifications; they remain in the inbox`,
      );
    }
  }

  /** Takes due rows, and rows whose job was lost or ran out of attempts. */
  private claim(): Promise<Array<{ id: string; attempts: number }>> {
    const now = new Date();
    const lockExpired = new Date(now.getTime() - LOCK_TIMEOUT_MS);
    // Columns hold UTC without a time zone; see reservation-conflict.ts.
    return this.prisma.$queryRaw(Prisma.sql`
      WITH picked AS (
        SELECT "id"
        FROM "Notification"
        WHERE (
          "dispatchStatus" = 'PENDING'
          AND "availableAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')
        ) OR (
          "dispatchStatus" = 'PROCESSING'
          AND "lockedAt" <= (${lockExpired}::timestamptz AT TIME ZONE 'UTC')
        )
        ORDER BY "createdAt" ASC
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "Notification" AS n
      SET
        "dispatchStatus" = 'PROCESSING',
        "lockedAt" = (${now}::timestamptz AT TIME ZONE 'UTC'),
        "attempts" = n."attempts" + 1
      FROM picked
      WHERE n."id" = picked."id"
      RETURNING n."id", n."attempts"
    `);
  }

  private async enqueue(id: string, attempts: number): Promise<void> {
    try {
      await this.queue.add(
        NOTIFICATION_DELIVERY_JOB,
        { notificationId: id },
        {
          // A new id per claim: BullMQ ignores an id that a failed job holds.
          jobId: `notification-${id}-${attempts}`,
          attempts: 4,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );
    } catch (error) {
      const delayMs = Math.min(60_000, 1000 * 2 ** Math.min(attempts - 1, 6));
      await this.prisma.notification.updateMany({
        where: {
          id,
          dispatchStatus: NotificationDispatchStatus.PROCESSING,
        },
        data: {
          dispatchStatus: NotificationDispatchStatus.PENDING,
          availableAt: new Date(Date.now() + delayMs),
          lockedAt: null,
          lastError: errorText(error),
        },
      });
      this.logger.warn(
        `Could not queue notification ${id}; retrying in ${delayMs}ms`,
      );
    }
  }
}
