import type { RequestHandler } from "express";
import type { SessionVerifier } from "../platform/clerk.js";

declare module "express-serve-static-core" {
  interface Request {
    verifiedClerkUserId?: string;
  }
}

export function requireClerkSession(
  verify: SessionVerifier | undefined,
): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!verify) {
      res.status(503).json({ error: "Authentication is not configured" });
      return;
    }
    const header = req.get("authorization");
    const token = header?.match(
      /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i,
    )?.[1];
    if (!token || token.length > 16384) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      const subject = await verify(token);
      if (!subject) {
        res.status(401).json({ error: "Invalid or expired session" });
        return;
      }
      req.verifiedClerkUserId = subject;
      next();
    } catch {
      res.status(503).json({ error: "Authentication temporarily unavailable" });
    }
  };
}
