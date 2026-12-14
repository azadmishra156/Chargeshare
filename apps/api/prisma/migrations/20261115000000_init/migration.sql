-- This database requires the PostGIS extension. Provision it before applying
-- migrations in managed PostgreSQL environments where the migration user cannot
-- create extensions.
CREATE EXTENSION IF NOT EXISTS postgis;

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('DRIVER', 'HOST', 'ADMIN');
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
CREATE TYPE "ChargerAccess" AS ENUM ('PRIVATE', 'SEMI_PRIVATE');
CREATE TYPE "ChargerStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'SUSPENDED');
CREATE TYPE "ConnectorType" AS ENUM ('TYPE_2_AC', 'CCS_2', 'CHADEMO', 'GB_T_AC', 'GB_T_DC', 'OTHER');
CREATE TYPE "ReservationStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'DISPUTED');
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'CAPTURED', 'REFUNDED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "email" VARCHAR(320),
    "displayName" VARCHAR(120),
    "roles" "UserRole"[] DEFAULT ARRAY['DRIVER']::"UserRole"[],
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Charger" (
    "id" UUID NOT NULL,
    "hostId" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "addressLine1" VARCHAR(200) NOT NULL,
    "addressLine2" VARCHAR(200),
    "locality" VARCHAR(120) NOT NULL,
    "city" VARCHAR(120) NOT NULL,
    "state" VARCHAR(120) NOT NULL,
    "postalCode" VARCHAR(12) NOT NULL,
    "countryCode" CHAR(2) NOT NULL DEFAULT 'IN',
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "access" "ChargerAccess" NOT NULL DEFAULT 'PRIVATE',
    "status" "ChargerStatus" NOT NULL DEFAULT 'DRAFT',
    "verification" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "pricePerKwhPaise" INTEGER NOT NULL,
    "parkingFeePaise" INTEGER NOT NULL DEFAULT 0,
    "emergencyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Charger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Charger_latitude_range" CHECK ("latitude" BETWEEN -90 AND 90),
    CONSTRAINT "Charger_longitude_range" CHECK ("longitude" BETWEEN -180 AND 180),
    CONSTRAINT "Charger_price_nonnegative" CHECK ("pricePerKwhPaise" >= 0),
    CONSTRAINT "Charger_parking_fee_nonnegative" CHECK ("parkingFeePaise" >= 0)
);

-- PostGIS location is derived from Prisma-managed coordinates. Keeping the
-- source coordinates explicit makes ordinary reads simple, while this GIST
-- indexed point supports nearby-charger queries using ST_DWithin.
ALTER TABLE "Charger"
  ADD COLUMN "location" geometry(Point, 4326)
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint("longitude", "latitude"), 4326)) STORED;

CREATE TABLE "ChargerConnector" (
    "id" UUID NOT NULL,
    "chargerId" UUID NOT NULL,
    "type" "ConnectorType" NOT NULL,
    "maxPowerKw" DECIMAL(6,2) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "ChargerConnector_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ChargerConnector_power_positive" CHECK ("maxPowerKw" > 0),
    CONSTRAINT "ChargerConnector_quantity_positive" CHECK ("quantity" > 0)
);

CREATE TABLE "Reservation" (
    "id" UUID NOT NULL,
    "chargerId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "estimatedKwh" DECIMAL(8,2),
    "totalAmountPaise" INTEGER NOT NULL,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Reservation_time_range" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "Reservation_total_nonnegative" CHECK ("totalAmountPaise" >= 0)
);

CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "reservationId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "provider" VARCHAR(40) NOT NULL DEFAULT 'razorpay',
    "providerOrderId" VARCHAR(100),
    "providerPaymentId" VARCHAR(100),
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "amountPaise" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Payment_amount_nonnegative" CHECK ("amountPaise" >= 0)
);

CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE INDEX "User_verificationStatus_idx" ON "User"("verificationStatus");
CREATE INDEX "Charger_hostId_idx" ON "Charger"("hostId");
CREATE INDEX "Charger_status_city_idx" ON "Charger"("status", "city");
CREATE INDEX "Charger_latitude_longitude_idx" ON "Charger"("latitude", "longitude");
CREATE INDEX "Charger_location_gist_idx" ON "Charger" USING GIST ("location");
CREATE INDEX "ChargerConnector_chargerId_type_idx" ON "ChargerConnector"("chargerId", "type");
CREATE INDEX "Reservation_chargerId_startsAt_endsAt_idx" ON "Reservation"("chargerId", "startsAt", "endsAt");
CREATE INDEX "Reservation_driverId_status_idx" ON "Reservation"("driverId", "status");
CREATE UNIQUE INDEX "Payment_reservationId_key" ON "Payment"("reservationId");
CREATE UNIQUE INDEX "Payment_providerOrderId_key" ON "Payment"("providerOrderId");
CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId");
CREATE INDEX "Payment_driverId_status_idx" ON "Payment"("driverId", "status");

ALTER TABLE "Charger" ADD CONSTRAINT "Charger_hostId_fkey"
  FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ChargerConnector" ADD CONSTRAINT "ChargerConnector_chargerId_fkey"
  FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_chargerId_fkey"
  FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_driverId_fkey"
  FOREIGN KEY ("driverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_reservationId_fkey"
  FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_driverId_fkey"
  FOREIGN KEY ("driverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
