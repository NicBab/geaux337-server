import { Router } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { syncIdentity } from "./auth.controller.js";
import type { AuthService } from "./auth.service.js";

export function createAuthRoutes(
  service: AuthService,
  verify: SessionVerifier | undefined,
): Router {
  const router = Router();
  router.post("/session", requireClerkSession(verify), syncIdentity(service));
  return router;
}
