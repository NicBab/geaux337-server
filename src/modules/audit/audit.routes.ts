import { Router } from "express";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { auditList } from "./audit.controller.js";
import type { AuditService } from "./audit.service.js";
export function createAuditRoutes(
  service: AuditService,
  verify?: SessionVerifier,
) {
  return Router().get(
    "/admin",
    requireClerkSession(verify),
    auditList(service),
  );
}
