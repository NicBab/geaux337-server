import type { RequestHandler } from "express";
import { z } from "zod";
import { OrganizationError } from "../organizations/organizations.service.js";
import { CheckoutError } from "../events/promotions/checkout.service.js";
import { PaymentError, type PaymentService } from "./payments.service.js";
import { paymentQuery, refundInput } from "./payments.schemas.js";
export function paymentControllers(service: PaymentService) {
  const handle =
    (action: "admin" | "mine" | "reconcile" | "refund"): RequestHandler =>
    async (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      try {
        const subject = req.verifiedClerkUserId;
        if (!subject) throw new PaymentError(401, "Authentication required");
        if (action === "admin" || action === "mine") {
          const q = paymentQuery.safeParse(req.query);
          if (!q.success)
            throw new PaymentError(400, "Invalid payment filters");
          res.json(await service.list(subject, q.data, action === "admin"));
          return;
        }
        const id = z.uuid().safeParse(req.params.id);
        if (!id.success) throw new PaymentError(400, "Invalid payment ID");
        if (action === "reconcile") {
          res.json(await service.reconcile(subject, id.data));
          return;
        }
        const body = refundInput.safeParse(req.body);
        if (!body.success)
          throw new PaymentError(
            400,
            "Refund confirmation and reason required",
          );
        res.json(await service.refund(subject, id.data, body.data.reason));
      } catch (error) {
        if (
          error instanceof PaymentError ||
          error instanceof OrganizationError ||
          error instanceof CheckoutError
        ) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        next(error);
      }
    };
  return {
    admin: handle("admin"),
    mine: handle("mine"),
    reconcile: handle("reconcile"),
    refund: handle("refund"),
  };
}
