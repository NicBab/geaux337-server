import { Router, json } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import { createPromotionCheckoutLimiter } from "../../middleware/rate-limit-promotion-checkout.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { paymentControllers } from "./payments.controller.js";
import type { PaymentService } from "./payments.service.js";
export function createPaymentRoutes(
  service: PaymentService,
  verify?: SessionVerifier,
) {
  const router = Router(),
    c = paymentControllers(service),
    session = requireClerkSession(verify),
    limit = createPromotionCheckoutLimiter();
  router.get("/admin", session, c.admin);
  router.get("/mine", session, c.mine);
  router.post("/admin/:id/reconcile", session, limit, c.reconcile);
  router.post(
    "/admin/:id/refund",
    session,
    limit,
    json({ limit: "4kb" }),
    c.refund,
  );
  return router;
}
