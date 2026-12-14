CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE "EmergencyRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'CANCELLED', 'EXPIRED', 'NO_CANDIDATES');
CREATE TYPE "EmergencyCandidateStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED');
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'FAILED');

ALTER TABLE "Reservation" ADD COLUMN "emergencyRequestId" UUID;

CREATE TABLE "EmergencyRequest" (
  "id" UUID NOT NULL, "driverId" UUID NOT NULL, "vehicleId" UUID NOT NULL,
  "idempotencyKey" VARCHAR(128) NOT NULL, "latitude" DECIMAL(9,6) NOT NULL,
  "longitude" DECIMAL(9,6) NOT NULL, "radiusMeters" INTEGER NOT NULL,
  "candidateLimit" INTEGER NOT NULL, "requestedMinutes" INTEGER NOT NULL,
  "status" "EmergencyRequestStatus" NOT NULL DEFAULT 'PENDING', "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedCandidateId" UUID, "cancelledAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmergencyRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmergencyRequest_radius_positive" CHECK ("radiusMeters" BETWEEN 100 AND 100000),
  CONSTRAINT "EmergencyRequest_limit_positive" CHECK ("candidateLimit" BETWEEN 1 AND 50),
  CONSTRAINT "EmergencyRequest_minutes_positive" CHECK ("requestedMinutes" BETWEEN 15 AND 240)
);
CREATE TABLE "EmergencyCandidate" (
  "id" UUID NOT NULL, "requestId" UUID NOT NULL, "chargerId" UUID NOT NULL, "hostId" UUID NOT NULL,
  "rank" INTEGER NOT NULL, "distanceMeters" INTEGER NOT NULL, "compatibleConnectors" "ConnectorType"[] NOT NULL,
  "status" "EmergencyCandidateStatus" NOT NULL DEFAULT 'PENDING', "expiresAt" TIMESTAMP(3) NOT NULL,
  "respondedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmergencyCandidate_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "NotificationDelivery" (
  "id" UUID NOT NULL, "candidateId" UUID NOT NULL, "channel" VARCHAR(32) NOT NULL,
  "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING', "deliveredAt" TIMESTAMP(3),
  "failureReason" VARCHAR(240), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Reservation_emergencyRequestId_key" ON "Reservation"("emergencyRequestId");
CREATE UNIQUE INDEX "EmergencyRequest_driverId_idempotencyKey_key" ON "EmergencyRequest"("driverId", "idempotencyKey");
CREATE INDEX "EmergencyRequest_driverId_status_idx" ON "EmergencyRequest"("driverId", "status");
CREATE INDEX "EmergencyRequest_expiresAt_status_idx" ON "EmergencyRequest"("expiresAt", "status");
CREATE UNIQUE INDEX "EmergencyCandidate_requestId_chargerId_key" ON "EmergencyCandidate"("requestId", "chargerId");
CREATE INDEX "EmergencyCandidate_hostId_status_expiresAt_idx" ON "EmergencyCandidate"("hostId", "status", "expiresAt");
CREATE INDEX "EmergencyCandidate_requestId_rank_idx" ON "EmergencyCandidate"("requestId", "rank");
CREATE INDEX "NotificationDelivery_candidateId_status_idx" ON "NotificationDelivery"("candidateId", "status");
ALTER TABLE "EmergencyRequest" ADD CONSTRAINT "EmergencyRequest_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "User"("id") ON DELETE CASCADE;
ALTER TABLE "EmergencyRequest" ADD CONSTRAINT "EmergencyRequest_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT;
ALTER TABLE "EmergencyCandidate" ADD CONSTRAINT "EmergencyCandidate_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "EmergencyRequest"("id") ON DELETE CASCADE;
ALTER TABLE "EmergencyCandidate" ADD CONSTRAINT "EmergencyCandidate_chargerId_fkey" FOREIGN KEY ("chargerId") REFERENCES "Charger"("id") ON DELETE RESTRICT;
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "EmergencyCandidate"("id") ON DELETE CASCADE;
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_emergencyRequestId_fkey" FOREIGN KEY ("emergencyRequestId") REFERENCES "EmergencyRequest"("id") ON DELETE SET NULL;
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_no_active_overlap" EXCLUDE USING gist ("chargerId" WITH =, tsrange("startsAt", "endsAt", '[)') WITH &&) WHERE ("status" IN ('CONFIRMED', 'IN_PROGRESS'));
