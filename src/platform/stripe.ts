import Stripe from "stripe";

export type StripeCheckoutInput = {
  orderId: string;
  label: string;
  amountCents: number;
  eventId: string;
  expiresAt: Date;
};

export type StripeSession = Pick<
  Stripe.Checkout.Session,
  | "id"
  | "url"
  | "livemode"
  | "mode"
  | "metadata"
  | "client_reference_id"
  | "amount_total"
  | "currency"
  | "status"
  | "payment_status"
  | "payment_intent"
>;
export type StripeNotification = {
  livemode: boolean;
  sessionId?: string;
  paymentIntentId?: string;
};
export interface StripeCheckout {
  create(input: StripeCheckoutInput): Promise<StripeSession>;
  retrieve(id: string): Promise<StripeSession>;
  verify(body: Buffer, signature: string): StripeNotification;
}
export function createStripeCheckout(
  secret: string,
  webhookSecret: string,
  organizerUrl: string,
): StripeCheckout {
  const stripe = new Stripe(secret, { maxNetworkRetries: 2, timeout: 15000 });
  return {
    async create(input: StripeCheckoutInput) {
      const path = organizerUrl + "/events/" + input.eventId;
      return stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          client_reference_id: input.orderId,
          metadata: { promotionCheckoutId: input.orderId },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: input.amountCents,
                product_data: { name: input.label },
              },
            },
          ],
          expires_at: Math.floor(input.expiresAt.getTime() / 1000),
          success_url: path + "?promotion=returned",
          cancel_url: path + "?promotion=cancelled",
        },
        { idempotencyKey: "geaux337-promotion-" + input.orderId },
      );
    },
    retrieve(id: string) {
      return stripe.checkout.sessions.retrieve(id);
    },
    verify(body: Buffer, signature: string) {
      const event = stripe.webhooks.constructEvent(
        body,
        signature,
        webhookSecret,
      );
      const obj = event.data.object;
      const paymentIntent =
        "payment_intent" in obj ? obj.payment_intent : undefined;
      const paymentEvent =
        event.type === "charge.refunded" ||
        event.type === "charge.updated" ||
        event.type.startsWith("refund.") ||
        event.type.startsWith("charge.dispute.");
      return {
        paymentIntentId: paymentEvent
          ? typeof paymentIntent === "string"
            ? paymentIntent
            : paymentIntent?.id
          : undefined,
        livemode: event.livemode,
        sessionId:
          event.type === "checkout.session.completed" ||
          event.type === "checkout.session.expired" ||
          event.type === "checkout.session.async_payment_succeeded"
            ? event.data.object.id
            : undefined,
      };
    },
  };
}
