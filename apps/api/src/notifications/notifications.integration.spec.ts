import { getQueueToken } from '@nestjs/bullmq';
import type { NotificationType } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BookingsService } from '../bookings/bookings.service.js';
import {
  BookingFixture,
  HOUR_MS,
  type TestDriver,
  type TestHost,
} from '../test/booking-fixture.js';
import { SocketSessionService } from '../emergency/socket-session.service.js';
import { PollingSocket } from '../test/polling-socket.js';
import { NotificationDispatcherService } from './notification-dispatcher.service.js';
import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_QUEUE,
} from './notification.constants.js';

describe('Booking notifications', () => {
  let fixture: BookingFixture;
  let bookings: BookingsService;
  let dispatcher: NotificationDispatcherService;
  let driver: TestDriver;
  let host: TestHost;
  let chargerId: string;
  let slot: Date;

  beforeAll(async () => {
    fixture = await BookingFixture.start();
    bookings = fixture.app.get(BookingsService);
    dispatcher = fixture.app.get(NotificationDispatcherService);
    await fixture.app.listen(0, '127.0.0.1');
  });

  beforeEach(async () => {
    [driver, host] = await Promise.all([fixture.driver(), fixture.host()]);
    chargerId = await fixture.charger(host.id);
    slot = new Date(Date.now() + 5 * HOUR_MS);
  });

  afterAll(() => fixture?.stop());

  const inbox = async (user: { token: string }) =>
    (await fixture.as(user).get('notifications').expect(200)).body;
  const types = async (user: { token: string }): Promise<NotificationType[]> =>
    (await inbox(user)).results.map((row: { type: NotificationType }) => row.type);
  const book = () => fixture.pendingBooking(driver, chargerId, slot);
  const overdue = (id: string) =>
    fixture.prisma.reservation.update({
      where: { id }, data: { requestExpiresAt: new Date(Date.now() - 1000) },
    });
  const rows = (reservationId: string) =>
    fixture.prisma.notification.findMany({ where: { reservationId }, orderBy: { createdAt: 'asc' } });

  it('tells the host about a request and the driver about its acceptance', async () => {
    const id = await book();
    expect(await types(host)).toEqual(['BOOKING_REQUESTED']);
    expect(await types(driver)).toEqual([]);

    await fixture.accept(host, id).expect(201);
    expect(await types(driver)).toEqual(['BOOKING_ACCEPTED']);
    expect(await types(host)).toEqual(['BOOKING_REQUESTED']);
  });

  it('tells the driver about a rejection', async () => {
    const id = await book();
    await fixture.as(host).post(`bookings/host/reservations/${id}/reject`).expect(201);
    await fixture.as(host).post(`bookings/host/reservations/${id}/reject`).expect(409);
    expect(await types(driver)).toEqual(['BOOKING_REJECTED']);
  });

  it('tells the other side about a cancellation', async () => {
    const byDriver = await book();
    await fixture.as(driver).post(`bookings/${byDriver}/cancel`).expect(201);
    expect(await types(host)).toEqual(['BOOKING_CANCELLED_BY_DRIVER', 'BOOKING_REQUESTED']);
    expect(await types(driver)).toEqual([]);

    const byHost = await book();
    await fixture.as(host).post(`bookings/host/reservations/${byHost}/cancel`).expect(201);
    expect(await types(driver)).toEqual(['BOOKING_CANCELLED_BY_HOST']);
  });

  it('announces an expiry once, however many workers notice it', async () => {
    const id = await book();
    await overdue(id);
    await Promise.all([
      bookings.expirePending(id), bookings.settleDueBookings(), bookings.settleDueBookings(id),
    ]);
    await bookings.expirePending(id);
    expect(await types(driver)).toEqual(['BOOKING_EXPIRED']);
  });

  it('tells both sides once when a booking ends', async () => {
    const { id } = await fixture.insertReservation(
      driver, chargerId, new Date(Date.now() - 2 * HOUR_MS),
    );
    await Promise.all([bookings.settleDueBookings(), bookings.settleDueBookings(id)]);
    expect(await types(driver)).toEqual(['BOOKING_COMPLETED']);
    expect(await types(host)).toEqual(['BOOKING_COMPLETED']);
  });

  it('records nothing when the booking change itself is refused', async () => {
    const first = await book();
    const second = await book();
    await fixture.accept(host, first).expect(201);
    await fixture.accept(host, second).expect(409);
    expect((await rows(second)).map(({ type }) => type)).toEqual(['BOOKING_REQUESTED']);

    // Repeated and racing requests produce a single notification.
    await Promise.all(Array.from({ length: 4 }, () =>
      fixture.as(driver).post(`bookings/${first}/cancel`)));
    expect((await rows(first)).map(({ type }) => type))
      .toEqual(['BOOKING_REQUESTED', 'BOOKING_ACCEPTED', 'BOOKING_CANCELLED_BY_DRIVER']);
  });

  it('keeps inboxes private, free of personal data, paginated and markable as read', async () => {
    const id = await book();
    const other = await fixture.host();
    const page = await inbox(host);
    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    const [item] = page.results;
    expect(Object.keys(item).sort()).toEqual([
      'createdAt', 'id', 'message', 'readAt', 'recipientRole', 'reservationId', 'type',
    ]);
    expect(item).toMatchObject({ reservationId: id, recipientRole: 'HOST', readAt: null });

    expect((await inbox(other)).results).toEqual([]);
    await fixture.as(other).post(`notifications/${item.id}/read`).expect(404);
    const read = await fixture.as(host).post(`notifications/${item.id}/read`).expect(200);
    expect(read.body.readAt).toBeTruthy();
    const again = await fixture.as(host).post(`notifications/${item.id}/read`).expect(200);
    expect(again.body.readAt).toBe(read.body.readAt);

    await fixture.as(host).get('notifications').query({ pageSize: 51 }).expect(400);
    await fixture.as({ token: 'invalid' }).get('notifications').expect(401);
  });

  describe('live delivery through the real queue and socket', () => {
    const baseUrl = () =>
      `http://127.0.0.1:${(fixture.app.getHttpServer().address() as AddressInfo).port}`;
    const connect = (user: { token: string }) =>
      PollingSocket.connect(baseUrl(), '/emergency', user.token);
    // Dispatches repeatedly, as in production: one batch may be filled by older
    // notifications that an interrupted test run left behind.
    const settled = (reservationId: string) =>
      expect.poll(
        async () => {
          await dispatcher.dispatchPending();
          return (await rows(reservationId)).every((row) => row.dispatchStatus === 'PROCESSED');
        },
        { timeout: 10_000 },
      ).toBe(true);

    it('refuses a socket without a valid access token', async () => {
      await expect(connect({ token: 'invalid' })).rejects.toThrow('Unauthorized');
    });

    it('closes a socket after logout, but not after a token refresh', async () => {
      const sessions = fixture.app.get(SocketSessionService);
      const socket = await connect(driver);
      const { id: sessionId, familyId, userId } = await fixture.prisma.authSession
        .findFirstOrThrow({ where: { userId: driver.id } });
      try {
        // What a refresh does: revoke the session, continue in the same family.
        await fixture.prisma.authSession.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
        const next = await fixture.prisma.authSession.create({
          data: { userId, familyId, refreshTokenHash: 'x', expiresAt: new Date(Date.now() + HOUR_MS) },
        });
        await sessions.disconnectEnded();
        expect(socket.isClosed).toBe(false);

        await fixture.prisma.authSession.update({ where: { id: next.id }, data: { revokedAt: new Date() } });
        await sessions.disconnectEnded();
        await expect.poll(() => socket.isClosed, { timeout: 5000 }).toBe(true);
      } finally {
        await socket.close();
      }
    });

    it('pushes once, to the recipient only, even if the job is repeated', async () => {
      const bystander = await fixture.host();
      const sockets = await Promise.all([connect(host), connect(driver), connect(bystander)]);
      const [hostSocket, driverSocket, bystanderSocket] = sockets;
      try {
        const id = await book();
        await Promise.all([dispatcher.dispatchPending(), dispatcher.dispatchPending()]);
        await settled(id);

        const [row] = await rows(id);
        const queue = fixture.app.get<Queue>(getQueueToken(NOTIFICATION_QUEUE));
        const repeated = await queue.add(
          NOTIFICATION_DELIVERY_JOB, { notificationId: row!.id }, { removeOnComplete: true },
        );
        await dispatcher.dispatchPending();
        await expect.poll(() => queue.getJob(repeated.id!), { timeout: 10_000 }).toBeUndefined();

        await expect.poll(() => hostSocket!.events.length, { timeout: 5000 }).toBe(1);
        expect(hostSocket!.events[0]).toEqual([
          'notification.created',
          expect.objectContaining({ id: row!.id, type: 'BOOKING_REQUESTED', reservationId: id }),
        ]);
        expect(JSON.stringify(hostSocket!.events)).not.toContain(driver.id);

        // Emitted after the repeated job, so nothing else can still arrive.
        await fixture.accept(host, id).expect(201);
        await settled(id);
        await expect.poll(() => driverSocket!.events.length, { timeout: 5000 }).toBe(1);
        expect(driverSocket!.events[0]![1]).toMatchObject({ type: 'BOOKING_ACCEPTED' });
        expect(hostSocket!.events).toHaveLength(1);
        expect(bystanderSocket!.events).toEqual([]);
        await expect.poll(
          async () => (await rows(id)).every((item) => item.pushedAt !== null),
        ).toBe(true);
      } finally {
        await Promise.all(sockets.map((socket) => socket.close()));
      }
    });

    it('leaves the notification in the inbox when the recipient is offline', async () => {
      const id = await book();
      await dispatcher.dispatchPending();
      await settled(id);
      expect((await rows(id))[0]!.pushedAt).toBeNull();
      expect(await types(host)).toEqual(['BOOKING_REQUESTED']);
    });

    it('recovers a notification whose job was lost, but not one still in progress', async () => {
      const id = await book();
      const lockedFor = (ms: number) => fixture.prisma.notification.updateMany({
        where: { reservationId: id },
        data: { dispatchStatus: 'PROCESSING', lockedAt: new Date(Date.now() - ms), attempts: 1 },
      });
      await lockedFor(30_000);
      await dispatcher.dispatchPending();
      expect((await rows(id))[0]).toMatchObject({ dispatchStatus: 'PROCESSING', attempts: 1 });

      await lockedFor(61_000);
      await dispatcher.dispatchPending();
      await settled(id);
      expect((await rows(id))[0]!.attempts).toBe(2);
    });

    it('stops trying to push old notifications', async () => {
      const id = await book();
      await fixture.prisma.notification.updateMany({
        where: { reservationId: id }, data: { createdAt: new Date(Date.now() - 61 * 60_000) },
      });
      await dispatcher.dispatchPending();
      expect((await rows(id))[0]!.dispatchStatus).toBe('FAILED');
      expect(await types(host)).toEqual(['BOOKING_REQUESTED']);
    });
  });
});
