ALTER TABLE "Event" ALTER COLUMN "priceCents" DROP NOT NULL;
-- 24A stored unknown prices as zero. Only unreviewed draft imports are ambiguous.
UPDATE "Event" SET "ticketMode" = 'UNKNOWN', "priceCents" = NULL, "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE "importSource" IS NOT NULL AND "importReviewedAt" IS NULL AND "status" = 'DRAFT' AND "ticketMode" = 'NONE' AND "priceCents" = 0;
UPDATE "Event" SET "priceCents" = NULL, "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE "importSource" IS NOT NULL AND "importReviewedAt" IS NULL AND "status" = 'DRAFT' AND "ticketMode" = 'EXTERNAL' AND "priceCents" = 0;
UPDATE "Event" SET "ticketMode" = 'UNKNOWN', "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE "importSource" IS NOT NULL AND "importReviewedAt" IS NULL AND "status" = 'DRAFT' AND "ticketMode" = 'EXTERNAL' AND "ticketUrl" IS NULL;
