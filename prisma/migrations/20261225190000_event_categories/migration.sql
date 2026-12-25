-- Preserve existing category identifiers and events while replacing the fixed enum.
BEGIN;
ALTER TABLE "Event" ALTER COLUMN "category" TYPE TEXT USING "category"::text;
DROP TYPE "EventCategory";
CREATE TABLE "EventCategory" (
  "id" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 1000,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EventCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EventCategory_label_key" ON "EventCategory"("label");
INSERT INTO "EventCategory" ("id", "label", "sortOrder") VALUES
  ('MUSIC', 'Music', 1), ('FOOD', 'Food & Drink', 2), ('FESTIVALS', 'Festivals', 3),
  ('FAMILY', 'Family', 4), ('SPORTS', 'Sports', 5), ('ARTS', 'Arts & Culture', 6),
  ('NIGHTLIFE', 'Nightlife', 7);
ALTER TABLE "Event" ADD CONSTRAINT "Event_category_fkey"
  FOREIGN KEY ("category") REFERENCES "EventCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;
