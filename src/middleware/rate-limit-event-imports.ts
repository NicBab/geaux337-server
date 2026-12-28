import type { RequestHandler } from "express";

// Single-process quota protection. The server still independently authorizes
// platform-admin access before any provider request or storage operation.
export function createEventImportLimiter(): RequestHandler {
  const buckets = new Map<string, number>();
  let minute = -1;
  return (req, res, next) => {
    const current = Math.floor(Date.now() / 60000);
    if (current !== minute) {
      minute = current;
      buckets.clear();
    }
    const subject = req.verifiedClerkUserId;
    if (!subject) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const count = buckets.get(subject) ?? 0;
    if (count >= 12) {
      res
        .set("Retry-After", "60")
        .status(429)
        .json({ error: "Too many import requests. Try again in a minute." });
      return;
    }
    buckets.set(subject, count + 1);
    next();
  };
}
