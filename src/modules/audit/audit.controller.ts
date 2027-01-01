import type { RequestHandler } from "express";
import { auditQuery } from "./audit.schemas.js";
import { AuditError, type AuditService } from "./audit.service.js";
export function auditList(service: AuditService): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const query = auditQuery.safeParse(req.query);
      if (!query.success) throw new AuditError(400, "Invalid audit filters");
      if (!req.verifiedClerkUserId)
        throw new AuditError(401, "Authentication required");
      res.json(await service.list(req.verifiedClerkUserId, query.data));
    } catch (error) {
      if (error instanceof AuditError)
        res.status(error.status).json({ error: error.message });
      else next(error);
    }
  };
}
