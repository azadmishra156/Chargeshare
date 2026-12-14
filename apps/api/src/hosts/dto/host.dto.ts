
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const NON_WHITESPACE_IF_PROVIDED = /^(?:$|[\s\S]*\S[\s\S]*)$/;

export class UpsertHostProfileDto {
  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(160)
  displayName?: string;

  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(4000)
  description?: string;
}

export class CreatePropertyDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(4000)
  accessNotes?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  parkingCapacity!: number;
}

export class UpdatePropertyDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(NON_WHITESPACE_IF_PROVIDED)
  @MaxLength(4000)
  accessNotes?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  parkingCapacity?: number;
}

export class AddVerificationDocumentDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(512)
  storageKey!: string;

  @Matches(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i)
  contentType!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25_000_000)
  byteSize!: number;

  @Matches(/^[a-f0-9]{64}$/)
  sha256!: string;
}
