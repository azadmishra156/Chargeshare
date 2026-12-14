
import { UserRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Namespace, Socket } from 'socket.io';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { EmergencyGateway } from './emergency.gateway.js';

type AuthMiddleware = (
  socket: Socket,
  next: (error?: Error) => void,
) => void;

describe('EmergencyGateway', () => {
  const verifyAsync = vi.fn();
  const validate = vi.fn();

  const jwtService = {
    verifyAsync,
  } as unknown as JwtService;

  const jwtStrategy = {
    validate,
  } as unknown as JwtStrategy;

  const secret = 'gateway-test-secret-of-at-least-32-bytes';
  const config = new ConfigService({ JWT_ACCESS_SECRET: secret });

  let gateway: EmergencyGateway;

  beforeEach(() => {
    vi.clearAllMocks();
    gateway = new EmergencyGateway(jwtService, jwtStrategy, config);
  });

  function createSocket(token?: string): Socket {
    return {
      handshake: {
        auth: token ? { token } : {},
        headers: {},
      },
      data: {},
    } as unknown as Socket;
  }

  async function authenticateSocket(
    socket: Socket,
  ): Promise<Error | undefined> {
    let middleware!: AuthMiddleware;

    const namespace = {
      use: (callback: AuthMiddleware) => {
        middleware = callback;
      },
    } as unknown as Namespace;

    gateway.afterInit(namespace);

    return new Promise((resolve) => {
      middleware(socket, (error) => resolve(error));
    });
  }

  it('authenticates a DRIVER and joins only the driver room', async () => {
    const user: AuthenticatedUser = {
      id: 'driver-123',
      roles: [UserRole.DRIVER],
      sessionId: 'session-123',
    };

    verifyAsync.mockResolvedValue({
      sub: user.id,
      sid: user.sessionId,
    });
    validate.mockResolvedValue(user);

    const socket = createSocket('valid-driver-token');

    const error = await authenticateSocket(socket);

    expect(error).toBeUndefined();
    expect(socket.data.user).toEqual(user);

    const join = vi.fn().mockResolvedValue(undefined);
    socket.join = join;

    await gateway.handleConnection(socket);

    expect(join).toHaveBeenCalledWith(['driver:driver-123']);
  });

  it('authenticates a HOST and joins only the host room', async () => {
    const user: AuthenticatedUser = {
      id: 'host-123',
      roles: [UserRole.HOST],
      sessionId: 'session-456',
    };

    verifyAsync.mockResolvedValue({
      sub: user.id,
      sid: user.sessionId,
    });
    validate.mockResolvedValue(user);

    const socket = createSocket('valid-host-token');

    const error = await authenticateSocket(socket);

    expect(error).toBeUndefined();

    const join = vi.fn().mockResolvedValue(undefined);
    socket.join = join;

    await gateway.handleConnection(socket);

    expect(join).toHaveBeenCalledWith(['host:host-123']);
  });

  it('verifies real tokens with the API secret and accepts only HS256', async () => {
    // Configured like AuthModule, which registers JwtModule without a secret.
    const realJwt = new JwtService({});
    gateway = new EmergencyGateway(realJwt, jwtStrategy, config);
    const user: AuthenticatedUser = {
      id: 'driver-123',
      roles: [UserRole.DRIVER],
      sessionId: 'session-123',
    };
    validate.mockResolvedValue(user);

    const connect = async (options: {
      secret: string;
      algorithm?: 'HS256' | 'HS512';
    }) =>
      authenticateSocket(
        createSocket(
          await realJwt.signAsync({ sub: user.id, sid: user.sessionId }, options),
        ),
      );

    expect(await connect({ secret })).toBeUndefined();
    expect(await connect({ secret: `${secret}-other` })).toBeInstanceOf(Error);
    expect(await connect({ secret, algorithm: 'HS512' })).toBeInstanceOf(Error);
    expect(validate).toHaveBeenCalledTimes(1);
  });

  it('rejects a connection without an access token', async () => {
    const socket = createSocket();

    const error = await authenticateSocket(socket);

    expect(error).toBeInstanceOf(Error);
    expect(verifyAsync).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  it('rejects an invalid access token', async () => {
    verifyAsync.mockRejectedValue(new Error('Invalid token'));

    const socket = createSocket('invalid-token');

    const error = await authenticateSocket(socket);

    expect(error).toBeInstanceOf(Error);
    expect(validate).not.toHaveBeenCalled();
  });

  it('rejects a revoked or expired database session', async () => {
    verifyAsync.mockResolvedValue({
      sub: 'driver-123',
      sid: 'revoked-session',
    });

    validate.mockRejectedValue(
      new Error('Session is no longer active'),
    );

    const socket = createSocket('valid-jwt-but-revoked-session');

    const error = await authenticateSocket(socket);

    expect(error).toBeInstanceOf(Error);
    expect(socket.data.user).toBeUndefined();
  });

  it('does not allow the client to choose another user room', async () => {
    const user: AuthenticatedUser = {
      id: 'driver-123',
      roles: [UserRole.DRIVER],
      sessionId: 'session-123',
    };

    verifyAsync.mockResolvedValue({
      sub: user.id,
      sid: user.sessionId,
    });
    validate.mockResolvedValue(user);

    const socket = {
      handshake: {
        auth: {
          token: 'valid-token',
          userId: 'another-user',
          room: 'host:another-user',
        },
        headers: {},
      },
      data: {},
    } as unknown as Socket;

    const error = await authenticateSocket(socket);

    expect(error).toBeUndefined();

    const join = vi.fn().mockResolvedValue(undefined);
    socket.join = join;

    await gateway.handleConnection(socket);

    expect(join).toHaveBeenCalledWith(['driver:driver-123']);
    expect(join).not.toHaveBeenCalledWith([
      'host:another-user',
    ]);
  });

  it('disconnects a socket without an authenticated identity', async () => {
    const disconnect = vi.fn();

    const socket = {
      data: {},
      disconnect,
    } as unknown as Socket;

    await gateway.handleConnection(socket);

    expect(disconnect).toHaveBeenCalledWith(true);
  });
});
