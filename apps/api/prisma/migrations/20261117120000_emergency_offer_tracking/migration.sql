
ALTER TABLE "EmergencyRequest"
ADD COLUMN "offeredCandidateId" UUID;

ALTER TABLE "EmergencyCandidate"
ADD COLUMN "offeredAt" TIMESTAMP(3),
ADD COLUMN "offerExpiresAt" TIMESTAMP(3);
