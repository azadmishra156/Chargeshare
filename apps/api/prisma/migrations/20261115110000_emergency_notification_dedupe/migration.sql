ALTER TYPE "NotificationDeliveryStatus" ADD VALUE IF NOT EXISTS 'ATTEMPTED';
CREATE UNIQUE INDEX "NotificationDelivery_candidateId_channel_key" ON "NotificationDelivery"("candidateId", "channel");
