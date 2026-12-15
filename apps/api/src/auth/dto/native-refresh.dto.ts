import { IsString, MaxLength, MinLength } from 'class-validator';

/** Native clients always send the token in the body; cookies are never read. */
export class NativeRefreshDto {
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  refreshToken!: string;
}
