import type { StripePayments } from "../../platform/stripe-payments.js";
import type { CheckoutService } from "../events/promotions/checkout.service.js";
import type { OrganizationService } from "../organizations/organizations.service.js";
import type { PaymentRepository } from "./payments.repository.js";
import type { PaymentQuery } from "./payments.schemas.js";
import type { AuditService } from "../audit/audit.service.js";
type Order = NonNullable<Awaited<ReturnType<PaymentRepository["find"]>>>;
export class PaymentError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const requestKey = (id: string) => "geaux337-full-refund-" + id;
function view(row: Order, admin: boolean) {
  return {
    id: row.id,
    eventId: row.eventId,
    event: row.event.title,
    organization: row.organization.name,
    organizationId: row.organizationId,
    plan: row.plan,
    status: row.status,
    amountCents: row.amountCents,
    currency: row.currency,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
    refundedCents: row.refundedCents,
    pendingRefundCents: row.pendingRefundCents,
    disputed: row.disputed,
    reconciledAt: row.reconciledAt,
    receiptUrl: row.receiptUrl,
    promotion: row.promotion,
    refundStatus: row.refundStatus,
    ...(admin
      ? {
          reviewReason: row.reviewReason,
          feeCents: row.feeCents,
          stripePaymentIntentId: row.stripePaymentIntentId,
          stripeSessionId: row.stripeSessionId,
          stripeRefundId: row.stripeRefundId,
          refundReason: row.refundReason,
          refundRequestedAt: row.refundRequestedAt,
        }
      : {}),
  };
}
export function createPaymentService(options: {
  repository: PaymentRepository;
  organizations: OrganizationService;
  admins: readonly string[];
  audit: AuditService;
  stripe?: StripePayments;
  checkout?: CheckoutService;
  livemode?: boolean;
  clock?: () => Date;
}) {
  const { repository, organizations, admins, audit, stripe, checkout } =
    options;
  const livemode = options.livemode ?? false;
  const clock = options.clock ?? (() => new Date());
  function admin(subject: string) {
    if (!admins.includes(subject))
      throw new PaymentError(403, "Platform administrator access required");
  }
  async function find(id: string) {
    const row = await repository.find(id);
    if (!row || row.livemode !== livemode)
      throw new PaymentError(404, "Payment not found");
    return row;
  }
  async function sync(row: Order, actor: string) {
    if (!stripe)
      throw new PaymentError(
        503,
        "Stripe payment administration is not configured",
      );
    if (!row.stripePaymentIntentId || !row.paidAt) return row;
    const observedAt = clock();
    const snapshot = await stripe.retrieve(
      row.stripePaymentIntentId,
      requestKey(row.id),
    );
    if (
      snapshot.id !== row.stripePaymentIntentId ||
      snapshot.livemode !== livemode ||
      snapshot.currency !== row.currency ||
      snapshot.amountCents !== row.amountCents ||
      !Number.isSafeInteger(snapshot.refundedCents) ||
      !Number.isSafeInteger(snapshot.pendingRefundCents) ||
      snapshot.refundedCents < 0 ||
      snapshot.pendingRefundCents < 0 ||
      snapshot.refundedCents + snapshot.pendingRefundCents > row.amountCents
    )
      throw new PaymentError(409, "Stripe payment verification mismatch");
    await repository.apply(row, snapshot, observedAt, actor);
    return find(row.id);
  }
  async function reconcile(id: string, actor: string) {
    let row = await find(id);
    if (row.status === "PENDING" && row.stripeSessionId) {
      if (!checkout)
        throw new PaymentError(503, "Stripe checkout is not configured");
      await checkout.reconcileOrder(id);
      row = await find(id);
    }
    return sync(row, actor);
  }
  return {
    async list(subject: string, q: PaymentQuery, isAdmin: boolean) {
      let ids: string[] | undefined;
      if (isAdmin) admin(subject);
      else {
        const mine = await organizations.mine(subject);
        ids = mine.organizations
          .filter((o) => o.role === "OWNER")
          .map((o) => o.id);
        if (q.organizationId)
          await organizations.authorize(
            subject,
            q.organizationId,
            "sales:read",
          );
        if (q.export === "true")
          throw new PaymentError(403, "Administrator export only");
      }
      const result = await repository.list(q, ids, isAdmin);
      if (q.export === "true" && result.total > 5000)
        throw new PaymentError(
          400,
          "Export exceeds 5,000 payments. Narrow the filters.",
        );
      const total = result.summary._sum;
      return {
        records: result.records.map((r) => view(r, isAdmin)),
        total: result.total,
        page: q.page,
        pageSize: 25,
        sandbox: !livemode,
        providerEnabled: !!stripe,
        ...(isAdmin
          ? {
              metrics: {
                grossCents: total.amountCents ?? 0,
                paidCount: result.summary._count,
                refundedCents: total.refundedCents ?? 0,
                pendingRefundCents: total.pendingRefundCents ?? 0,
                feeCents: result.missingFees ? null : (total.feeCents ?? 0),
                netCents: result.missingFees
                  ? null
                  : (total.amountCents ?? 0) -
                    (total.refundedCents ?? 0) -
                    (total.feeCents ?? 0),
                unreconciledFees: result.missingFees,
                plans: result.plans.map((p) => ({
                  plan: p.plan,
                  grossCents: p._sum?.amountCents ?? 0,
                  refundedCents: p._sum?.refundedCents ?? 0,
                  count: p._count,
                })),
              },
            }
          : {}),
      };
    },
    async reconcile(subject: string, id: string) {
      admin(subject);
      const row = await reconcile(id, subject);
      await audit.append({
        actor: subject,
        action: "Manual payment reconciliation",
        resource: id,
        domain: "payments",
        outcome: "success",
        detail: row.paidAt
          ? "Verified against stored Stripe references"
          : "No paid Stripe transaction recorded",
      });
      return { payment: view(row, true) };
    },
    async byIntent(intent: string) {
      const row = await repository.byIntent(intent);
      if (row && row.livemode === livemode) await sync(row, "stripe:webhook");
    },
    async refund(subject: string, id: string, reason: string) {
      admin(subject);
      if (!stripe)
        throw new PaymentError(503, "Stripe refunds are not configured");
      const row = await reconcile(id, subject);
      if (row.refundedCents === row.amountCents)
        return { payment: view(row, true) };
      if (
        !row.stripePaymentIntentId ||
        !row.paidAt ||
        row.disputed ||
        row.pendingRefundCents
      )
        throw new PaymentError(
          409,
          "Payment is unpaid, disputed, or has a pending refund",
        );
      if (row.stripeRefundId)
        throw new PaymentError(
          409,
          "A refund already exists. Reconcile or review it in Stripe.",
        );
      const reserved = await repository.reserveRefund(
        id,
        subject,
        reason,
        clock(),
      );
      if (
        !reserved ||
        !reserved.refundRequestedAt ||
        !reserved.refundAmountCents ||
        !reserved.stripePaymentIntentId
      )
        throw new PaymentError(409, "Payment is not refundable");
      if (
        reserved.stripeRefundId ||
        reserved.refundAmountCents !== row.amountCents - row.refundedCents ||
        clock().getTime() - reserved.refundRequestedAt.getTime() > 20 * 3600000
      )
        throw new PaymentError(
          409,
          "Refund requires review in Stripe before another attempt",
        );
      try {
        const response = await stripe.refund({
          intentId: reserved.stripePaymentIntentId,
          amountCents: reserved.refundAmountCents,
          requestKey: requestKey(id),
        });
        await repository.refundResult(id, subject, response);
        return { payment: view(await sync(await find(id), subject), true) };
      } catch {
        await audit.append({
          actor: subject,
          action: "Refund verification incomplete",
          resource: id,
          domain: "payments",
          outcome: "error",
          detail: "Refund may have been submitted; reconcile before retrying",
        });
        throw new PaymentError(
          503,
          "Refund outcome uncertain. Reconcile this payment before retrying.",
        );
      }
    },
  };
}
export type PaymentService = ReturnType<typeof createPaymentService>;
