import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminVerificationController } from './admin-verification.controller.js';
import { AdminVerificationService } from './admin-verification.service.js';

@Module({
  imports: [AuthModule, StorageModule],
  controllers: [AdminVerificationController],
  providers: [AdminVerificationService],
})
export class AdminModule {}
