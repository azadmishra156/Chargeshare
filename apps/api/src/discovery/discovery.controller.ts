import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types.js'; import { CurrentUser } from '../auth/decorators/current-user.decorator.js'; import { Roles } from '../auth/decorators/roles.decorator.js'; import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js'; import { RolesGuard } from '../auth/guards/roles.guard.js';
import { DiscoveryService } from './discovery.service.js'; import { NearbyQueryDto } from './dto/nearby-query.dto.js';
@Controller('discovery/chargers') @UseGuards(JwtAuthGuard, RolesGuard) @Roles(UserRole.DRIVER)
export class DiscoveryController { constructor(private readonly discovery: DiscoveryService) {} @Get('nearby') nearby(@CurrentUser() user: AuthenticatedUser, @Query() query: NearbyQueryDto) { return this.discovery.nearby(user.id, query); } }
