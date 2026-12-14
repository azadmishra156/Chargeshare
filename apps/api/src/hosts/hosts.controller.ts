
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { UserRole } from '@prisma/client';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';

import { HostsService } from './hosts.service.js';

import {
  CreatePropertyDto,
  UpdatePropertyDto,
  UpsertHostProfileDto,
} from './dto/host.dto.js';

@Controller('host')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.HOST)
export class HostsController {
  constructor(private readonly hosts: HostsService) {}

  @Post('profile')
  upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertHostProfileDto,
  ) {
    return this.hosts.upsertProfile(user.id, dto);
  }

  @Get('profile')
  profile(@CurrentUser() user: AuthenticatedUser) {
    return this.hosts.getProfile(user.id);
  }

  @Post('verification-documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 25_000_000,
        files: 1,
        fields: 0,
        parts: 1,
      },
    }),
  )
  document(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.hosts.addDocument(user.id, file);
  }

  @Post('properties')
  property(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePropertyDto,
  ) {
    return this.hosts.createProperty(user.id, dto);
  }

  @Get('properties')
  properties(@CurrentUser() user: AuthenticatedUser) {
    return this.hosts.listProperties(user.id);
  }

  @Patch('properties/:id')
  updateProperty(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePropertyDto,
  ) {
    return this.hosts.updateProperty(user.id, id, dto);
  }
}
