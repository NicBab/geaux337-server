CREATE TYPE "EventClaimStatus" AS ENUM ('PENDING', 'APPROVED', 'TRANSFERRED', 'REJECTED');

CREATE TABLE "EventClaim" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "eventVersion" INTEGER NOT NULL,
    "venueName" TEXT NOT NULL,
    "venueAddress" TEXT NOT NULL,
    "venueCity" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "officialUrl" TEXT NOT NULL,
    "requestVenueVerification" BOOLEAN NOT NULL DEFAULT false,
    "status" "EventClaimStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByUserId" UUID,
    "reviewReason" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "verifyVenue" BOOLEAN NOT NULL DEFAULT false,
    "transferredAt" TIMESTAMP(3),
    "transferredOrganizationId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventClaim_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EventClaim_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OrganizerApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EventClaim_applicationId_status_createdAt_idx" ON "EventClaim"("applicationId", "status", "createdAt");
CREATE INDEX "EventClaim_eventId_status_idx" ON "EventClaim"("eventId", "status");
CREATE INDEX "EventClaim_status_createdAt_idx" ON "EventClaim"("status", "createdAt");
-- Only one open request per claimant/event, and one approved owner reservation.
CREATE UNIQUE INDEX "EventClaim_open_applicant_event" ON "EventClaim"("applicationId", "eventId") WHERE "status" IN ('PENDING', 'APPROVED');
CREATE UNIQUE INDEX "EventClaim_reserved_event" ON "EventClaim"("eventId") WHERE "status" IN ('APPROVED', 'TRANSFERRED');

CREATE TABLE "VerifiedEventVenue" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "venueName" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "verifiedByUserId" UUID NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VerifiedEventVenue_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VerifiedEventVenue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "VerifiedEventVenue_organizationId_venueName_address_city_key" ON "VerifiedEventVenue"("organizationId","venueName","address","city");
CREATE INDEX "VerifiedEventVenue_organizationId_idx" ON "VerifiedEventVenue"("organizationId");

CREATE TABLE "EventClaimAudit" (
    "id" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "status" "EventClaimStatus" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventClaimAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventClaimAudit_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "EventClaim"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "EventClaimAudit_claimId_createdAt_idx" ON "EventClaimAudit"("claimId","createdAt");
