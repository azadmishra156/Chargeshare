import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthClientType, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes, randomUUID } from 'node:crypto';

import type { AccessTokenPayload, IssuedTokens, PublicUser } from './auth.types.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';

const argonOptions = {
  type: argon2.argon2id as 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

type UserWithPassword = {
  id: string; phone: string; email: string | null; displayName: string | null; roles: UserRole[];
  verificationStatus: string; createdAt: Date; updatedAt: Date; passwordHash: string;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(
    dto: RegisterDto,
    clientType: AuthClientType,
  ): Promise<{ user: PublicUser } & IssuedTokens> {
    if (dto.role === UserRole.ADMIN) throw new UnauthorizedException('Admin registration is not available');
    const passwordHash = await argon2.hash(dto.password, argonOptions);
    try {
      const user = await this.prisma.user.create({
        data: {
          phone: dto.phone,
          passwordHash,
          email: dto.email?.trim().toLowerCase(),
          displayName: dto.displayName?.trim(),
          roles: [dto.role === UserRole.HOST ? UserRole.HOST : UserRole.DRIVER],
        },
      });
      const tokens = await this.createSessionAndTokens(user, clientType);
      return { user: this.toPublicUser(user), ...tokens };
    } catch (error: unknown) {
      if (this.isUniqueConstraint(error)) throw new ConflictException('An account with those details already exists');
      throw error;
    }
  }

  async login(dto: LoginDto, clientType: AuthClientType): Promise<{ user: PublicUser } & IssuedTokens> {
    const user = await this.prisma.user.findUnique({ where: { phone: dto.phone } }) as UserWithPassword | null;
    if (!user || !(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Invalid phone number or password');
    }
    const tokens = await this.createSessionAndTokens(user, clientType);
    return { user: this.toPublicUser(user), ...tokens };
  }

  /**
   * Rotates a refresh token. A token of the other client type is rejected
   * without touching its family, so the web and native flows stay apart.
   * Presenting a token that was already rotated or revoked ends its family.
   */
  async refresh(rawToken: string, clientType: AuthClientType): Promise<IssuedTokens> {
    const session = await this.findSessionByToken(rawToken, clientType);
    if (session.revokedAt || session.expiresAt <= new Date()) {
      await this.revokeFamily(session.familyId);
      throw new UnauthorizedException('Refresh token is no longer active');
    }
    const rotated = await this.createRefreshSession(session.userId, session.familyId, clientType);
    const revoked = await this.prisma.authSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedBySessionId: rotated.id, lastUsedAt: new Date() },
    });
    if (revoked.count !== 1) {
      await this.revokeFamily(session.familyId);
      throw new UnauthorizedException('Refresh token has already been used');
    }
    return {
      refreshToken: rotated.rawToken,
      accessToken: await this.signAccessToken(session.user, rotated.id),
    };
  }

  /** Ends the whole family of the session behind an access token. */
  async logout(sessionId: string): Promise<void> {
    const session = await this.prisma.authSession.findUnique({ where: { id: sessionId }, select: { familyId: true } });
    if (session) await this.revokeFamily(session.familyId);
  }

  /** Native logout proves possession of a refresh token of the family, even a rotated one. */
  async logoutWithRefreshToken(rawToken: string, clientType: AuthClientType): Promise<void> {
    const session = await this.findSessionByToken(rawToken, clientType);
    await this.revokeFamily(session.familyId);
  }

  /** A session whose hash matches the token. Its state is left to the caller. */
  private async findSessionByToken(rawToken: string, clientType: AuthClientType) {
    const { id, secret } = this.parseRefreshToken(rawToken);
    const session = await this.prisma.authSession.findUnique({
      where: { id },
      include: { user: true },
    });
    if (!session || session.clientType !== clientType || !(await argon2.verify(session.refreshTokenHash, secret))) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return session;
  }

  private async createSessionAndTokens(
    user: Omit<UserWithPassword, 'passwordHash'>,
    clientType: AuthClientType,
  ): Promise<IssuedTokens> {
    const session = await this.createRefreshSession(user.id, randomUUID(), clientType);
    return { refreshToken: session.rawToken, accessToken: await this.signAccessToken(user, session.id) };
  }

  private async createRefreshSession(
    userId: string,
    familyId: string,
    clientType: AuthClientType,
  ): Promise<{ id: string; rawToken: string }> {
    const id = randomUUID();
    const secret = randomBytes(48).toString('base64url');
    await this.prisma.authSession.create({
      data: { id, userId, familyId, clientType, refreshTokenHash: await argon2.hash(secret, argonOptions), expiresAt: this.refreshExpiry() },
    });
    return { id, rawToken: `${id}.${secret}` };
  }

  private async signAccessToken(user: { id: string; roles: UserRole[] }, sessionId: string): Promise<string> {
    const payload: AccessTokenPayload = { sub: user.id, roles: user.roles, sid: sessionId };
    return this.jwtService.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.positiveIntegerConfig('JWT_ACCESS_TTL_SECONDS', 900),
    });
  }

  private refreshExpiry(): Date {
    const days = this.positiveIntegerConfig('REFRESH_TOKEN_TTL_DAYS', 30);
    return new Date(Date.now() + days * 86_400_000);
  }

  private positiveIntegerConfig(name: string, fallback: number): number {
    const value = Number(this.config.get<string>(name, String(fallback)));
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`);
    return value;
  }

  private parseRefreshToken(token: string): { id: string; secret: string } {
    const [id, secret, extra] = token.split('.');
    if (!id || !secret || extra || !/^[0-9a-f-]{36}$/i.test(id)) throw new UnauthorizedException('Malformed refresh token');
    return { id, secret };
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.authSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private toPublicUser(user: Omit<UserWithPassword, 'passwordHash'>): PublicUser {
    const { id, phone, email, displayName, roles, verificationStatus, createdAt, updatedAt } = user;
    return { id, phone, email, displayName, roles, verificationStatus, createdAt, updatedAt };
  }

  private isUniqueConstraint(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
