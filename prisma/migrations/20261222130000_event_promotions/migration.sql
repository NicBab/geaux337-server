BEGIN;
CREATE TABLE "EventPromotion" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "plan" "EventPromotionPlan" NOT NULL,
    "eventVersion" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "grantedByUserId" UUID NOT NULL,
    "grantReason" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" UUID,
    "revocationReason" TEXT,
    CONSTRAINT "EventPromotion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventPromotion_nonstandard" CHECK ("plan" <> 'STANDARD'),
    CONSTRAINT "EventPromotion_valid_window" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "EventPromotion_revocation_fields" CHECK (
        ("revokedAt" IS NULL AND "revokedByUserId" IS NULL AND "revocationReason" IS NULL)
        OR ("revokedAt" IS NOT NULL AND "revokedByUserId" IS NOT NULL AND "revocationReason" IS NOT NULL)
    )
);
CREATE UNIQUE INDEX "EventPromotion_eventId_eventVersion_key" ON "EventPromotion"("eventId", "eventVersion");
CREATE INDEX "EventPromotion_eventId_endsAt_idx" ON "EventPromotion"("eventId", "endsAt");
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_grantedByUserId_fkey" FOREIGN KEY ("grantedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Existing requested plans remain requests only; no retroactive complimentary grants.
COMMIT;
