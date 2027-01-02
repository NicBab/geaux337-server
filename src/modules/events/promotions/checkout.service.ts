import type { StripeCheckout } from "../../../platform/stripe.js";
import type { OrganizationService } from "../../organizations/organizations.service.js";
import type { CheckoutRepository } from "./checkout.repository.js";
import type { CheckoutPlan } from "./checkout.schemas.js";

export class CheckoutError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const plans: Record<
  CheckoutPlan,
  { label: string; cents: number; hours: number }
> = {
  CATEGORY_1D: { label: "Category priority · 24 hours", cents: 999, hours: 24 },
  CATEGORY_3D: { label: "Category priority · 3 days", cents: 2499, hours: 72 },
  CATEGORY_7D: { label: "Category priority · 7 days", cents: 4999, hours: 168 },
  HOMEPAGE_1D: {
    label: "Homepage featured · 24 hours",
    cents: 1999,
    hours: 24,
  },
};
export function createCheckoutService(options: {
  repository: CheckoutRepository;
  organizations: OrganizationService;
  stripe: StripeCheckout;
  livemode?: boolean;
  clock?: () => Date;
  onPaymentChanged?: (intentId: string) => Promise<void>;
}) {
  const { repository, organizations, stripe } = options;
  const livemode = options.livemode ?? false;
  const clock = options.clock ?? (() => new Date());
  async function scope(
    subject: string,
    organizationId: string,
    eventId: string,
  ) {
    const access = await organizations.authorize(
      subject,
      organizationId,
      "events:manage",
    );
    if (access.role !== "OWNER")
      throw new CheckoutError(403, "Organizer ownership required");
    return { organizationId, eventId, userId: access.userId };
  }
  async function reconcile(sessionId: string) {
    const session = await stripe.retrieve(sessionId);
    const id = session.metadata?.promotionCheckoutId;
    if (!id) return; // Unrelated Stripe checkout.
    const order = await repository.find(id);
    if (!order) throw new CheckoutError(409, "Unknown promotion checkout");
    if (
      session.livemode !== livemode ||
      order.livemode !== livemode ||
      session.mode !== "payment" ||
      session.client_reference_id !== id ||
      session.amount_total !== order.amountCents ||
      session.currency !== order.currency ||
      (order.stripeSessionId && order.stripeSessionId !== session.id)
    )
      throw new CheckoutError(409, "Payment verification mismatch");
    if (session.status === "expired" && session.payment_status === "unpaid") {
      await repository.expire(order, session.id);
    } else if (
      session.status === "complete" &&
      session.payment_status === "paid"
    ) {
      const intent =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      if (!intent || order.plan === "STANDARD")
        throw new CheckoutError(409, "Invalid promotion payment");
      await repository.fulfill(
        order.id,
        session.id,
        intent,
        clock(),
        plans[order.plan].hours,
      );
      return intent;
    }
    return undefined;
  }
  return {
    async reconcileOrder(id: string) {
      const order = await repository.find(id);
      if (order?.stripeSessionId) await reconcile(order.stripeSessionId);
    },
    async start(
      subject: string,
      organizationId: string,
      eventId: string,
      plan: CheckoutPlan,
    ) {
      const identity = await scope(subject, organizationId, eventId);
      const chosen = plans[plan];
      const now = clock();
      const previous = await repository.latest(identity);
      if (previous?.order?.status === "REVIEW_REQUIRED")
        throw new CheckoutError(
          409,
          "Previous payment requires support review",
        );
      if (
        previous?.order?.status === "PENDING" &&
        previous.order.stripeSessionId
      ) {
        try {
          await reconcile(previous.order.stripeSessionId);
        } catch {
          throw new CheckoutError(
            503,
            "Previous checkout verification unavailable. Retry later.",
          );
        }
      }
      const order = await repository.reserve({
        ...identity,
        plan,
        amountCents: chosen.cents,
        now,
        expiresAt: new Date(now.getTime() + 3600000),
      });
      if (!order)
        throw new CheckoutError(
          409,
          "Event is not eligible, a promotion was revoked or is active, or another checkout is pending",
        );
      if (order.expiresAt <= now)
        throw new CheckoutError(
          409,
          "Previous checkout is awaiting verification. Contact support if it does not clear.",
        );
      let session;
      try {
        session = order.stripeSessionId
          ? await stripe.retrieve(order.stripeSessionId)
          : await stripe.create({
              orderId: order.id,
              label: chosen.label,
              amountCents: order.amountCents,
              eventId,
              expiresAt: order.expiresAt,
            });
      } catch {
        throw new CheckoutError(
          503,
          "Stripe checkout temporarily unavailable. Retry the same plan.",
        );
      }
      if (
        session.livemode !== livemode ||
        order.livemode !== livemode ||
        session.mode !== "payment" ||
        session.metadata?.promotionCheckoutId !== order.id ||
        session.amount_total !== order.amountCents ||
        session.currency !== order.currency ||
        session.client_reference_id !== order.id
      )
        throw new CheckoutError(409, "Unexpected Stripe checkout response");
      if (session.status !== "open" || !session.url) {
        await reconcile(session.id);
        throw new CheckoutError(
          409,
          "Checkout is no longer open. Refresh the event.",
        );
      }
      const url = new URL(session.url);
      if (url.origin !== "https://checkout.stripe.com")
        throw new CheckoutError(503, "Invalid checkout destination");
      const attached = await repository.attachSession(order.id, session.id);
      if (!attached.count)
        throw new CheckoutError(409, "Checkout changed. Refresh the event.");
      return { url: url.href };
    },
    async status(subject: string, organizationId: string, eventId: string) {
      const identity = await scope(subject, organizationId, eventId);
      const result = await repository.latest(identity);
      if (!result) throw new CheckoutError(404, "Event not found");
      let order = result.order;
      let reconciled = false;
      // A signed return URL alone is not proof of payment. Recover missed
      // or delayed webhook deliveries by retrieving the saved session from Stripe.
      if (order?.status === "PENDING" && order.stripeSessionId) {
        try {
          await reconcile(order.stripeSessionId);
          const current = await repository.find(order.id);
          reconciled = current?.status === "FULFILLED";
          order = current ?? order;
        } catch {
          // A temporary provider outage must not make the order disappear
          // or allow another charge. Keep the pending state for a later retry.
        }
      }
      return {
        enabled: true,
        reconciled,
        sandbox: !livemode,
        order: order
          ? {
              plan: order.plan,
              status: order.status,
              amountCents: order.amountCents,
              expiresAt: order.expiresAt,
              paidAt: order.paidAt,
            }
          : null,
      };
    },
    async webhook(body: Buffer, signature: string) {
      let event;
      try {
        event = stripe.verify(body, signature);
      } catch {
        throw new CheckoutError(400, "Invalid Stripe signature");
      }
      if (event.livemode !== livemode)
        throw new CheckoutError(400, "Stripe event mode mismatch");
      if (event.sessionId) {
        const intent = await reconcile(event.sessionId);
        if (intent) await options.onPaymentChanged?.(intent);
      }
      if (event.paymentIntentId)
        await options.onPaymentChanged?.(event.paymentIntentId);
      return { received: true };
    },
  };
}
export type CheckoutService = ReturnType<typeof createCheckoutService>;
