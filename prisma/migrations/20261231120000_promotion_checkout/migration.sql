BEGIN;
CREATE TYPE "PromotionCheckoutStatus" AS ENUM ('PENDING', 'FULFILLED', 'EXPIRED', 'REVIEW_REQUIRED');
CREATE TABLE "EventPromotionCheckout" (
  "id" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "buyerUserId" UUID NOT NULL,
  "plan" "EventPromotionPlan" NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'usd',
  "livemode" BOOLEAN NOT NULL DEFAULT false,
  "status" "PromotionCheckoutStatus" NOT NULL DEFAULT 'PENDING',
  "pendingEventId" UUID,
  "stripeSessionId" TEXT,
  "stripePaymentIntentId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "paidAt" TIMESTAMP(3),
  "reviewReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EventPromotionCheckout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EventPromotionCheckout_valid_amount" CHECK ("amountCents" > 0 AND "currency" = 'usd' AND "plan" <> 'STANDARD'),
  CONSTRAINT "EventPromotionCheckout_pending" CHECK (("status" = 'PENDING' AND "pendingEventId" IS NOT NULL AND "pendingEventId" = "eventId") OR ("status" <> 'PENDING' AND "pendingEventId" IS NULL)),
  CONSTRAINT "EventPromotionCheckout_sandbox" CHECK ("livemode" = false)
);
CREATE UNIQUE INDEX "EventPromotionCheckout_pendingEventId_key" ON "EventPromotionCheckout"("pendingEventId");
CREATE UNIQUE INDEX "EventPromotionCheckout_stripeSessionId_key" ON "EventPromotionCheckout"("stripeSessionId");
CREATE UNIQUE INDEX "EventPromotionCheckout_stripePaymentIntentId_key" ON "EventPromotionCheckout"("stripePaymentIntentId");
CREATE INDEX "EventPromotionCheckout_eventId_createdAt_idx" ON "EventPromotionCheckout"("eventId", "createdAt");
CREATE INDEX "EventPromotionCheckout_organizationId_createdAt_idx" ON "EventPromotionCheckout"("organizationId", "createdAt");
ALTER TABLE "EventPromotionCheckout" ADD CONSTRAINT "EventPromotionCheckout_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventPromotionCheckout" ADD CONSTRAINT "EventPromotionCheckout_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventPromotionCheckout" ADD CONSTRAINT "EventPromotionCheckout_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventPromotion" ADD COLUMN "checkoutId" UUID;
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_checkout_sandbox" CHECK ("checkoutId" IS NULL OR "developmentOnly" = true);
CREATE UNIQUE INDEX "EventPromotion_checkoutId_key" ON "EventPromotion"("checkoutId");
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "EventPromotionCheckout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;
