BEGIN;
CREATE TYPE "EventEngagementKind" AS ENUM ('VIEW', 'SAVE', 'TICKET_CLICK');

CREATE TABLE "EventEngagement" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "kind" "EventEngagementKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventEngagement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyActiveUser" (
    "userId" UUID NOT NULL,
    "day" DATE NOT NULL,
    CONSTRAINT "DailyActiveUser_pkey" PRIMARY KEY ("userId", "day")
);

CREATE INDEX "EventEngagement_eventId_kind_idx" ON "EventEngagement"("eventId", "kind");
CREATE INDEX "EventEngagement_createdAt_kind_idx" ON "EventEngagement"("createdAt", "kind");
CREATE INDEX "DailyActiveUser_day_idx" ON "DailyActiveUser"("day");
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

ALTER TABLE "EventEngagement" ADD CONSTRAINT "EventEngagement_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyActiveUser" ADD CONSTRAINT "DailyActiveUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve known pre-analytics favorites at their original save timestamps.
-- Previously removed favorites and unrecorded views/clicks cannot be reconstructed.
INSERT INTO "EventEngagement" ("id", "eventId", "kind", "createdAt")
SELECT gen_random_uuid(), "eventId", 'SAVE'::"EventEngagementKind", "createdAt"
FROM "SavedEvent";

COMMIT;
