-- Distinguish development-only grants from administrator complimentary grants.
ALTER TABLE "EventPromotion" ADD COLUMN "developmentOnly" BOOLEAN NOT NULL DEFAULT false;
