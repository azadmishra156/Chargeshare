
const fs = require('node:fs');
const crypto = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

// Load the existing .env without displaying its contents.
const envText = fs.readFileSync('.env', 'utf8');

for (const line of envText.split(/\r?\n/)) {
  const trimmed = line.trim();

  if (!trimmed || trimmed.startsWith('#')) continue;

  const index = trimmed.indexOf('=');
  if (index < 1) continue;

  const key = trimmed.slice(0, index).trim();
  let value = trimmed.slice(index + 1).trim();

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }

  process.env[key] = value;
}

const prisma = new PrismaClient();

async function main() {
  const sql = fs.readFileSync(
    'prisma/migrations/20261115104000_emergency_charging/migration.sql'
  );

  const localHash = crypto
    .createHash('sha256')
    .update(sql)
    .digest('hex');

  const records = await prisma.$queryRaw`
    SELECT migration_name, checksum, finished_at, rolled_back_at
    FROM _prisma_migrations
    WHERE migration_name = '20261115104000_emergency_charging'
  `;

  console.log('LOCAL SHA256:', localHash);
  console.log('DATABASE RECORD:', JSON.stringify(records, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
