
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import type { AccessTokenPayload } from '../auth.types.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JwtStrategy } from './jwt.strategy.js';

describe('JwtStrategy', () => {
  const validUserId = '550e8400-e29b-41d4-a716-446655440000';
  const validSessionId = '650e8400-e29b-41d4-a716-446655440000';

  const createStrategy = () => {
    const prisma = {
      authSession: {
        findFirst: vi.fn(),
      },
    };

    const config = {
      getOrThrow: vi.fn().mockReturnValue('test-secret'),
    };

    const strategy = new JwtStrategy(
      config as unknown as ConfigService,
      prisma as unknown as PrismaService,
    );

    return { strategy, prisma };
  };

  it.each([
    {
      description: 'invalid user ID',
      payload: { sub: 'not-a-uuid', sid: validSessionId },
    },
    {
      description: 'invalid session ID',
      payload: { sub: validUserId, sid: 'not-a-uuid' },
    },
    {
      description: 'missing user ID',
      payload: { sid: validSessionId },
    },
    {
      description: 'missing session ID',
      payload: { sub: validUserId },
    },
  ])('rejects a payload with $description', async ({ payload }) => {
    const { strategy, prisma } = createStrategy();

    await expect(
      strategy.validate(payload as AccessTokenPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.authSession.findFirst).not.toHaveBeenCalled();
  });

  it('loads the active session and returns database roles for a valid payload', async () => {
    const { strategy, prisma } = createStrategy();

    prisma.authSession.findFirst.mockResolvedValue({
      id: validSessionId,
      user: {
        id: validUserId,
        roles: [UserRole.DRIVER],
      },
    });

    const result = await strategy.validate({
      sub: validUserId,
      sid: validSessionId,
      roles: [UserRole.HOST],
    });

    expect(prisma.authSession.findFirst).toHaveBeenCalledWith({
      where: {
        id: validSessionId,
        userId: validUserId,
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      select: {
        id: true,
        user: {
          select: {
            id: true,
            roles: true,
          },
        },
      },
    });

    expect(result).toEqual({
      id: validUserId,
      roles: [UserRole.DRIVER],
      sessionId: validSessionId,
    });
  });
});
