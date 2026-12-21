import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../../src/app.js";
import {
  createClerkVerifier,
  type SessionVerifier,
} from "../../src/platform/clerk.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";

const origin = "http://localhost:3001";
const issuer = "https://test-geaux337.clerk.accounts.dev";
const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const other = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

function signedToken(
  claims: Record<string, unknown> = {},
  privateKey = keys.privateKey,
) {
  const now = Math.floor(Date.now() / 1000);
  const encodedHeader = Buffer.from(
    JSON.stringify({
      alg: "RS256",
      typ: "JWT",
      kid: "local-test-key",
      cat: "cl_B7d4PD111AAA",
    }),
  ).toString("base64url");
  const encodedPayload = Buffer.from(
    JSON.stringify({
      sub: "user_test_subject",
      sid: "sess_test_session",
      iss: issuer,
      azp: origin,
      iat: now,
      nbf: now - 5,
      exp: now + 60,
      jti: "test-token",
      v: 2,
      sts: "active",
      ...claims,
    }),
  ).toString("base64url");
  const data = `${encodedHeader}.${encodedPayload}`;
  return `${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}`;
}

const verify = createClerkVerifier({
  secretKey: "sk_test_local_placeholder",
  publishableKey: `pk_test_${Buffer.from("test-geaux337.clerk.accounts.dev$").toString("base64")}`,
  issuer,
  authorizedParties: [origin],
  jwtKey: keys.publicKey,
});

async function withServer(
  verifySession: SessionVerifier | undefined,
  service: AuthService,
  run: (base: string) => Promise<void>,
) {
  const server = createApp({
    databaseProbe: async () => true,
    authService: service,
    verifySession,
    authorizedParties: [origin],
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string")
      throw new Error("No test server address");
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("Clerk disabled fails closed without creating an identity", async () => {
  let calls = 0;
  await withServer(
    undefined,
    {
      ensureIdentity: async () => {
        calls++;
        throw new Error("unexpected provisioning");
      },
    },
    async (base) => {
      const response = await fetch(base + "/api/v1/auth/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${signedToken()}` },
      });
      assert.equal(response.status, 503);
      assert.equal(calls, 0);
    },
  );
});

test("verified Clerk tokens only: missing, malformed, expired, wrong origin, wrong issuer and wrong signature are rejected", async () => {
  let calls = 0;
  await withServer(
    verify,
    {
      ensureIdentity: async (subject) => {
        calls++;
        assert.equal(subject, "user_test_subject");
        return {
          id: "00000000-0000-4000-8000-000000000001",
          createdAt: new Date("2026-12-20T00:00:00Z"),
        };
      },
    },
    async (base) => {
      const endpoint = base + "/api/v1/auth/session";
      assert.equal((await fetch(endpoint, { method: "POST" })).status, 401);
      assert.equal(
        (
          await fetch(endpoint, {
            method: "POST",
            headers: { Cookie: `__session=${signedToken()}` },
          })
        ).status,
        401,
      );
      for (const token of [
        "malformed",
        signedToken({}, other.privateKey),
        signedToken({ exp: 1000 }),
        signedToken({ azp: "https://untrusted.example" }),
        signedToken({ iss: "https://untrusted.example" }),
        signedToken({ azp: undefined }),
        signedToken({ sid: undefined }),
        signedToken({ sts: "pending" }),
      ]) {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(
          response.status,
          401,
          `Expected rejection for invalid session: ${response.status}`,
        );
      }
      assert.equal(calls, 0);
      const valid = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${signedToken()}`,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clerkUserId: "attacker",
          role: "ADMIN",
          organizationId: "attacker-org",
        }),
      });
      assert.equal(valid.status, 200);
      assert.equal(valid.headers.get("access-control-allow-origin"), origin);
      assert.deepEqual(await valid.json(), {
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      });
      assert.equal(calls, 1);
      const preflight = await fetch(endpoint, {
        method: "OPTIONS",
        headers: {
          Origin: "https://untrusted.example",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Authorization",
        },
      });
      assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    },
  );
});

test("unexpected persistence error does not expose internal details", async () => {
  await withServer(
    verify,
    {
      ensureIdentity: async () => {
        throw new Error("private database failure");
      },
    },
    async (base) => {
      const result = await fetch(base + "/api/v1/auth/session", {
        method: "POST",
        headers: { Authorization: `Bearer ${signedToken()}` },
      });
      assert.equal(result.status, 500);
      assert.deepEqual(await result.json(), { error: "Internal server error" });
    },
  );
});
