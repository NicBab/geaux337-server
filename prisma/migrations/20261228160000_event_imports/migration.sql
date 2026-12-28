-- Add provenance to platform-owned imported listings without altering or
-- rewriting existing event records.
BEGIN;
ALTER TABLE "Event"
  ADD COLUMN "importKey" TEXT,
  ADD COLUMN "importSource" TEXT,
  ADD COLUMN "importSourceUrl" TEXT,
  ADD COLUMN "importedAt" TIMESTAMP(3),
  ADD COLUMN "importReviewedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Event_importKey_key" ON "Event"("importKey");
COMMIT;
