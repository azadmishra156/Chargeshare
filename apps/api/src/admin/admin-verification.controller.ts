import {
  Controller,
  Body,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { UserRole, VerificationStatus } from '@prisma/client';

import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { VerificationDecisionDto } from './dto/verification-decision.dto.js';
import { AdminVerificationService } from './admin-verification.service.js';

@Controller('admin/verifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminVerificationController {
  constructor(private readonly verification: AdminVerificationService) {}

  @Get('hosts')
  pendingHosts() {
    return this.verification.listPendingHosts();
  }

  @Get('hosts/:id')
  hostReview(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.verification.getHostReview(id);
  }

  @Get('chargers')
  pendingChargers() {
    return this.verification.listPendingChargers();
  }

  @Get('host-documents/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async hostDocument(@Param('id', new ParseUUIDPipe()) id: string) {
    const document = await this.verification.getHostDocument(id);
    return new StreamableFile(document.body, {
      type: document.contentType,
      disposition: 'attachment',
    });
  }

  @Patch('hosts/:id')
  decideHost(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VerificationDecisionDto,
  ) {
    return this.verification.decideHost(
      id,
      dto.decision as VerificationStatus,
    );
  }

  @Patch('chargers/:id')
  decideCharger(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VerificationDecisionDto,
  ) {
    return this.verification.decideCharger(
      id,
      dto.decision as VerificationStatus,
    );
  }
}
