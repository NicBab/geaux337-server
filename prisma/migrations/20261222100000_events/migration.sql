BEGIN;
-- CreateEnum
CREATE TYPE "EventCategory" AS ENUM ('MUSIC', 'FOOD', 'FESTIVALS', 'FAMILY', 'SPORTS', 'ARTS', 'NIGHTLIFE');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'UNPUBLISHED', 'CANCELLED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EventTicketMode" AS ENUM ('NONE', 'EXTERNAL', 'NATIVE');

-- CreateEnum
CREATE TYPE "EventPromotionPlan" AS ENUM ('STANDARD', 'CATEGORY_1D', 'CATEGORY_3D', 'CATEGORY_7D', 'HOMEPAGE_1D');

-- CreateEnum
CREATE TYPE "EventActorKind" AS ENUM ('OWNER', 'ADMIN', 'SYSTEM');

-- CreateTable
CREATE TABLE "Event" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "createdByUserId" UUID NOT NULL,
    "hostName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" "EventCategory" NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'DRAFT',
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "archiveAt" TIMESTAMP(3),
    "venueName" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL,
    "ageInfo" TEXT NOT NULL DEFAULT 'All ages',
    "imageUrl" TEXT,
    "websiteUrl" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "ticketMode" "EventTicketMode" NOT NULL DEFAULT 'NONE',
    "ticketUrl" TEXT,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "capacity" INTEGER,
    "maxPerOrder" INTEGER,
    "requestedPromotionPlan" "EventPromotionPlan" NOT NULL DEFAULT 'STANDARD',
    "publishedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventStatusHistory" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "actorUserId" UUID,
    "actorKind" "EventActorKind" NOT NULL,
    "previousStatus" "EventStatus",
    "status" "EventStatus" NOT NULL,
    "reason" TEXT,
    "eventVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Event_organizationId_status_startsAt_idx" ON "Event"("organizationId", "status", "startsAt");

-- CreateIndex
CREATE INDEX "Event_status_archiveAt_startsAt_idx" ON "Event"("status", "archiveAt", "startsAt");

-- CreateIndex
CREATE INDEX "Event_status_category_city_startsAt_idx" ON "Event"("status", "category", "city", "startsAt");

-- CreateIndex
CREATE INDEX "EventStatusHistory_eventId_createdAt_idx" ON "EventStatusHistory"("eventId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EventStatusHistory_eventId_eventVersion_key" ON "EventStatusHistory"("eventId", "eventVersion");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStatusHistory" ADD CONSTRAINT "EventStatusHistory_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStatusHistory" ADD CONSTRAINT "EventStatusHistory_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Database-level invariants for schedule, ticket configuration and publication.
ALTER TABLE "Event" ADD CONSTRAINT "Event_schedule_check" CHECK (
    ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt")
    AND (("endsAt" IS NULL AND "archiveAt" IS NULL) OR
         ("endsAt" IS NOT NULL AND "archiveAt" IS NOT NULL AND "archiveAt" > "endsAt"))
);
ALTER TABLE "Event" ADD CONSTRAINT "Event_money_and_capacity_check" CHECK (
    "priceCents" BETWEEN 0 AND 10000000
    AND ("capacity" IS NULL OR "capacity" BETWEEN 1 AND 100000)
    AND ("maxPerOrder" IS NULL OR "maxPerOrder" BETWEEN 1 AND 100)
    AND ("capacity" IS NULL OR "maxPerOrder" IS NULL OR "maxPerOrder" <= "capacity")
    AND ("ticketMode" = 'EXTERNAL' OR "ticketUrl" IS NULL)
    AND ("ticketMode" = 'NATIVE' OR ("capacity" IS NULL AND "maxPerOrder" IS NULL))
    AND ("ticketMode" <> 'NONE' OR "priceCents" = 0)
);
ALTER TABLE "Event" ADD CONSTRAINT "Event_coordinates_check" CHECK (
    ("latitude" IS NULL AND "longitude" IS NULL) OR
    ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND
      "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
ALTER TABLE "Event" ADD CONSTRAINT "Event_published_check" CHECK (
    "status" <> 'PUBLISHED' OR (
      "startsAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "archiveAt" IS NOT NULL
      AND "publishedAt" IS NOT NULL
      AND length(btrim("description")) > 0 AND length(btrim("venueName")) > 0
      AND length(btrim("address")) > 0
      AND "ticketMode" <> 'NATIVE'
      AND ("ticketMode" <> 'EXTERNAL' OR "ticketUrl" IS NOT NULL)
    )
);
ALTER TABLE "EventStatusHistory" ADD CONSTRAINT "EventStatusHistory_actor_check" CHECK (
    ("actorKind" = 'SYSTEM' AND "actorUserId" IS NULL) OR
    ("actorKind" <> 'SYSTEM' AND "actorUserId" IS NOT NULL)
);

COMMIT;
