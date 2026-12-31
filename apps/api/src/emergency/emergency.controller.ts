import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CreateEmergencyDto } from './dto/emergency.dto.js';
import { EmergencyService } from './emergency.service.js';

@Controller('emergency')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EmergencyController {
  constructor(private readonly emergency: EmergencyService) {}

  @Post('requests')
  @Roles(UserRole.DRIVER)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmergencyDto,
  ) {
    return this.emergency.create(user.id, dto);
  }

  @Get('requests/current')
  @Roles(UserRole.DRIVER)
  async current(@CurrentUser() user: AuthenticatedUser) {
    return { request: await this.emergency.getCurrentForDriver(user.id) };
  }

  @Get('requests/:id')
  @Roles(UserRole.DRIVER)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.getForDriver(user.id, id);
  }

  @Post('requests/:id/cancel')
  @Roles(UserRole.DRIVER)
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.cancel(user.id, id);
  }

  @Post('requests/:id/end')
  @Roles(UserRole.DRIVER)
  end(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.endByDriver(user.id, id);
  }

  @Get('host/candidates')
  @Roles(UserRole.HOST)
  candidates(@CurrentUser() user: AuthenticatedUser) {
    return this.emergency.listForHost(user.id);
  }

  @Post('host/candidates/:id/accept')
  @Roles(UserRole.HOST)
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.accept(user.id, id);
  }

  @Post('host/candidates/:id/end')
  @Roles(UserRole.HOST)
  endByHost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.endByHost(user.id, id);
  }

  @Post('host/candidates/:id/reject')
  @Roles(UserRole.HOST)
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.emergency.reject(user.id, id);
  }
}
