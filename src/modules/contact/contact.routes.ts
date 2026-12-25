import {
  Router,
  json,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import { createContactLimiter } from "../../middleware/rate-limit-contact.js";
import { contactController } from "./contact.controller.js";
import type { ContactService } from "./contact.service.js";

const invalidBody: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof SyntaxError) {
    res.status(400).json({ error: "Invalid message." });
    return;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 413
  ) {
    res.status(413).json({ error: "Your message is too large." });
    return;
  }
  next(error);
};

export function createContactRoutes(
  service: ContactService,
  allowedOrigins: string[],
) {
  const router = Router();
  const verifyOrigin: RequestHandler = (req, res, next) => {
    // Browser submissions must come from an approved Geaux337 origin.
    if (!req.headers.origin || !allowedOrigins.includes(req.headers.origin)) {
      res.status(403).json({ error: "Unapproved contact origin." });
      return;
    }
    if (!req.is("application/json")) {
      res.status(415).json({ error: "JSON required." });
      return;
    }
    next();
  };
  router.post(
    "/",
    verifyOrigin,
    createContactLimiter(),
    json({ limit: "16kb" }),
    contactController(service),
    invalidBody,
  );
  return router;
}
