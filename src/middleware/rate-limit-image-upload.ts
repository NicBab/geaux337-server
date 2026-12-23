import type { RequestHandler } from "express";

// Bound raw-body memory and image decode load before reading the request.
export function createImageUploadLimiter(): RequestHandler {
  const requests = new Map<string, number>();
  let minute = -1;
  let active = 0;
  return (req, res, next) => {
    const now = Math.floor(Date.now() / 60000);
    if (now !== minute) {
      minute = now;
      requests.clear();
    }
    const subject = req.verifiedClerkUserId;
    if (!subject) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const count = requests.get(subject) ?? 0;
    if (active >= 3 || count >= 5 || (requests.size >= 2000 && count === 0)) {
      res.setHeader("Retry-After", "60");
      res
        .status(429)
        .json({ error: "Image upload limit reached. Try again in a minute." });
      return;
    }
    active++;
    requests.set(subject, count + 1);
    let released = false;
    function release() {
      if (!released) {
        released = true;
        active--;
      }
    }
    res.once("finish", release);
    res.once("close", release);
    next();
  };
}
