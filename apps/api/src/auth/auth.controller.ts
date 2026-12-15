import { Body, Controller, Header, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { AuthClientType } from '@prisma/client';
import type { Request, Response } from 'express';

import { AuthService } from './auth.service.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { LoginDto } from './dto/login.dto.js';
import { NativeRefreshDto } from './dto/native-refresh.dto.js';
import { RefreshDto } from './dto/refresh.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from './auth.types.js';

const refreshCookieName = 'chargeshare_refresh';

/** Browser flow: the refresh token lives only in an httpOnly cookie. */
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.authService.register(dto, AuthClientType.WEB);
    this.setRefreshCookie(response, result.refreshToken);
    return { user: result.user, accessToken: result.accessToken };
  }

  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.authService.login(dto, AuthClientType.WEB);
    this.setRefreshCookie(response, result.refreshToken);
    return { user: result.user, accessToken: result.accessToken };
  }

  @HttpCode(200)
  @Post('refresh')
  async refresh(@Body() dto: RefreshDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = dto.refreshToken ?? request.cookies?.[refreshCookieName];
    if (!token) throw new UnauthorizedException('Refresh token is required');
    const result = await this.authService.refresh(token, AuthClientType.WEB);
    this.setRefreshCookie(response, result.refreshToken);
    return { accessToken: result.accessToken };
  }

  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.authService.logout(user.sessionId);
    response.clearCookie(refreshCookieName, { path: '/v1/auth' });
  }

  private setRefreshCookie(response: Response, token: string): void {
    response.cookie(refreshCookieName, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/v1/auth',
      maxAge: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30) * 86_400_000,
    });
  }
}

/**
 * Native app flow: the refresh token travels in the body and the app keeps it
 * in secure storage. These routes never read or set cookies, and they only
 * accept tokens of native sessions. Responses that carry tokens are never cached.
 */
@Controller('auth/native')
export class NativeAuthController {
  constructor(private readonly authService: AuthService) {}

  @Header('Cache-Control', 'no-store')
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto, AuthClientType.NATIVE);
  }

  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto, AuthClientType.NATIVE);
  }

  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('refresh')
  refresh(@Body() dto: NativeRefreshDto) {
    return this.authService.refresh(dto.refreshToken, AuthClientType.NATIVE);
  }

  /** Works with an expired access token, so the app can always sign out. */
  @HttpCode(204)
  @Post('logout')
  async logout(@Body() dto: NativeRefreshDto): Promise<void> {
    await this.authService.logoutWithRefreshToken(dto.refreshToken, AuthClientType.NATIVE);
  }
}
