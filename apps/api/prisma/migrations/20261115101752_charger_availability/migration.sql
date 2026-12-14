-- AlterTable
ALTER TABLE "Charger" ADD COLUMN     "availabilityConfirmedAt" TIMESTAMP(3),
ADD CONSTRAINT "Charger_availability_only_active" CHECK ("availabilityConfirmedAt" IS NULL OR "status" = 'ACTIVE');
