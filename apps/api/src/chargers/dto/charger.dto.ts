import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsEnum, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Max, MaxLength, Min, Validate, ValidateNested } from 'class-validator';
import { ChargerAccess, ChargerPowerType, ChargerStatus, ConnectorType } from '@prisma/client';
import { PublicChargerTitleConstraint } from './charger-title.validator.js';

export class ConnectorDto {
  @IsEnum(ConnectorType) type!: ConnectorType;
  @Type(() => Number) @Min(0.01) @Max(999.99) maxPowerKw!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) quantity!: number;
}
export class CreateChargerDto {
  @IsOptional() @IsString() propertyId?: string;
  @IsString() @MaxLength(160) @Validate(PublicChargerTitleConstraint) title!: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsString() @MaxLength(200) addressLine1!: string;
  @IsOptional() @IsString() @MaxLength(200) addressLine2?: string;
  @IsString() @MaxLength(120) locality!: string;
  @IsString() @MaxLength(120) city!: string;
  @IsString() @MaxLength(120) state!: string;
  @IsString() @MaxLength(12) postalCode!: string;
  @IsOptional() @IsString() @MaxLength(2) countryCode?: string;
  @Type(() => Number) @IsLatitude() latitude!: number;
  @Type(() => Number) @IsLongitude() longitude!: number;
  @IsEnum(ChargerAccess) access!: ChargerAccess;
  @IsEnum(ChargerPowerType) powerType!: ChargerPowerType;
  @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) pricePerKwhPaise!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000) parkingFeePaise?: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(10_000) parkingCapacity!: number;
  @IsOptional() @IsString() @MaxLength(4000) vehicleAccessInfo?: string;
  @IsOptional() @IsBoolean() emergencyEnabled?: boolean;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ConnectorDto) connectors!: ConnectorDto[];
}
export class UpdateChargerDto {
  @IsOptional() @IsString() propertyId?: string;
  @IsOptional() @IsString() @MaxLength(160) @Validate(PublicChargerTitleConstraint) title?: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @IsString() @MaxLength(200) addressLine1?: string;
  @IsOptional() @IsString() @MaxLength(200) addressLine2?: string;
  @IsOptional() @IsString() @MaxLength(120) locality?: string;
  @IsOptional() @IsString() @MaxLength(120) city?: string;
  @IsOptional() @IsString() @MaxLength(120) state?: string;
  @IsOptional() @IsString() @MaxLength(12) postalCode?: string;
  @IsOptional() @Type(() => Number) @IsLatitude() latitude?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() longitude?: number;
  @IsOptional() @IsEnum(ChargerAccess) access?: ChargerAccess;
  @IsOptional() @IsEnum(ChargerPowerType) powerType?: ChargerPowerType;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) pricePerKwhPaise?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) parkingFeePaise?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) parkingCapacity?: number;
  @IsOptional() @IsString() @MaxLength(4000) vehicleAccessInfo?: string;
  @IsOptional() @IsBoolean() emergencyEnabled?: boolean;
  @IsOptional() @IsEnum(ChargerStatus) status?: ChargerStatus;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ConnectorDto) connectors?: ConnectorDto[];
}
