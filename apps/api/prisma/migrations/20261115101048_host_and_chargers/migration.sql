-- CreateEnum
CREATE TYPE "ChargerPowerType" AS ENUM ('AC', 'DC', 'AC_DC');

-- AlterTable
ALTER TABLE "Charger" ADD COLUMN     "parkingCapacity" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "powerType" "ChargerPowerType" NOT NULL DEFAULT 'AC',
ADD COLUMN     "propertyId" UUID,
ADD COLUMN     "vehicleAccessInfo" TEXT;

-- CreateTable
CREATE TABLE "HostProfile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "displayName" VARCHAR(160),
    "description" TEXT,
    "verification" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostVerificationDocument" (
    "id" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "storageKey" VARCHAR(512) NOT NULL,
    "contentType" VARCHAR(120) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostVerificationDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostProperty" (
    "id" UUID NOT NULL,
    "hostId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "accessNotes" TEXT,
    "parkingCapacity" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostProperty_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HostProfile_userId_key" ON "HostProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "HostVerificationDocument_storageKey_key" ON "HostVerificationDocument"("storageKey");

-- CreateIndex
CREATE INDEX "HostVerificationDocument_profileId_status_idx" ON "HostVerificationDocument"("profileId", "status");

-- CreateIndex
CREATE INDEX "HostProperty_hostId_createdAt_idx" ON "HostProperty"("hostId", "createdAt");

-- CreateIndex
CREATE INDEX "Charger_propertyId_idx" ON "Charger"("propertyId");

ALTER TABLE "HostVerificationDocument"
  ADD CONSTRAINT "HostVerificationDocument_size_positive" CHECK ("byteSize" > 0),
  ADD CONSTRAINT "HostVerificationDocument_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "HostProperty" ADD CONSTRAINT "HostProperty_parking_positive" CHECK ("parkingCapacity" > 0);
ALTER TABLE "Charger" ADD CONSTRAINT "Charger_parking_capacity_positive" CHECK ("parkingCapacity" > 0);

-- AddForeignKey
ALTER TABLE "HostProfile" ADD CONSTRAINT "HostProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostVerificationDocument" ADD CONSTRAINT "HostVerificationDocument_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "HostProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostProperty" ADD CONSTRAINT "HostProperty_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Charger" ADD CONSTRAINT "Charger_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "HostProperty"("id") ON DELETE SET NULL ON UPDATE CASCADE;
