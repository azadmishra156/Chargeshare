import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'phone must be an Indian E.164 mobile number' })
  phone!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}
