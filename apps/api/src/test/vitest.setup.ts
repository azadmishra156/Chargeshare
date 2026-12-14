import { resolveTestEnvironment } from './test-environment.js';

// Integration suites create several Nest application instances against shared
// Docker services. Disable background consumers and HTTP throttling only in
// this test process; dedicated unit tests still exercise both behaviours.
process.env.RATE_LIMIT_DISABLED = 'true';
process.env.EMERGENCY_OUTBOX_DISPATCHER_ENABLED = 'false';
process.env.SCHEDULED_BOOKING_SWEEPER_ENABLED = 'false';
process.env.NOTIFICATION_DISPATCHER_ENABLED = 'false';

// Never run against development data. Values already in process.env take
// precedence over .env everywhere (Nest ConfigModule and Prisma included).
try {
  process.loadEnvFile('.env');
} catch {
  // No .env file, for example in CI: the variables come from the environment.
}
const { databaseUrl, redisUrl } = resolveTestEnvironment(process.env);
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
if (redisUrl) process.env.REDIS_URL = redisUrl;
