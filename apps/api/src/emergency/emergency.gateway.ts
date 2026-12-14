
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';

import type {
  AccessTokenPayload,
  AuthenticatedUser,
} from '../auth/auth.types.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';

@WebSocketGateway({
  namespace: '/emergency',
  cors: { origin: false },
})
@Injectable()
export class EmergencyGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Namespace;

  constructor(
    private readonly jwtService: JwtService,
    private readonly jwtStrategy: JwtStrategy,
    private readonly config: ConfigService,
  ) {}

  afterInit(server: Namespace): void {
    server.use((socket, next) => {
      void this.authenticate(socket)
        .then(() => next())
        .catch(() => next(new Error('Unauthorized')));
    });
  }

  private async authenticate(socket: Socket): Promise<void> {
    const authToken = socket.handshake.auth?.token;
    const authorization = socket.handshake.headers.authorization;

    let token: string | undefined;

    if (typeof authToken === 'string' && authToken.trim().length > 0) {
      token = authToken.trim();
    } else if (
      typeof authorization === 'string' &&
      authorization.startsWith('Bearer ')
    ) {
      token = authorization.slice(7).trim();
    }

    if (!token) {
      throw new UnauthorizedException('Missing access token');
    }

    const payload =
      await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });

    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string'
    ) {
      throw new UnauthorizedException('Invalid access token');
    }

    // Reuse the existing database-backed session validation.
    const user: AuthenticatedUser =
      await this.jwtStrategy.validate(payload);

    const hasAllowedRole =
      user.roles.includes(UserRole.DRIVER) ||
      user.roles.includes(UserRole.HOST);

    if (!hasAllowedRole) {
      throw new UnauthorizedException('Role not permitted');
    }

    // Store the authenticated identity on the socket.
    socket.data.user = user;
  }

  async handleConnection(client: Socket): Promise<void> {
    const user = client.data.user as AuthenticatedUser | undefined;

    if (!user) {
      client.disconnect(true);
      return;
    }

    const rooms: string[] = [];

    if (user.roles.includes(UserRole.DRIVER)) {
      rooms.push(`driver:${user.id}`);
    }

    if (user.roles.includes(UserRole.HOST)) {
      rooms.push(`host:${user.id}`);
    }

    if (rooms.length === 0) {
      client.disconnect(true);
      return;
    }

    await client.join(rooms);
  }

  handleDisconnect(_client: Socket): void {
    // Socket.IO automatically removes disconnected sockets from rooms.
  }

  emitDriver(
    driverId: string,
    event: string,
    payload: unknown,
  ): void {
    this.server?.to(`driver:${driverId}`).emit(event, payload);
  }

  emitHost(
    hostId: string,
    event: string,
    payload: unknown,
  ): void {
    this.server?.to(`host:${hostId}`).emit(event, payload);
  }

  emitHostIfConnected(
    hostId: string,
    event: string,
    payload: unknown,
  ): Promise<boolean> {
    return this.emitIfConnected(`host:${hostId}`, event, payload);
  }

  emitDriverIfConnected(
    driverId: string,
    event: string,
    payload: unknown,
  ): Promise<boolean> {
    return this.emitIfConnected(`driver:${driverId}`, event, payload);
  }

  private async emitIfConnected(
    room: string,
    event: string,
    payload: unknown,
  ): Promise<boolean> {
    const connectedSockets = await this.server.in(room).fetchSockets();

    if (connectedSockets.length === 0) {
      return false;
    }

    this.server.to(room).emit(event, payload);

    return true;
  }
}
