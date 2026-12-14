import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';

import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PageQueryDto } from '../common/pagination.js';
import { BookingsService } from './bookings.service.js';
import {
  AvailabilityQueryDto,
  BookingListQueryDto,
  CreateScheduledBookingDto,
} from './dto/booking.dto.js';

@Controller('bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @Roles(UserRole.DRIVER)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateScheduledBookingDto,
  ) {
    return this.bookings.create(user.id, dto);
  }

  @Get()
  @Roles(UserRole.DRIVER)
  listDriver(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BookingListQueryDto,
  ) {
    return this.bookings.listForDriver(user.id, query);
  }

  @Get('chargers/:chargerId/availability')
  @Roles(UserRole.DRIVER)
  availability(
    @CurrentUser() user: AuthenticatedUser,
    @Param('chargerId', new ParseUUIDPipe()) chargerId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.bookings.availability(user.id, chargerId, query);
  }

  @Get(':id')
  @Roles(UserRole.DRIVER)
  getDriver(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.getForDriver(user.id, id);
  }

  @Post(':id/cancel')
  @Roles(UserRole.DRIVER)
  cancelDriver(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.cancelByDriver(user.id, id);
  }

  @Get('host/requests')
  @Roles(UserRole.HOST)
  listHostRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PageQueryDto,
  ) {
    return this.bookings.listRequestsForHost(user.id, query);
  }

  @Get('host/reservations')
  @Roles(UserRole.HOST)
  listHostReservations(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BookingListQueryDto,
  ) {
    return this.bookings.listForHost(user.id, query);
  }

  @Get('host/reservations/:id')
  @Roles(UserRole.HOST)
  getHost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.getForHost(user.id, id);
  }

  @Post('host/reservations/:id/accept')
  @Roles(UserRole.HOST)
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.accept(user.id, id);
  }

  @Post('host/reservations/:id/reject')
  @Roles(UserRole.HOST)
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.reject(user.id, id);
  }

  @Post('host/reservations/:id/cancel')
  @Roles(UserRole.HOST)
  cancelHost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.bookings.cancelByHost(user.id, id);
  }
}
