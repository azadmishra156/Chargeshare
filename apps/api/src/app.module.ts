
import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';

import { AuthModule } from './auth/auth.module.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { UsersModule } from './users/users.module.js';
import { VehiclesModule } from './vehicles/vehicles.module.js';
import { HostsModule } from './hosts/hosts.module.js';
import { ChargersModule } from './chargers/chargers.module.js';
import { DiscoveryModule } from './discovery/discovery.module.js';
import { EmergencyModule } from './emergency/emergency.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { AdminModule } from './admin/admin.module.js';
import { validateEnvironment } from './common/environment.js';
import { RateLimitMiddleware } from './common/rate-limit.middleware.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = new URL(
          config.getOrThrow<string>('REDIS_URL'),
        );

        return {
          connection: {
            host: redisUrl.hostname,
            port: Number(redisUrl.port || 6379),
            username: redisUrl.username
              ? decodeURIComponent(redisUrl.username)
              : undefined,
            password: redisUrl.password
              ? decodeURIComponent(redisUrl.password)
              : undefined,
            db: Number(redisUrl.pathname.slice(1) || 0),
            maxRetriesPerRequest: null,
            ...(redisUrl.protocol === 'rediss:'
              ? { tls: {} }
              : {}),
          },
        };
      },
    }),

    PrismaModule,
    AuthModule,
    UsersModule,
    VehiclesModule,
    HostsModule,
    ChargersModule,
    DiscoveryModule,
    EmergencyModule,
    BookingsModule,
    NotificationsModule,
    AdminModule,
  ],
  providers: [RateLimitMiddleware],
  controllers: [HealthController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RateLimitMiddleware).forRoutes({
      path: '{*path}',
      method: RequestMethod.ALL,
    });
  }
}
