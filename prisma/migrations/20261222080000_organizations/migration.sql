BEGIN;

-- Block concurrent application state changes while existing approved owners are backfilled.
LOCK TABLE "OrganizerApplication" IN SHARE ROW EXCLUSIVE MODE;

-- CreateEnum
CREATE TYPE "OrganizationRole" AS ENUM ('OWNER', 'STAFF');

-- CreateTable
CREATE TABLE "Organization" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMembership" (
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "OrganizationRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "OrganizationMembership_pkey" PRIMARY KEY ("organizationId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_applicationId_key" ON "Organization"("applicationId");

-- CreateIndex
CREATE INDEX "OrganizationMembership_userId_revokedAt_idx" ON "OrganizationMembership"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "OrganizationMembership_organizationId_role_revokedAt_idx" ON "OrganizationMembership"("organizationId", "role", "revokedAt");

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OrganizerApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing activated organizers keep their original Clerk/Geaux337 identity.
-- Pending, approved-but-not-activated, and rejected applications get no organization.
INSERT INTO "Organization" ("id", "applicationId", "name", "contactEmail", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "id", "organization", "contactEmail",
       COALESCE("activatedAt", "reviewedAt", "createdAt"), CURRENT_TIMESTAMP
FROM "OrganizerApplication"
WHERE "status" = 'ACTIVE';

INSERT INTO "OrganizationMembership" ("organizationId", "userId", "role", "createdAt")
SELECT o."id", a."userId", 'OWNER'::"OrganizationRole", o."createdAt"
FROM "Organization" o
JOIN "OrganizerApplication" a ON a."id" = o."applicationId";

COMMIT;
