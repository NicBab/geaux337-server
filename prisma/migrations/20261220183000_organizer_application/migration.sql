-- CreateEnum
CREATE TYPE "OrganizerStatus" AS ENUM ('PENDING', 'APPROVED', 'ACTIVE', 'REJECTED');

-- CreateTable
CREATE TABLE "OrganizerApplication" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "organization" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "eventFocus" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "verifiedPhone" TEXT NOT NULL,
    "smsConsentAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "status" "OrganizerStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "activationHash" TEXT,
    "activationExpiresAt" TIMESTAMP(3),
    "activationSentAt" TIMESTAMP(3),
    "activationWindowAt" TIMESTAMP(3),
    "activationSends" INTEGER NOT NULL DEFAULT 0,
    "activationAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizerApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrganizerApplication_userId_key" ON "OrganizerApplication"("userId");

-- CreateIndex
CREATE INDEX "OrganizerApplication_status_createdAt_idx" ON "OrganizerApplication"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "OrganizerApplication" ADD CONSTRAINT "OrganizerApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

