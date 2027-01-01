import { z } from "zod";
const day = z.iso.date();
export const paymentQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    search: z.string().trim().max(200).default(""),
    from: day.optional(),
    to: day.optional(),
    status: z
      .enum([
        "all",
        "PENDING",
        "FULFILLED",
        "EXPIRED",
        "REVIEW_REQUIRED",
        "REFUNDED",
        "PARTIAL",
        "DISPUTED",
        "REFUND_PENDING",
      ])
      .default("all"),
    plan: z
      .enum(["all", "CATEGORY_1D", "CATEGORY_3D", "CATEGORY_7D", "HOMEPAGE_1D"])
      .default("all"),
    organizationId: z.uuid().optional(),
    sort: z
      .enum([
        "createdAt",
        "amountCents",
        "event",
        "organization",
        "status",
        "plan",
        "refundedCents",
      ])
      .default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
    export: z.enum(["true", "false"]).default("false"),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, "Invalid date range");
export const refundInput = z
  .object({
    reason: z.string().trim().min(5).max(500),
    confirm: z.literal(true),
  })
  .strict();
export type PaymentQuery = z.infer<typeof paymentQuery>;
