ALTER TABLE "EventPromotionCheckout"
  ADD COLUMN "feeCents" INTEGER,
  ADD COLUMN "refundedCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pendingRefundCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "disputed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reconciledAt" TIMESTAMP(3),
  ADD COLUMN "receiptUrl" TEXT,
  ADD COLUMN "refundRequestedAt" TIMESTAMP(3),
  ADD COLUMN "refundRequestedBy" TEXT,
  ADD COLUMN "refundReason" TEXT,
  ADD COLUMN "refundAmountCents" INTEGER,
  ADD COLUMN "stripeRefundId" TEXT,
  ADD COLUMN "refundStatus" TEXT;
CREATE UNIQUE INDEX "EventPromotionCheckout_stripeRefundId_key" ON "EventPromotionCheckout"("stripeRefundId");
ALTER TABLE "EventPromotionCheckout" ADD CONSTRAINT "EventPromotionCheckout_refund_amounts_check"
CHECK ("refundedCents" >= 0 AND "pendingRefundCents" >= 0 AND "refundedCents" + "pendingRefundCents" <= "amountCents" AND ("refundAmountCents" IS NULL OR ("refundAmountCents" > 0 AND "refundAmountCents" <= "amountCents")));

CREATE TABLE "PlatformAuditEntry" (
  "id" UUID NOT NULL,
  "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actor" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "resource" TEXT NOT NULL,
  "domain" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  CONSTRAINT "PlatformAuditEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformAuditEntry_timestamp_id_idx" ON "PlatformAuditEntry"("timestamp", "id");
CREATE INDEX "PlatformAuditEntry_domain_timestamp_idx" ON "PlatformAuditEntry"("domain", "timestamp");

-- Stripe can revoke only its own linked promotion, with a fixed system reason.
-- Preserve the existing actor requirement for all human moderation actions.
ALTER TABLE "EventPromotion" DROP CONSTRAINT "EventPromotion_revocation_fields";
ALTER TABLE "EventPromotion" ADD CONSTRAINT "EventPromotion_revocation_fields" CHECK (
  ("revokedAt" IS NULL AND "revokedByUserId" IS NULL AND "revocationReason" IS NULL)
  OR ("revokedAt" IS NOT NULL AND "revokedByUserId" IS NOT NULL AND "revocationReason" IS NOT NULL)
  OR ("revokedAt" IS NOT NULL AND "revokedByUserId" IS NULL AND "checkoutId" IS NOT NULL AND "revocationReason" IS NOT DISTINCT FROM 'Fully refunded through Stripe')
);
