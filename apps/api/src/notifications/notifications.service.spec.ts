import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NotificationDispatcherService } from './notification-dispatcher.service.js';
import { NotificationProcessor } from './notification.processor.js';
import { NotificationsService } from './notifications.service.js';

const row = {
  id: 'notification-1',
  type: 'BOOKING_ACCEPTED',
  recipientRole: 'DRIVER',
  recipientId: 'driver-1',
  reservationId: 'booking-1',
  createdAt: new Date(),
  readAt: null,
};

describe('NotificationsService delivery', () => {
  const updateMany = vi.fn();
  const gateway = { emitDriverIfConnected: vi.fn(), emitHostIfConnected: vi.fn() };
  let service: NotificationsService;

  beforeEach(() => {
    vi.resetAllMocks();
    updateMany.mockResolvedValue({ count: 1 });
    gateway.emitDriverIfConnected.mockResolvedValue(true);
    service = new NotificationsService(
      {
        notification: {
          updateMany,
          findUnique: vi.fn().mockResolvedValue(row),
        },
      } as never,
      gateway as never,
    );
  });

  it('claims the notification before it pushes, without the recipient id', async () => {
    await service.deliver(row.id);
    expect(updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: row.id, dispatchStatus: 'PROCESSING' },
      data: { dispatchStatus: 'PROCESSED' },
    });
    const [recipient, event, payload] = gateway.emitDriverIfConnected.mock.calls[0]!;
    expect([recipient, event]).toEqual(['driver-1', 'notification.created']);
    expect(payload).not.toHaveProperty('recipientId');
    expect(gateway.emitHostIfConnected).not.toHaveBeenCalled();
  });

  it('does nothing for a notification another job has handled', async () => {
    updateMany.mockResolvedValueOnce({ count: 0 });
    await service.deliver(row.id);
    expect(gateway.emitDriverIfConnected).not.toHaveBeenCalled();
  });

  it('reopens the notification and fails the job when the push fails', async () => {
    gateway.emitDriverIfConnected.mockRejectedValueOnce(new Error('socket down'));
    await expect(service.deliver(row.id)).rejects.toThrow('socket down');
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dispatchStatus: 'PROCESSING',
          lastError: 'socket down',
        }),
      }),
    );
  });

  it('does not fail the job, and so push again, when only bookkeeping fails', async () => {
    updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error('database down'));
    vi.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
    await expect(service.deliver(row.id)).resolves.toBeUndefined();
    expect(gateway.emitDriverIfConnected).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationDispatcherService', () => {
  const updateMany = vi.fn();
  const queryRaw = vi.fn();
  const add = vi.fn();
  let dispatcher: NotificationDispatcherService;

  beforeEach(() => {
    vi.resetAllMocks();
    updateMany.mockResolvedValue({ count: 0 });
    queryRaw.mockResolvedValue([{ id: row.id, attempts: 3 }]);
    dispatcher = new NotificationDispatcherService(
      { notification: { updateMany }, $queryRaw: queryRaw } as never,
      { add } as never,
    );
  });

  it('queues claimed notifications with a retry policy', async () => {
    await dispatcher.dispatchPending();
    expect(add).toHaveBeenCalledWith(
      'deliver-notification',
      { notificationId: row.id },
      expect.objectContaining({ jobId: `notification-${row.id}-3`, attempts: 4 }),
    );
  });

  it('puts a notification back with a delay when Redis is unavailable', async () => {
    vi.spyOn(dispatcher['logger'], 'warn').mockImplementation(() => undefined);
    add.mockRejectedValueOnce(new Error('Redis unavailable'));
    const before = Date.now();
    await dispatcher.dispatchPending();
    const { data } = updateMany.mock.lastCall![0];
    expect(data).toMatchObject({ dispatchStatus: 'PENDING', lastError: 'Redis unavailable' });
    expect(data.availableAt.getTime()).toBeGreaterThanOrEqual(before + 4000);
  });

  it('survives a database outage', async () => {
    const logged = vi.spyOn(dispatcher['logger'], 'error').mockImplementation(() => undefined);
    queryRaw.mockRejectedValueOnce(new Error('database down'));
    await dispatcher.dispatchPending();
    expect(logged).toHaveBeenCalledTimes(1);
    await dispatcher.dispatchPending();
    expect(add).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationProcessor', () => {
  it('refuses jobs it does not know', async () => {
    const deliver = vi.fn();
    const processor = new NotificationProcessor({ deliver } as never);
    await expect(processor.process({ name: 'other' } as never)).rejects.toThrow('Unsupported');
    expect(deliver).not.toHaveBeenCalled();
  });
});
