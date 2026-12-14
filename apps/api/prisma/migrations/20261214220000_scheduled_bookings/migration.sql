ALTER TYPE "ReservationStatus" ADD VALUE IF NOT EXISTS 'PENDING';
ALTER TYPE "ReservationStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

ALTER TABLE "Reservation"
  ADD COLUMN "vehicleId" UUID,
  ADD COLUMN "selectedConnector" "ConnectorType",
  ADD COLUMN "requestExpiresAt" TIMESTAMP(3),
  ADD COLUMN "respondedAt" TIMESTAMP(3),
  ADD COLUMN "cancelledAt" TIMESTAMP(3);

ALTER TABLE "Reservation"
  ADD CONSTRAINT "Reservation_vehicleId_fkey"
  FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Reservation_chargerId_status_startsAt_idx"
  ON "Reservation"("chargerId", "status", "startsAt");

CREATE INDEX "Reservation_requestExpiresAt_status_idx"
  ON "Reservation"("requestExpiresAt", "status");
