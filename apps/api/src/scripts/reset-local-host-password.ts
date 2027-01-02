import { PrismaClient, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';

try {
  process.loadEnvFile('.env');
} catch (error) {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 'ENOENT'
  ) {
    throw error;
  }
}

if (process.env.NODE_ENV === 'production') {
  throw new Error('Local host password reset is disabled in production.');
}
if (process.env.ALLOW_LOCAL_HOST_PASSWORD_RESET !== 'yes') {
  throw new Error(
    'Set ALLOW_LOCAL_HOST_PASSWORD_RESET=yes to explicitly enable this local reset.',
  );
}

const profileId = process.env.HOST_PROFILE_ID?.trim();
const password = process.env.HOST_BOOTSTRAP_PASSWORD;
if (!profileId || !/^[0-9a-f-]{36}$/i.test(profileId)) {
  throw new Error('HOST_PROFILE_ID must be the UUID of an existing host profile.');
}
if (!password || password.length < 12 || password.length > 128) {
  throw new Error('HOST_BOOTSTRAP_PASSWORD must be between 12 and 128 characters.');
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !URL.canParse(databaseUrl)) {
  throw new Error('DATABASE_URL must point to the local development database.');
}
if (!['localhost', '127.0.0.1', '::1'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('Local host password reset only allows a loopback database host.');
}

const prisma = new PrismaClient();
try {
  const profile = await prisma.hostProfile.findUnique({
    where: { id: profileId },
    select: { userId: true, user: { select: { roles: true } } },
  });
  if (!profile || !profile.user.roles.includes(UserRole.HOST)) {
    throw new Error('The selected profile does not belong to an existing HOST account.');
  }

  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  await prisma.user.update({
    where: { id: profile.userId },
    data: { passwordHash },
  });
  console.log('Local synthetic host password reset completed.');
} finally {
  await prisma.$disconnect();
}
