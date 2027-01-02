import { PrismaClient, UserRole } from '@prisma/client';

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
  throw new Error('Local admin provisioning is disabled in production.');
}
if (process.env.ALLOW_LOCAL_ADMIN_BOOTSTRAP !== 'yes') {
  throw new Error(
    'Set ALLOW_LOCAL_ADMIN_BOOTSTRAP=yes to explicitly enable local admin provisioning.',
  );
}

const phone = process.env.ADMIN_BOOTSTRAP_PHONE?.trim();
if (!phone) {
  throw new Error('ADMIN_BOOTSTRAP_PHONE must identify an existing local account.');
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !URL.canParse(databaseUrl)) {
  throw new Error('DATABASE_URL must point to the local development database.');
}
if (!['localhost', '127.0.0.1', '::1'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('Local admin provisioning only allows a loopback database host.');
}

const prisma = new PrismaClient();
try {
  const user = await prisma.user.findUnique({
    where: { phone },
    select: { id: true, roles: true },
  });
  if (!user) throw new Error('No existing account matches ADMIN_BOOTSTRAP_PHONE.');
  if (!user.roles.includes(UserRole.ADMIN)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { roles: { push: UserRole.ADMIN } },
    });
  }
  console.log('Local ADMIN role is ready for the selected existing account.');
} finally {
  await prisma.$disconnect();
}
