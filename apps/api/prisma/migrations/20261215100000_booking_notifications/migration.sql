-- In-app notifications for booking events. Each row is both the recipient's
-- inbox entry and its own outbox entry for the live push. New objects only.
CREATE TYPE "NotificationType" AS ENUM (
  'BOOKING_REQUESTED',
  'BOOKING_ACCEPTED',
  'BOOKING_REJECTED',
  'BOOKING_CANCELLED_BY_DRIVER',
  'BOOKING_CANCELLED_BY_HOST',
  'BOOKING_EXPIRED',
  'BOOKING_COMPLETED'
);

CREATE TYPE "NotificationDispatchStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'PROCESSED',
  'FAILED'
);

CREATE TABLE "Notification" (
  "id" UUID NOT NULL,
  "recipientId" UUID NOT NULL,
  "recipientRole" "UserRole" NOT NULL,
  "reservationId" UUID NOT NULL,
  "type" "NotificationType" NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dispatchStatus" "NotificationDispatchStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "pushedAt" TIMESTAMP(3),
  "lastError" VARCHAR(1000),

  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Notification_recipientId_fkey"
    FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Notification_reservationId_fkey"
    FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- One notification per booking event and recipient, however often it is retried.
CREATE UNIQUE INDEX "Notification_reservationId_type_recipientRole_key"
  ON "Notification"("reservationId", "type", "recipientRole");

CREATE INDEX "Notification_recipientId_createdAt_id_idx"
  ON "Notification"("recipientId", "createdAt", "id");

CREATE INDEX "Notification_dispatchStatus_availableAt_idx"
  ON "Notification"("dispatchStatus", "availableAt");

CREATE INDEX "Notification_dispatchStatus_lockedAt_idx"
  ON "Notification"("dispatchStatus", "lockedAt");
