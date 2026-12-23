import { Router } from "express";
import { staffControllers } from "./staff.controller.js";
import type { StaffService } from "./staff.service.js";

export function createStaffRoutes(service: StaffService) {
  const router = Router();
  const controllers = staffControllers(service);
  router.get("/invitations/me", controllers.mine);
  router.post("/invitations/:invitationId/accept", controllers.accept);
  router.get("/:id/staff", controllers.roster);
  router.post("/:id/invitations", controllers.invite);
  router.post("/:id/invitations/:invitationId/cancel", controllers.cancel);
  router.post("/:id/staff/:userId/revoke", controllers.revoke);
  return router;
}
