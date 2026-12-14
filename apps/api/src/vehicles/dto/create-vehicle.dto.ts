import { Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ConnectorType } from '@prisma/client';

export class CreateVehicleDto {
  @IsString()
  @MaxLength(80)
  brand!: string;

  @IsString()
  @MaxLength(80)
  model!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  variant?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  manufacturingYear!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999.99)
  batteryCapacityKwh!: number;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsEnum(ConnectorType, { each: true })
  connectorTypes!: ConnectorType[];

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999.99)
  acChargingLimitKw!: number;

  @IsBoolean()
  dcChargingSupported!: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999.99)
  dcChargingLimitKw?: number;
}
