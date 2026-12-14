import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  NotificationDispatchStatus,
  NotificationType,
  Prisma,
  UserRole,
} from '@prisma/client';

import { type PageQueryDto, pageWindow } from '../common/pagination.js';
import { EmergencyGateway } from '../emergency/emergency.gateway.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NOTIFICATION_EVENT } from './notification.constants.js';

type BookingEvent = {
  recipients: Array<typeof UserRole.DRIVER | typeof UserRole.HOST>;
  message: string;
};

/**
 * Who hears about each event. Messages name no person, contact detail or
 * address: recipients read the booking itself through its own access checks.
 */
const BOOKING_EVENTS: Record<NotificationType, BookingEvent> = {
  BOOKING_REQUESTED: {
    recipients: [UserRole.HOST],
    message: 'You have a new booking request.',
  },
  BOOKING_ACCEPTED: {
    recipients: [UserRole.DRIVER],
    message: 'Your booking was accepted.',
  },
  BOOKING_REJECTED: {
    recipients: [UserRole.DRIVER],
    message: 'Your booking request was declined.',
  },
  BOOKING_CANCELLED_BY_DRIVER: {
    recipients: [UserRole.HOST],
    message: 'The driver cancelled a booking.',
  },
  BOOKING_CANCELLED_BY_HOST: {
    recipients: [UserRole.DRIVER],
    message: 'The host cancelled your booking.',
  },
  BOOKING_EXPIRED: {
    recipients: [UserRole.DRIVER],
    message: 'Your booking request expired without an answer.',
  },
  BOOKING_COMPLETED: {
    recipients: [UserRole.DRIVER, UserRole.HOST],
    message: 'A booking has ended.',
  },
};

/** What `recordBookingEvent` needs to know about a booking. */
export const bookingPartiesSelect = {
  id: true,
  driverId: true,
  charger: { select: { hostId: true } },
} satisfies Prisma.ReservationSelect;

export type BookingParties = Prisma.ReservationGetPayload<{
  select: typeof bookingPartiesSelect;
}>;

const inboxSelect = {
  id: true,
  type: true,
  recipientRole: true,
  reservationId: true,
  createdAt: true,
  readAt: true,
} satisfies Prisma.NotificationSelect;

type InboxRow = Prisma.NotificationGetPayload<{ select: typeof inboxSelect }>;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: EmergencyGateway,
  ) {}

  /**
   * Must be called in the transaction that changes the bookings, so that a
   * change and its notifications are committed together or not at all.
   * Repeating an event for the same booking has no effect.
   */
  async recordBookingEvent(
    tx: Prisma.TransactionClient,
    type: NotificationType,
    bookings: BookingParties[],
  ): Promise<void> {
    if (!bookings.length) return;
    await tx.notification.createMany({
      data: bookings.flatMap((booking) =>
        BOOKING_EVENTS[type].recipients.map((recipientRole) => ({
          type,
          reservationId: booking.id,
          recipientRole,
          recipientId:
            recipientRole === UserRole.HOST
              ? booking.charger.hostId
              : booking.driverId,
        })),
      ),
      skipDuplicates: true,
    });
  }

  async list(recipientId: string, query: PageQueryDto = {}) {
    const { skip, take, toPage } = pageWindow(query);
    const where = { recipientId };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        select: inboxSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
    ]);
    return toPage(total, rows.map((row) => this.toResponse(row)));
  }

  /** Idempotent: the first read time is kept. */
  async markRead(recipientId: string, id: string) {
    await this.prisma.notification.updateMany({
      where: { id, recipientId, readAt: null },
      data: { readAt: new Date() },
    });
    const row = await this.prisma.notification.findFirst({
      where: { id, recipientId },
      select: inboxSelect,
    });
    if (!row) throw new NotFoundException('Notification not found');
    return this.toResponse(row);
  }

  /**
   * Pushes a notification to the recipient's connected devices, at most once.
   *
   * The row is marked as processed before the push, so a repeated job finds
   * nothing to do. A recipient who is offline reads it from the inbox.
   */
  async deliver(id: string): Promise<void> {
    const claimed = await this.prisma.notification.updateMany({
      where: { id, dispatchStatus: NotificationDispatchStatus.PROCESSING },
      data: {
        dispatchStatus: NotificationDispatchStatus.PROCESSED,
        processedAt: new Date(),
        lockedAt: null,
        lastError: null,
      },
    });
    if (claimed.count !== 1) return;

    let pushed: boolean;
    try {
      pushed = await this.push(id);
    } catch (error) {
      // Nothing was sent. Reopen the row for the job's next attempt, or for
      // the dispatcher if no attempt is left.
      await this.prisma.notification.updateMany({
        where: { id, dispatchStatus: NotificationDispatchStatus.PROCESSED },
        data: {
          dispatchStatus: NotificationDispatchStatus.PROCESSING,
          processedAt: null,
          lockedAt: new Date(),
          lastError: errorText(error),
        },
      });
      throw error;
    }
    if (!pushed) return;

    try {
      await this.prisma.notification.updateMany({
        where: { id },
        data: { pushedAt: new Date() },
      });
    } catch (error) {
      // Already sent: failing the job now would send it again.
      this.logger.warn(
        `Could not record the push of notification ${id}: ${errorText(error)}`,
      );
    }
  }

  private async push(id: string): Promise<boolean> {
    const row = await this.prisma.notification.findUnique({
      where: { id },
      select: { ...inboxSelect, recipientId: true },
    });
    if (!row) return false;

    const { recipientId, ...notification } = row;
    const payload = this.toResponse(notification);
    return row.recipientRole === UserRole.HOST
      ? this.gateway.emitHostIfConnected(recipientId, NOTIFICATION_EVENT, payload)
      : this.gateway.emitDriverIfConnected(recipientId, NOTIFICATION_EVENT, payload);
  }

  private toResponse(row: InboxRow) {
    return { ...row, message: BOOKING_EVENTS[row.type].message };
  }
}

export function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000);
}
