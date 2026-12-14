
CREATE TYPE "EmergencyOutboxEventStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'PROCESSED',
  'FAILED'
);

CREATE TABLE "EmergencyOutboxEvent" (
  "id" UUID NOT NULL,
  "candidateId" UUID NOT NULL,
  "eventType" VARCHAR(80) NOT NULL,
  "status" "EmergencyOutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "lastError" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "EmergencyOutboxEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmergencyOutboxEvent_candidateId_eventType_key"
ON "EmergencyOutboxEvent"("candidateId", "eventType");

CREATE INDEX "EmergencyOutboxEvent_status_availableAt_idx"
ON "EmergencyOutboxEvent"("status", "availableAt");

CREATE INDEX "EmergencyOutboxEvent_status_lockedAt_idx"
ON "EmergencyOutboxEvent"("status", "lockedAt");
