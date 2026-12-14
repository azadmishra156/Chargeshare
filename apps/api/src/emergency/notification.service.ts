
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmergencyGateway } from './emergency.gateway.js';

@Injectable()
export class EmergencyNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: EmergencyGateway,
  ) {}

  async notifyHost(
    candidateId: string,
    hostId: string,
    requestId: string,
  ): Promise<boolean> {
    const delivery = await this.prisma.notificationDelivery.upsert({
      where: {
        candidateId_channel: {
          candidateId,
          channel: 'socket',
        },
      },
      create: {
        candidateId,
        channel: 'socket',
      },
      update: {},
    });

    if (
      delivery.status === 'ATTEMPTED' ||
      delivery.status === 'DELIVERED'
    ) {
      return true;
    }

    const claimed = await this.prisma.notificationDelivery.updateMany({
      where: {
        id: delivery.id,
        status: {
          in: ['PENDING', 'FAILED'],
        },
      },
      data: {
        status: 'ATTEMPTED',
        failureReason: null,
      },
    });

    if (claimed.count !== 1) {
      return false;
    }

    try {
      const emitted = await this.gateway.emitHostIfConnected(
        hostId,
        'emergency.candidate',
        {
          requestId,
          candidateId,
        },
      );

      if (!emitted) {
        await this.prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'FAILED',
            failureReason: 'host_not_connected',
          },
        });

        return false;
      }

      return true;
    } catch {
      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'FAILED',
          failureReason: 'socket_emit_failed',
        },
      });

      return false;
    }
  }
}
