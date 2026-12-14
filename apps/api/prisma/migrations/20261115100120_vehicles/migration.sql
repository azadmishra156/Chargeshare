-- CreateTable
CREATE TABLE "Vehicle" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "brand" VARCHAR(80) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "variant" VARCHAR(80),
    "manufacturingYear" INTEGER NOT NULL,
    "batteryCapacityKwh" DECIMAL(6,2) NOT NULL,
    "connectorTypes" "ConnectorType"[],
    "acChargingLimitKw" DECIMAL(6,2) NOT NULL,
    "dcChargingSupported" BOOLEAN NOT NULL DEFAULT false,
    "dcChargingLimitKw" DECIMAL(6,2),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Vehicle_ownerId_createdAt_idx" ON "Vehicle"("ownerId", "createdAt");
CREATE UNIQUE INDEX "Vehicle_ownerId_default_unique" ON "Vehicle"("ownerId") WHERE "isDefault";

ALTER TABLE "Vehicle"
  ALTER COLUMN "connectorTypes" SET NOT NULL,
  ADD CONSTRAINT "Vehicle_year_range" CHECK ("manufacturingYear" BETWEEN 1900 AND 2100),
  ADD CONSTRAINT "Vehicle_battery_positive" CHECK ("batteryCapacityKwh" > 0),
  ADD CONSTRAINT "Vehicle_ac_limit_positive" CHECK ("acChargingLimitKw" > 0),
  ADD CONSTRAINT "Vehicle_connectors_present" CHECK (cardinality("connectorTypes") > 0),
  ADD CONSTRAINT "Vehicle_dc_capability_consistent" CHECK (
    (NOT "dcChargingSupported" AND "dcChargingLimitKw" IS NULL)
    OR ("dcChargingSupported" AND "dcChargingLimitKw" > 0)
  );

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
