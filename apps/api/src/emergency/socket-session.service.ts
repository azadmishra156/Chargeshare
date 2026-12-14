import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Socket } from 'socket.io';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmergencyGateway } from './emergency.gateway.js';

const CHECK_INTERVAL_MS = 30_000;

/**
 * Disconnects sockets whose login has ended. The token is only checked when a
 * socket connects, so without this a logged-out device would keep listening.
 *
 * Refreshing a token replaces the session within its family, so a socket stays
 * open while any session of that family is active. Each API instance looks
 * after its own sockets.
 */
@Injectable()
export class SocketSessionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SocketSessionService.name);
  private interval: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: EmergencyGateway,
  ) {}

  onModuleInit(): void {
    this.interval = setInterval(
      () => void this.disconnectEnded(),
      CHECK_INTERVAL_MS,
    );
  }

  onModuleDestroy(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
  }

  async disconnectEnded(): Promise<void> {
    const sockets = [...(this.gateway.server?.sockets?.values() ?? [])];
    if (!sockets.length) return;

    try {
      const sessions = await this.prisma.authSession.findMany({
        where: { id: { in: [...new Set(sockets.map(sessionId))] } },
        select: { id: true, familyId: true },
      });
      const active = await this.prisma.authSession.findMany({
        where: {
          familyId: { in: sessions.map(({ familyId }) => familyId) },
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { familyId: true },
      });
      const activeFamilies = new Set(active.map(({ familyId }) => familyId));
      const allowed = new Set(
        sessions
          .filter(({ familyId }) => activeFamilies.has(familyId))
          .map(({ id }) => id),
      );
      for (const socket of sockets) {
        if (!allowed.has(sessionId(socket))) socket.disconnect(true);
      }
    } catch (error) {
      // Keep emergency offers flowing through a database hiccup; the next
      // check decides again.
      this.logger.error(
        'Socket session check failed',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

function sessionId(socket: Socket): string {
  return (socket.data.user as AuthenticatedUser).sessionId;
}
