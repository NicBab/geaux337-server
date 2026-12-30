import { Router, json } from "express";
import { requireClerkSession } from "../../../middleware/require-clerk-session.js";
import { createEventImportLimiter } from "../../../middleware/rate-limit-event-imports.js";
import type { SessionVerifier } from "../../../platform/clerk.js";
import type { ClaimService } from "./claims.service.js";
import { claimControllers } from "./claims.controller.js";

export function createClaimRoutes(
  service: ClaimService,
  verify?: SessionVerifier,
) {
  const router = Router();
  const c = claimControllers(service);
  router.use(requireClerkSession(verify));
  router.use(json({ limit: "16kb", inflate: false }));
  const mutationLimit = createEventImportLimiter();
  router.post("/", mutationLimit, c.submit);
  router.get("/mine", c.mine);
  router.post("/finalize", mutationLimit, c.finalize);
  router.get("/venues", c.venues);
  router.get("/venues/:id/events", c.candidates);
  router.post("/bulk", mutationLimit, c.bulk);
  router.get("/admin", c.adminList);
  router.post("/admin/:id/review", mutationLimit, c.review);
  return router;
}
