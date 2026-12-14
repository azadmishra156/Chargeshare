import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ConnectorType, ReservationStatus } from '@prisma/client';

import { PageQueryDto } from '../../common/pagination.js';

export const MIN_BOOKING_MINUTES = 15;
/** Hard ceiling; the configured maximum is enforced by BookingsService. */
export const MAX_BOOKING_MINUTES = 24 * 60;

/** Without an offset the instant would depend on the server's time zone. */
export const ISO_OFFSET_PATTERN = /T.*(Z|[+-]\d{2}:?\d{2})$/i;
export const ISO_OFFSET_MESSAGE =
  'startsAt must be an ISO 8601 date-time with a UTC offset';

export class AvailabilityQueryDto {
  @IsUUID()
  vehicleId!: string;

  @IsEnum(ConnectorType)
  connector!: ConnectorType;

  @IsDateString()
  @Matches(ISO_OFFSET_PATTERN, { message: ISO_OFFSET_MESSAGE })
  startsAt!: string;

  @Type(() => Number)
  @IsInt()
  @Min(MIN_BOOKING_MINUTES)
  @Max(MAX_BOOKING_MINUTES)
  durationMinutes!: number;
}

export class CreateScheduledBookingDto extends AvailabilityQueryDto {
  @IsUUID()
  chargerId!: string;
}

export enum BookingScope {
  UPCOMING = 'UPCOMING',
  HISTORY = 'HISTORY',
}

export class BookingListQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(ReservationStatus)
  status?: ReservationStatus;

  @IsOptional()
  @IsEnum(BookingScope)
  scope?: BookingScope;
}
