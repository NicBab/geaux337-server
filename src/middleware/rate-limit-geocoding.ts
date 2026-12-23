import type { RequestHandler } from "express";

// Process-local development quota guard. A global budget caps upstream traffic
// even when multiple authenticated users search simultaneously.
export function createGeocodingLimiter(): RequestHandler {
  const buckets = new Map<string, number>();
  let minute = -1;
  let total = 0;
  return (req, res, next) => {
    const current = Math.floor(Date.now() / 60000);
    if (current !== minute) {
      minute = current;
      total = 0;
      buckets.clear();
    }
    const subject = req.verifiedClerkUserId;
    if (!subject) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const count = buckets.get(subject) ?? 0;
    if (count >= 30 || total >= 120) {
      res
        .set("Retry-After", "60")
        .status(429)
        .json({ error: "Too many address searches. Try again in a minute." });
      return;
    }
    buckets.set(subject, count + 1);
    total++;
    next();
  };
}
