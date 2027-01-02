import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type { CheckoutPlan } from "./checkout.schemas.js";
import type { EventPromotionCheckout } from "../../../generated/prisma/client.js";

type Scope = { organizationId: string; userId: string; eventId: string };
type Reserve = Scope & {
  plan: CheckoutPlan;
  amountCents: number;
  now: Date;
  expiresAt: Date;
};
const ownerWhere = (scope: Scope) => ({
  id: scope.eventId,
  organizationId: scope.organizationId,
  organization: {
    application: { status: "ACTIVE" as const },
    memberships: {
      some: { userId: scope.userId, role: "OWNER" as const, revokedAt: null },
    },
  },
});
const eligibleWhere = (now: Date, livemode: boolean) => ({
  status: "PUBLISHED" as const,
  endsAt: { gt: now },
  archiveAt: { gt: now },
  promotions: {
    none: {
      revokedAt: null,
      endsAt: { gt: now },
      ...(livemode ? { developmentOnly: false } : {}),
    },
  },
});
export function createCheckoutRepository(
  prisma: PrismaClient,
  livemode = false,
) {
  async function atomic<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await prisma.$transaction(work, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !["P2034", "P2002"].includes(error.code) ||
          attempt >= 3
        )
          throw error;
      }
    }
  }
  return {
    async reserve(input: Reserve) {
      return atomic(async (tx) => {
        const event = await tx.event.findFirst({
          where: {
            ...ownerWhere(input),
            ...eligibleWhere(input.now, livemode),
          },
          select: {
            id: true,
            endsAt: true,
            promotions: {
              ...(livemode ? { where: { developmentOnly: false } } : {}),
              orderBy: { eventVersion: "desc" },
              take: 1,
              select: { revokedAt: true },
            },
          },
        });
        if (!event || event.promotions[0]?.revokedAt) return null;
        // Do not create a second payable session. After a provider expiry event, retry is allowed.
        const review = await tx.eventPromotionCheckout.findFirst({
          where: { eventId: event.id, status: "REVIEW_REQUIRED", livemode },
          select: { id: true },
        });
        if (review) return null;
        const pending = await tx.eventPromotionCheckout.findUnique({
          where: {
            pendingEventId_livemode: { pendingEventId: event.id, livemode },
          },
        });
        if (pending) {
          if (
            pending.plan !== input.plan ||
            pending.buyerUserId !== input.userId
          )
            return null;
          return pending;
        }
        return tx.eventPromotionCheckout.create({
          data: {
            eventId: event.id,
            organizationId: input.organizationId,
            buyerUserId: input.userId,
            plan: input.plan,
            amountCents: input.amountCents,
            livemode,
            pendingEventId: event.id,
            expiresAt: input.expiresAt,
          },
        });
      });
    },
    async attachSession(orderId: string, sessionId: string) {
      return prisma.eventPromotionCheckout.updateMany({
        where: {
          id: orderId,
          livemode,
          status: "PENDING",
          OR: [{ stripeSessionId: null }, { stripeSessionId: sessionId }],
        },
        data: { stripeSessionId: sessionId },
      });
    },
    find(id: string) {
      return prisma.eventPromotionCheckout.findFirst({
        where: { id, livemode },
      });
    },
    async latest(scope: Scope) {
      const event = await prisma.event.findFirst({
        where: ownerWhere(scope),
        select: { id: true },
      });
      if (!event) return null;
      return {
        order: await prisma.eventPromotionCheckout.findFirst({
          where: {
            eventId: scope.eventId,
            organizationId: scope.organizationId,
            livemode,
          },
          orderBy: { createdAt: "desc" },
        }),
      };
    },
    async expire(order: EventPromotionCheckout, sessionId: string) {
      await prisma.eventPromotionCheckout.updateMany({
        where: {
          id: order.id,
          livemode,
          status: "PENDING",
          OR: [{ stripeSessionId: null }, { stripeSessionId: sessionId }],
        },
        data: {
          status: "EXPIRED",
          stripeSessionId: sessionId,
          pendingEventId: null,
        },
      });
    },
    fulfill(
      orderId: string,
      sessionId: string,
      paymentIntentId: string,
      now: Date,
      hours: number,
    ) {
      return atomic(async (tx) => {
        const order = await tx.eventPromotionCheckout.findFirst({
          where: { id: orderId, livemode },
        });
        if (!order || order.status !== "PENDING") return;
        if (order.stripeSessionId && order.stripeSessionId !== sessionId)
          throw new Error("Checkout identity mismatch");
        const event = await tx.event.findFirst({
          where: {
            ...ownerWhere({
              organizationId: order.organizationId,
              userId: order.buyerUserId,
              eventId: order.eventId,
            }),
            ...eligibleWhere(now, livemode),
          },
          select: {
            id: true,
            endsAt: true,
            version: true,
            promotions: {
              ...(livemode ? { where: { developmentOnly: false } } : {}),
              orderBy: { eventVersion: "desc" },
              take: 1,
              select: { revokedAt: true },
            },
          },
        });
        const end = event?.endsAt;
        const until = end
          ? new Date(Math.min(end.getTime(), now.getTime() + hours * 3600000))
          : null;
        const data = {
          pendingEventId: null,
          stripeSessionId: sessionId,
          stripePaymentIntentId: paymentIntentId,
          paidAt: now,
        };
        if (
          !event ||
          event.promotions[0]?.revokedAt ||
          !until ||
          until <= now
        ) {
          await tx.eventPromotionCheckout.update({
            where: { id: order.id },
            data: {
              ...data,
              status: "REVIEW_REQUIRED",
              reviewReason:
                "Event or organizer no longer eligible, promotion revoked, or another promotion is active",
            },
          });
          return;
        }
        const changed = await tx.event.updateMany({
          where: { id: event.id, version: event.version },
          data: { version: { increment: 1 } },
        });
        if (!changed.count)
          throw new Error("Event changed while fulfilling promotion");
        await tx.eventPromotion.create({
          data: {
            eventId: event.id,
            eventVersion: event.version + 1,
            plan: order.plan,
            startsAt: now,
            endsAt: until,
            grantedByUserId: order.buyerUserId,
            grantReason: livemode
              ? "Stripe live payment"
              : "Stripe sandbox payment",
            developmentOnly: !livemode,
            checkoutId: order.id,
          },
        });
        await tx.eventPromotionCheckout.update({
          where: { id: order.id },
          data: { ...data, status: "FULFILLED" },
        });
      });
    },
  };
}
export type CheckoutRepository = ReturnType<typeof createCheckoutRepository>;
