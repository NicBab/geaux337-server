-- Preserve test orders; allow live orders and isolate pending reservations by mode.
ALTER TABLE "EventPromotionCheckout" DROP CONSTRAINT "EventPromotionCheckout_sandbox";
ALTER TABLE "EventPromotion" DROP CONSTRAINT "EventPromotion_checkout_sandbox";
DROP INDEX "EventPromotionCheckout_pendingEventId_key";
CREATE UNIQUE INDEX "EventPromotionCheckout_pendingEventId_livemode_key" ON "EventPromotionCheckout"("pendingEventId", "livemode");
