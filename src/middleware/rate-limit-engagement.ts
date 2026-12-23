import type { RequestHandler } from "express";

// Best-effort bounded, per-process IP rate limit for non-financial telemetry.
// Express's configured trusted-peer IP is used, never raw forwarded headers.
export function createEngagementLimiter(): RequestHandler {
  const buckets = new Map<string, number>();
  let window = -1;
  return (req, res, next) => {
    const current = Math.floor(Date.now() / 60000);
    if (current !== window) {
      window = current;
      buckets.clear();
    }
    const key = req.ip ?? "unknown";
    const bucket = buckets.get(key);
    if (
      (bucket ?? 0) >= 120 ||
      (bucket === undefined && buckets.size >= 20000)
    ) {
      res
        .set("Retry-After", "60")
        .status(429)
        .json({ error: "Too many activity requests" });
      return;
    }
    buckets.set(key, (bucket ?? 0) + 1);
    next();
  };
}
