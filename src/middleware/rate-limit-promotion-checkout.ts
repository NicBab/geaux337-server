import type { RequestHandler } from "express";

export function createPromotionCheckoutLimiter(): RequestHandler {
  const buckets = new Map<string, number>();
  let minute = -1;
  return (req, res, next) => {
    const current = Math.floor(Date.now() / 60000);
    if (minute !== current) {
      buckets.clear();
      minute = current;
    }
    const subject = req.verifiedClerkUserId;
    if (!subject) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const count = buckets.get(subject) ?? 0;
    if (count >= 6) {
      res
        .set("Retry-After", "60")
        .status(429)
        .json({ error: "Too many checkout requests. Try again in a minute." });
      return;
    }
    buckets.set(subject, count + 1);
    next();
  };
}
