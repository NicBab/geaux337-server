import { z } from "zod";

export const checkoutParams = z.object({
  organizationId: z.uuid(),
  id: z.uuid(),
});
export const checkoutInput = z
  .object({
    plan: z.enum(["CATEGORY_1D", "CATEGORY_3D", "CATEGORY_7D", "HOMEPAGE_1D"]),
  })
  .strict();
export type CheckoutPlan = z.infer<typeof checkoutInput>["plan"];
