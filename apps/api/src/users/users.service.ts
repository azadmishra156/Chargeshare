import { ConflictException, Injectable } from '@nestjs/common';

import type { PublicUser } from '../auth/auth.types.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(id: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id } });
    return this.toPublicUser(user);
  }

  async updateProfile(id: string, dto: UpdateProfileDto): Promise<PublicUser> {
    try {
      const user = await this.prisma.user.update({
        where: { id },
        data: {
          email: dto.email?.trim().toLowerCase(),
          displayName: dto.displayName?.trim(),
        },
      });
      return this.toPublicUser(user);
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw new ConflictException('An account with that email already exists');
      }
      throw error;
    }
  }

  private toPublicUser(user: { id: string; phone: string; email: string | null; displayName: string | null; roles: PublicUser['roles']; verificationStatus: string; createdAt: Date; updatedAt: Date }): PublicUser {
    const { id, phone, email, displayName, roles, verificationStatus, createdAt, updatedAt } = user;
    return { id, phone, email, displayName, roles, verificationStatus, createdAt, updatedAt };
  }
}
