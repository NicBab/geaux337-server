import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../../src/app.js";

test("health readiness, error handling, and not-found responses", async () => {
  let ready = true;
  const app = createApp({
    databaseProbe: async () => ready,
    authService: {
      ensureIdentity: async () => {
        throw new Error("not used");
      },
    },
    authorizedParties: ["http://localhost:3001"],
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No HTTP address");
    const base = `http://127.0.0.1:${address.port}`;
    const health = await fetch(base + "/api/v1/health");
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      status: "ok",
      database: "connected",
    });
    assert.equal(health.headers.get("cache-control"), "no-store");
    assert.equal(health.headers.has("x-powered-by"), false);
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
    ready = false;
    const unavailable = await fetch(base + "/api/v1/health");
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), {
      status: "unavailable",
      database: "unavailable",
    });
    const missing = await fetch(base + "/api/v1/missing");
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Not found" });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
