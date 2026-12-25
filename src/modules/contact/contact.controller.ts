import type { RequestHandler } from "express";
import { contactSchema } from "./contact.schemas.js";
import type { ContactService } from "./contact.service.js";

export function contactController(service: ContactService): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Please complete all contact fields correctly." });
      return;
    }
    try {
      const accepted = await service.submit(parsed.data);
      if (!accepted) {
        res.status(503).json({
          error:
            "Message delivery is unavailable. Please try again or email contact@geaux337.com.",
        });
        return;
      }
      // Provider accepted the request; not a claim that it reached the inbox.
      res.status(202).json({ accepted: true });
    } catch (error) {
      next(error);
    }
  };
}
