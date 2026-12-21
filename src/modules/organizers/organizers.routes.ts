import { Router, json } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { organizerControllers } from "./organizers.controller.js";
import type { OrganizerService } from "./organizers.service.js";

export function createOrganizerRoutes(
  service: OrganizerService,
  verify?: SessionVerifier,
) {
  const router = Router();
  const controllers = organizerControllers(service);
  router.use(requireClerkSession(verify));
  router.use(json({ limit: "16kb" }));
  router.get("/access", controllers.access);
  router.post("/apply", controllers.apply);
  router.post("/activate", controllers.activate);
  router.post("/resend", controllers.resend);
  router.get("/admin", controllers.list);
  router.get("/admin/:id", controllers.detail);
  router.post("/admin/:id/approve", controllers.approve);
  router.post("/admin/:id/reject", controllers.reject);
  return router;
}
