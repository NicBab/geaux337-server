CREATE TABLE "EventSchedule" (
  "id" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EventSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EventSchedule_valid_interval" CHECK ("endsAt" > "startsAt")
);
CREATE UNIQUE INDEX "EventSchedule_eventId_startsAt_key" ON "EventSchedule"("eventId", "startsAt");
CREATE INDEX "EventSchedule_startsAt_endsAt_idx" ON "EventSchedule"("startsAt", "endsAt");
ALTER TABLE "EventSchedule" ADD CONSTRAINT "EventSchedule_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
