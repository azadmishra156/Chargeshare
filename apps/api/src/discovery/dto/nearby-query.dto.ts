import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, IsInt } from 'class-validator';
import { ChargerPowerType, ConnectorType } from '@prisma/client';
import { ISO_OFFSET_MESSAGE, ISO_OFFSET_PATTERN, MAX_BOOKING_MINUTES, MIN_BOOKING_MINUTES } from '../../bookings/dto/booking.dto.js';

export class NearbyQueryDto {
  @Type(() => Number) @IsLatitude() latitude!: number;
  @Type(() => Number) @IsLongitude() longitude!: number;
  @Type(() => Number) @Min(100) @Max(100_000) radiusMeters = 10_000;
  @IsOptional() @IsEnum(ChargerPowerType) powerType?: ChargerPowerType;
  @IsOptional() @IsEnum(ConnectorType) connectorType?: ConnectorType;
  @IsOptional() @IsUUID() vehicleId?: string;
  @IsOptional() @Type(() => Number) @Min(0.01) @Max(999.99) minPowerKw?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxPricePerKwhPaise?: number;
  @IsOptional() @IsString() @MaxLength(120) destination?: string;
  @IsOptional() @IsDateString() @Matches(ISO_OFFSET_PATTERN, { message: ISO_OFFSET_MESSAGE }) startsAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(MIN_BOOKING_MINUTES) @Max(MAX_BOOKING_MINUTES) durationMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize = 20;
}
