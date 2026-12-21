import { Router } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { clientControllers } from "./clients.controller.js";
import type { ClientService } from "./clients.service.js";

export function createClientRoutes(
  service: ClientService,
  verify?: SessionVerifier,
) {
  const router = Router();
  const controllers = clientControllers(service);
  router.use(requireClerkSession(verify));
  router.get("/admin", controllers.list);
  router.get("/admin/:id", controllers.detail);
  return router;
}
