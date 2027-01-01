import Stripe from "stripe";
export type VerifiedPayment = {
  id: string;
  livemode: boolean;
  currency: string;
  amountCents: number;
  feeCents: number | null;
  refundedCents: number;
  pendingRefundCents: number;
  disputed: boolean;
  receiptUrl: string | null;
  requestRefund?: { id: string; status: string };
};
export interface StripePayments {
  retrieve(intentId: string, requestKey: string): Promise<VerifiedPayment>;
  refund(input: {
    intentId: string;
    amountCents: number;
    requestKey: string;
  }): Promise<{ id: string; status: string }>;
}
export function createStripePayments(secret: string): StripePayments {
  const stripe = new Stripe(secret, { maxNetworkRetries: 2, timeout: 15000 });
  return {
    async retrieve(id, requestKey) {
      const intent = await stripe.paymentIntents.retrieve(id, {
        expand: ["latest_charge.balance_transaction"],
      });
      const charge = intent.latest_charge;
      if (
        intent.status !== "succeeded" ||
        !charge ||
        typeof charge === "string" ||
        !charge.paid ||
        !charge.captured ||
        charge.amount !== intent.amount_received ||
        charge.currency !== intent.currency ||
        charge.livemode !== intent.livemode
      )
        throw new Error("Unverified Stripe charge");
      let refundedCents = 0,
        pendingRefundCents = 0;
      let requestRefund: VerifiedPayment["requestRefund"];
      for await (const refund of stripe.refunds.list({
        charge: charge.id,
        limit: 100,
      })) {
        if (refund.currency !== intent.currency)
          throw new Error("Refund currency mismatch");
        if (refund.status === "succeeded") refundedCents += refund.amount;
        if (refund.status === "pending" || refund.status === "requires_action")
          pendingRefundCents += refund.amount;
        if (refund.metadata?.geaux337RefundKey === requestKey)
          requestRefund = { id: refund.id, status: refund.status ?? "unknown" };
      }
      const balance = charge.balance_transaction;
      const receipt = charge.receipt_url;
      return {
        id: intent.id,
        livemode: intent.livemode,
        currency: intent.currency,
        amountCents: intent.amount_received,
        feeCents:
          balance &&
          typeof balance !== "string" &&
          balance.currency === intent.currency
            ? balance.fee
            : null,
        refundedCents,
        pendingRefundCents,
        disputed: charge.disputed,
        receiptUrl:
          receipt && /^https:\/\/(?:pay|receipt)\.stripe\.com\//.test(receipt)
            ? receipt
            : null,
        requestRefund,
      };
    },
    async refund({ intentId, amountCents, requestKey }) {
      const refund = await stripe.refunds.create(
        {
          payment_intent: intentId,
          amount: amountCents,
          metadata: { geaux337RefundKey: requestKey },
        },
        { idempotencyKey: requestKey },
      );
      return { id: refund.id, status: refund.status ?? "unknown" };
    },
  };
}
