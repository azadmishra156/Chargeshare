import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from './roles.guard.js';

describe('RolesGuard', () => {
  const context = (roles?: UserRole[]) => ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: roles ? { roles } : undefined }) }),
  });

  it('permits a required role', () => {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue([UserRole.HOST]) };
    expect(new RolesGuard(reflector as never).canActivate(context([UserRole.HOST]) as never)).toBe(true);
  });

  it('rejects a missing required role', () => {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue([UserRole.HOST]) };
    expect(() => new RolesGuard(reflector as never).canActivate(context([UserRole.DRIVER]) as never)).toThrow(ForbiddenException);
  });
});
