CREATE TABLE "EventIngestionRun" (
    "sourceId" TEXT NOT NULL,
    "runId" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "summary" JSONB,
    CONSTRAINT "EventIngestionRun_pkey" PRIMARY KEY ("sourceId")
);
CREATE TABLE "EventImportSuppression" (
    "importKey" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventImportSuppression_pkey" PRIMARY KEY ("importKey")
);
CREATE INDEX "EventImportSuppression_sourceUrl_startsAt_idx" ON "EventImportSuppression"("sourceUrl", "startsAt");
