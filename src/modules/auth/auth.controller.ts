import type { RequestHandler } from "express";
import type { AuthService } from "./auth.service.js";

export function syncIdentity(service: AuthService): RequestHandler {
  return async (req, res) => {
    if (!req.verifiedClerkUserId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    // No user-supplied identity, role, organization ID, or profile fields.
    const identity = await service.ensureIdentity(req.verifiedClerkUserId);
    res.status(200).json({ user: identity });
  };
}
