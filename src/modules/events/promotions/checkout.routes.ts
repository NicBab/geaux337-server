import { Router, json, raw } from "express";
import { requireClerkSession } from "../../../middleware/require-clerk-session.js";
import { createPromotionCheckoutLimiter } from "../../../middleware/rate-limit-promotion-checkout.js";
import type { SessionVerifier } from "../../../platform/clerk.js";
import type { CheckoutService } from "./checkout.service.js";
import { checkoutControllers } from "./checkout.controller.js";

export function createCheckoutRoutes(
  service?: CheckoutService,
  verify?: SessionVerifier,
) {
  const router = Router();
  const controller = checkoutControllers(service);
  const session = requireClerkSession(verify);
  const limit = createPromotionCheckoutLimiter();
  const statusLimit = createPromotionCheckoutLimiter();
  router.post(
    "/webhooks/stripe/promotions",
    raw({ type: "application/json", limit: "256kb", inflate: false }),
    controller.webhook,
  );
  router.get(
    "/events/organizations/:organizationId/:id/promotion-checkout",
    session,
    statusLimit,
    controller.status,
  );
  router.post(
    "/events/organizations/:organizationId/:id/promotion-checkout",
    session,
    limit,
    json({ limit: "1kb" }),
    controller.start,
  );
  return router;
}
