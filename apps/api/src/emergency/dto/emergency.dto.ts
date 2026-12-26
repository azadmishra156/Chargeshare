import { Type } from 'class-transformer';
import {
  IsInt,
  IsLatitude,
  IsLongitude,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateEmergencyDto {
  @IsUUID()
  vehicleId!: string;

  @Type(() => Number)
  @IsLatitude()
  latitude!: number;

  @Type(() => Number)
  @IsLongitude()
  longitude!: number;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(100_000)
  radiusMeters = 10_000;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  candidateLimit = 5;

  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(240)
  requestedMinutes = 60;

  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;
}
