import type { RequestHandler } from "express";

// Bounded process-local quota; deliberately use Express's address without
// enabling trust proxy or trusting arbitrary client forwarding headers.
export function createContactLimiter(
  now: () => number = Date.now,
): RequestHandler {
  const windowMs = 10 * 60 * 1000;
  let windowStart = now();
  let total = 0;
  const addresses = new Map<string, number>();
  return (req, res, next) => {
    const elapsed = now() - windowStart;
    if (elapsed >= windowMs) {
      windowStart = now();
      total = 0;
      addresses.clear();
    }
    const address = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const count = addresses.get(address) ?? 0;
    if (count >= 5 || total >= 50) {
      res.set(
        "Retry-After",
        String(
          Math.max(1, Math.ceil((windowMs - (now() - windowStart)) / 1000)),
        ),
      );
      res
        .status(429)
        .json({ error: "Too many messages. Please try again later." });
      return;
    }
    addresses.set(address, count + 1);
    total++;
    next();
  };
}
