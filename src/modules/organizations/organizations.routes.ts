import { createStaffRoutes } from "./staff/staff.routes.js";
import type { StaffService } from "./staff/staff.service.js";
import { Router, json } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { organizationControllers } from "./organizations.controller.js";
import type { OrganizationService } from "./organizations.service.js";

export function createOrganizationRoutes(
  service: OrganizationService,
  verify?: SessionVerifier,
  staff?: StaffService,
) {
  const router = Router();
  const controllers = organizationControllers(service);
  router.use(requireClerkSession(verify));
  router.use(json({ limit: "16kb" }));
  if (staff) router.use(createStaffRoutes(staff));
  router.get("/me", controllers.mine);
  router.get("/admin", controllers.adminList);
  router.get("/admin/:id", controllers.adminDetail);
  router.get("/:id", controllers.detail);
  router.patch("/:id", controllers.updateProfile);
  router.get("/:id/members", controllers.members);
  return router;
}
