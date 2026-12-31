import type { RequestHandler } from "express";
import { OrganizationError } from "../../organizations/organizations.service.js";
import { CheckoutError, type CheckoutService } from "./checkout.service.js";
import { checkoutInput, checkoutParams } from "./checkout.schemas.js";

export function checkoutControllers(service?: CheckoutService) {
  const handle =
    (action: "start" | "status" | "webhook"): RequestHandler =>
    async (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      try {
        if (!service) {
          if (action === "status") {
            res.json({ enabled: false, sandbox: true, order: null });
            return;
          }
          throw new CheckoutError(
            503,
            "Stripe promotional checkout is not enabled",
          );
        }
        if (action === "webhook") {
          const signature = req.get("stripe-signature");
          if (!signature || !Buffer.isBuffer(req.body))
            throw new CheckoutError(400, "Invalid webhook");
          res.json(await service.webhook(req.body, signature));
          return;
        }
        const subject = req.verifiedClerkUserId;
        if (!subject) throw new CheckoutError(401, "Authentication required");
        const params = checkoutParams.safeParse(req.params);
        if (!params.success)
          throw new CheckoutError(400, "Invalid event or organization");
        const { organizationId, id } = params.data;
        if (action === "status") {
          res.json(await service.status(subject, organizationId, id));
          return;
        }
        const body = checkoutInput.safeParse(req.body);
        if (!body.success)
          throw new CheckoutError(400, "Invalid promotion plan");
        res.json(
          await service.start(subject, organizationId, id, body.data.plan),
        );
      } catch (error) {
        if (
          error instanceof CheckoutError ||
          error instanceof OrganizationError
        ) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        next(error);
      }
    };
  return {
    start: handle("start"),
    status: handle("status"),
    webhook: handle("webhook"),
  };
}
