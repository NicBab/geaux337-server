import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { VerifiedPayment } from "../../platform/stripe-payments.js";
import type { PaymentQuery } from "./payments.schemas.js";

const include = {
  event: { select: { title: true } },
  organization: { select: { name: true } },
  promotion: { select: { startsAt: true, endsAt: true, revokedAt: true } },
} as const satisfies Prisma.EventPromotionCheckoutInclude;
type Order = Prisma.EventPromotionCheckoutGetPayload<{
  include: typeof include;
}>;
function paymentWhere(
  q: PaymentQuery,
  organizationIds?: string[],
  livemode = false,
): Prisma.EventPromotionCheckoutWhereInput {
  const and: Prisma.EventPromotionCheckoutWhereInput[] = [];
  if (organizationIds) and.push({ organizationId: { in: organizationIds } });
  if (q.organizationId) and.push({ organizationId: q.organizationId });
  if (q.from || q.to)
    and.push({
      createdAt: {
        ...(q.from ? { gte: new Date(q.from) } : {}),
        ...(q.to ? { lt: new Date(new Date(q.to).getTime() + 86400000) } : {}),
      },
    });
  if (q.plan !== "all") and.push({ plan: q.plan });
  if (q.status === "DISPUTED") and.push({ disputed: true });
  if (q.status === "REFUND_PENDING")
    and.push({
      OR: [
        { pendingRefundCents: { gt: 0 } },
        {
          refundStatus: {
            in: ["REQUESTED", "pending", "requires_action", "unknown"],
          },
        },
      ],
    });
  if (["PENDING", "FULFILLED", "EXPIRED", "REVIEW_REQUIRED"].includes(q.status))
    and.push({
      status: q.status as
        "PENDING" | "FULFILLED" | "EXPIRED" | "REVIEW_REQUIRED",
    });
  if (q.search)
    and.push({
      OR: [
        { event: { title: { contains: q.search, mode: "insensitive" } } },
        { organization: { name: { contains: q.search, mode: "insensitive" } } },
        { stripePaymentIntentId: { contains: q.search, mode: "insensitive" } },
        { stripeSessionId: { contains: q.search, mode: "insensitive" } },
      ],
    });
  return { AND: and, livemode };
}
export function createPaymentRepository(
  prisma: PrismaClient,
  livemode = false,
) {
  const amount = prisma.eventPromotionCheckout.fields.amountCents;
  function where(q: PaymentQuery, ids?: string[]) {
    const base = paymentWhere(
      {
        ...q,
        status:
          q.status === "REFUNDED" || q.status === "PARTIAL" ? "all" : q.status,
      },
      ids,
      livemode,
    );
    const notPending: Prisma.EventPromotionCheckoutWhereInput = {
      pendingRefundCents: 0,
      OR: [
        { refundStatus: null },
        {
          refundStatus: {
            notIn: ["REQUESTED", "pending", "requires_action", "unknown"],
          },
        },
      ],
    };
    if (q.status === "REFUNDED")
      return {
        AND: [
          base,
          {
            disputed: false,
            paidAt: { not: null },
            refundedCents: { equals: amount },
          },
        ],
      };
    if (q.status === "PARTIAL")
      return {
        AND: [
          base,
          notPending,
          { disputed: false, refundedCents: { gt: 0, lt: amount } },
        ],
      };
    if (q.status === "REFUND_PENDING")
      return {
        AND: [base, { disputed: false, refundedCents: { lt: amount } }],
      };
    if (
      ["FULFILLED", "PENDING", "EXPIRED", "REVIEW_REQUIRED"].includes(q.status)
    )
      return { AND: [base, notPending, { disputed: false, refundedCents: 0 }] };
    return base;
  }
  async function atomic<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await prisma.$transaction(work, {
          isolationLevel: "Serializable",
        });
      } catch (e) {
        if (
          !(e instanceof Prisma.PrismaClientKnownRequestError) ||
          e.code !== "P2034" ||
          i >= 3
        )
          throw e;
      }
    }
  }
  return {
    find: (id: string) =>
      prisma.eventPromotionCheckout.findFirst({
        where: { id, livemode },
        include,
      }),
    byIntent: (id: string) =>
      prisma.eventPromotionCheckout.findFirst({
        where: { stripePaymentIntentId: id, livemode },
        include,
      }),
    async list(q: PaymentQuery, ids?: string[], admin = false) {
      const filter = where(q, ids);
      const orderBy: Prisma.EventPromotionCheckoutOrderByWithRelationInput =
        q.sort === "event"
          ? { event: { title: q.direction } }
          : q.sort === "organization"
            ? { organization: { name: q.direction } }
            : { [q.sort]: q.direction };
      const paid = { AND: [filter, { paidAt: { not: null } }] };
      const [records, total, summary, missingFees, plans] =
        await prisma.$transaction([
          prisma.eventPromotionCheckout.findMany({
            where: filter,
            include,
            orderBy: [orderBy, { id: "desc" }],
            skip: q.export === "true" ? 0 : (q.page - 1) * 25,
            take: q.export === "true" ? 5001 : 25,
          }),
          prisma.eventPromotionCheckout.count({ where: filter }),
          prisma.eventPromotionCheckout.aggregate({
            where: paid,
            _sum: {
              amountCents: true,
              feeCents: true,
              refundedCents: true,
              pendingRefundCents: true,
            },
            _count: true,
          }),
          prisma.eventPromotionCheckout.count({
            where: { AND: [paid, { feeCents: null }] },
          }),
          prisma.eventPromotionCheckout.groupBy({
            by: ["plan"],
            orderBy: { plan: "asc" },
            where: paid,
            _sum: { amountCents: true, refundedCents: true },
            _count: true,
          }),
        ]);
      return { records, total, summary, missingFees, plans, admin };
    },
    async apply(
      order: Order,
      snapshot: VerifiedPayment,
      observedAt: Date,
      actor: string,
    ) {
      return atomic(async (tx) => {
        const now = await tx.eventPromotionCheckout.findUniqueOrThrow({
          where: { id: order.id },
        });
        if (now.livemode !== livemode || snapshot.livemode !== livemode)
          throw new Error("Payment mode mismatch");
        if (now.reconciledAt && now.reconciledAt >= observedAt) return;
        const changed =
          now.refundedCents !== snapshot.refundedCents ||
          now.pendingRefundCents !== snapshot.pendingRefundCents ||
          now.disputed !== snapshot.disputed ||
          now.feeCents !== snapshot.feeCents ||
          now.reconciledAt === null;
        await tx.eventPromotionCheckout.update({
          where: { id: order.id },
          data: {
            feeCents: snapshot.feeCents,
            refundedCents: snapshot.refundedCents,
            pendingRefundCents: snapshot.pendingRefundCents,
            disputed: snapshot.disputed,
            receiptUrl: snapshot.receiptUrl,
            reconciledAt: observedAt,
            ...(snapshot.requestRefund
              ? {
                  stripeRefundId: snapshot.requestRefund.id,
                  refundStatus: snapshot.requestRefund.status,
                }
              : {}),
          },
        });
        if (snapshot.refundedCents === order.amountCents) {
          const revoked = await tx.eventPromotion.updateMany({
            where: { checkoutId: order.id, revokedAt: null },
            data: {
              revokedAt: observedAt,
              revocationReason: "Fully refunded through Stripe",
            },
          });
          if (revoked.count)
            await tx.event.update({
              where: { id: order.eventId },
              data: { version: { increment: 1 } },
            });
        }
        if (changed)
          await tx.platformAuditEntry.create({
            data: {
              actor,
              action: "Payment reconciled",
              resource: order.id,
              domain: "payments",
              outcome: "success",
              detail: `Confirmed refund cents: ${snapshot.refundedCents}; pending: ${snapshot.pendingRefundCents}; dispute: ${snapshot.disputed}`,
            },
          });
      });
    },
    async reserveRefund(
      id: string,
      subject: string,
      reason: string,
      now: Date,
    ) {
      return atomic(async (tx) => {
        const order = await tx.eventPromotionCheckout.findUniqueOrThrow({
          where: { id },
        });
        if (order.livemode !== livemode)
          throw new Error("Payment mode mismatch");
        if (order.refundRequestedAt) return order;
        const remaining = order.amountCents - order.refundedCents;
        if (
          !order.paidAt ||
          !order.stripePaymentIntentId ||
          !order.reconciledAt ||
          order.disputed ||
          order.pendingRefundCents ||
          remaining <= 0
        )
          return null;
        const saved = await tx.eventPromotionCheckout.update({
          where: { id },
          data: {
            refundRequestedAt: now,
            refundRequestedBy: subject,
            refundReason: reason,
            refundAmountCents: remaining,
            refundStatus: "REQUESTED",
          },
        });
        await tx.platformAuditEntry.create({
          data: {
            actor: subject,
            action: "Refund requested",
            resource: id,
            domain: "payments",
            outcome: "success",
            detail: `Amount cents: ${remaining}; reason: ${reason}`,
          },
        });
        return saved;
      });
    },
    async refundResult(
      id: string,
      subject: string,
      result: { id: string; status: string },
    ) {
      return atomic(async (tx) => {
        const order = await tx.eventPromotionCheckout.findUniqueOrThrow({
          where: { id },
        });
        if (order.livemode !== livemode)
          throw new Error("Payment mode mismatch");
        if (
          order.stripeRefundId === result.id &&
          order.refundStatus === result.status
        )
          return;
        // A webhook may have already observed a newer terminal result.
        if (order.livemode !== livemode)
          throw new Error("Payment mode mismatch");
        if (
          order.stripeRefundId === result.id &&
          ["succeeded", "failed", "canceled"].includes(order.refundStatus ?? "")
        )
          return;
        await tx.eventPromotionCheckout.update({
          where: { id },
          data: { stripeRefundId: result.id, refundStatus: result.status },
        });
        await tx.platformAuditEntry.create({
          data: {
            actor: subject,
            action: "Stripe refund response",
            resource: id,
            domain: "payments",
            outcome:
              result.status === "failed" || result.status === "canceled"
                ? "error"
                : "success",
            detail: "Provider refund status: " + result.status,
          },
        });
      });
    },
  };
}
export type PaymentRepository = ReturnType<typeof createPaymentRepository>;
