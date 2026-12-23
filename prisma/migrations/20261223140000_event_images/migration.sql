-- Additive managed image storage. Existing external image URLs remain valid.
CREATE TABLE "EventImage" (
    "id" UUID NOT NULL,
    "uploadedByUserId" UUID NOT NULL,
    "organizationId" UUID,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventImage_positive_dimensions" CHECK ("width" > 0 AND "height" > 0 AND "bytes" > 0)
);
ALTER TABLE "Event" ADD COLUMN "imageId" UUID,
ADD COLUMN "imageThumbnailUrl" TEXT,
ADD COLUMN "imageDetailUrl" TEXT;
CREATE UNIQUE INDEX "Event_imageId_key" ON "Event"("imageId");
CREATE INDEX "EventImage_uploadedByUserId_createdAt_idx" ON "EventImage"("uploadedByUserId", "createdAt");
CREATE INDEX "EventImage_organizationId_createdAt_idx" ON "EventImage"("organizationId", "createdAt");
ALTER TABLE "EventImage" ADD CONSTRAINT "EventImage_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventImage" ADD CONSTRAINT "EventImage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Event" ADD CONSTRAINT "Event_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "EventImage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
