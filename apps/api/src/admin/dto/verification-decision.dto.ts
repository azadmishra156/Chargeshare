import { IsIn } from 'class-validator';

export class VerificationDecisionDto {
  @IsIn(['VERIFIED', 'REJECTED'])
  decision!: 'VERIFIED' | 'REJECTED';
}
