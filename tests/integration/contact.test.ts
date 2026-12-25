import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { createApp } from "../../src/app.js";
import { createContactService } from "../../src/modules/contact/contact.service.js";
import type { Notifications } from "../../src/platform/notifications.js";

const origin = "http://localhost:3000";
const message = {
  name: "Test Visitor",
  email: "visitor@example.test",
  topic: "General question",
  message: "Testing contact delivery.",
  website: "",
};

async function withServer(
  email: Notifications["email"],
  run: (url: string) => Promise<void>,
) {
  const app = createApp({
    databaseProbe: async () => true,
    authService: {
      ensureIdentity: async () => {
        throw new Error("Unexpected identity call");
      },
    },
    authorizedParties: [origin],
    contactService: createContactService({
      notifications: { email },
      contactTo: "contact@geaux337.com",
      supportTo: "support@geaux337.com",
      organizersTo: "organizers@geaux337.com",
      billingTo: "billing@geaux337.com",
    }),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}/api/v1/contact`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
function send(url: string, body: object, requestOrigin = origin) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: requestOrigin },
    body: JSON.stringify(body),
  });
}
test("contact sends only to configured aliases and sets visitor Reply-To", async () => {
  const calls: Parameters<Notifications["email"]>[] = [];
  await withServer(
    async (...args) => {
      calls.push(args);
      return true;
    },
    async (url) => {
      for (const [topic, recipient] of [
        ["General question", "contact"],
        ["Event organizer help", "organizers"],
        ["Account support", "support"],
        ["Billing", "billing"],
      ] as const) {
        const response = await send(url, { ...message, topic });
        assert.equal(response.status, 202);
        assert.deepEqual(await response.json(), { accepted: true });
        const [to, subject, text, replyTo] = calls.at(-1)!;
        assert.equal(to, recipient + "@geaux337.com");
        assert.equal(replyTo, message.email);
        assert.equal(subject, "Geaux337 website: " + topic);
        assert.match(text, /Testing contact delivery/);
        assert.equal(
          response.headers.get("access-control-allow-origin"),
          origin,
        );
      }
    },
  );
  assert.equal(calls.length, 4);
});
test("invalid, forged origin, injected recipient and honeypot are rejected", async () => {
  let calls = 0;
  await withServer(
    async () => {
      calls++;
      return true;
    },
    async (url) => {
      assert.equal(
        (await send(url, message, "https://attacker.example")).status,
        403,
      );
      assert.equal(
        (await send(url, { ...message, email: "invalid" })).status,
        400,
      );
      assert.equal(
        (await send(url, { ...message, to: "victim@example.test" })).status,
        400,
      );
      assert.equal(
        (await send(url, { ...message, website: "spam" })).status,
        400,
      );
      assert.equal(
        (await send(url, { ...message, message: "x".repeat(3001) })).status,
        400,
      );
      assert.equal(
        (await send(url, { ...message, name: "Fake\nHeader" })).status,
        400,
      );
      assert.equal(calls, 0);
    },
  );
});
test("provider failure is not reported as success; rate limits prevent further calls", async () => {
  let calls = 0;
  await withServer(
    async () => {
      calls++;
      return false;
    },
    async (url) => {
      for (let i = 0; i < 5; i++)
        assert.equal((await send(url, message)).status, 503);
      const limited = await send(url, message);
      assert.equal(limited.status, 429);
      assert.ok(limited.headers.get("retry-after"));
      assert.equal(calls, 5);
    },
  );
});
test("Resend request uses verified sender, reply_to and no simulated success", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `
    import assert from "node:assert/strict";
    import {createNotifications} from "./src/platform/notifications.ts";
    let calls=0;
    globalThis.fetch=async (url,options)=>{
      calls++;
      assert.equal(url,"https://api.resend.com/emails");
      assert.equal(options.headers.Authorization,"Bearer test-key");
      const payload=JSON.parse(options.body);
      assert.equal(payload.from,"Geaux337 <noreply@mail.geaux337.com>");
      assert.deepEqual(payload.to,["contact@geaux337.com"]);
      assert.equal(payload.reply_to,"visitor@example.test");
      return new Response(null,{status:calls === 1 ? 200 : 503});
    };
    const notifications=createNotifications();
    assert.equal(await notifications.email("contact@geaux337.com","Test","Message","visitor@example.test"),true);
    assert.equal(await notifications.email("contact@geaux337.com","Test","Message","visitor@example.test"),false);
    assert.equal(calls,2);
  `,
    ],
    {
      encoding: "utf8",
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/test",
        CLERK_ENABLED: "false",
        DEV_TEST_SMS_PHONE: "",
        RESEND_API_KEY: "test-key",
        EMAIL_FROM_ADDRESS: "noreply@mail.geaux337.com",
        PROMOTIONS_DEV_MODE: "false",
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
});
