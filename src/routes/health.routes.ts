import { Router } from "express";
import type { DatabaseProbe } from "../platform/database-health.js";

export function createHealthRoutes(check: DatabaseProbe): Router {
  const router = Router();
  router.get("/health", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    let ready = false;
    try {
      ready = await check();
    } catch {
      ready = false;
    }
    res.status(ready ? 200 : 503).json({
      status: ready ? "ok" : "unavailable",
      database: ready ? "connected" : "unavailable",
    });
  });
  return router;
}
