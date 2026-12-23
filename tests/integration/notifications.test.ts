import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const fictionalPhone = "+13375550101";

function run(
  overrides: Record<string, string>,
  script = 'await import("./src/config/env.ts");',
) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "--eval", script],
    {
      encoding: "utf8",
      timeout: 10000,
      env: {
        ...process.env,
        NODE_ENV: "development",
        HOST: "127.0.0.1",
        PORT: "5001",
        DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/test",
        CLIENT_URL: "http://localhost:3001",
        CLERK_ENABLED: "true",
        CLERK_PUBLISHABLE_KEY: "pk_test_local_placeholder",
        CLERK_SECRET_KEY: "sk_test_local_placeholder",
        CLERK_ISSUER: "https://test-geaux337.clerk.accounts.dev",
        CLERK_AUTHORIZED_PARTIES: "http://localhost:3001",
        ORGANIZER_ACTIVATION_SECRET:
          "local-test-only-secret-not-for-production",
        DEV_TEST_SMS_PHONE: fictionalPhone,
        TWILIO_ACCOUNT_SID: "AC" + "0".repeat(32),
        TWILIO_AUTH_TOKEN: "not-a-real-token",
        TWILIO_MESSAGING_SERVICE_SID: "MG" + "0".repeat(32),
        ...overrides,
      },
    },
  );
}

test("local test SMS accepts only the configured fictional number and never calls Twilio", () => {
  const result = run(
    {},
    `
      import assert from "node:assert/strict";
      import { createNotifications } from "./src/platform/notifications.ts";
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls++;
        throw new Error("Unexpected network request");
      };
      const notices = createNotifications();
      assert.equal(notices.isLocalTestRecipient("${fictionalPhone}"), true);
      assert.equal(notices.isLocalTestRecipient("+13375550102"), false);
      assert.equal(notices.isLocalTestRecipient("+13375552000"), false);
      assert.equal(await notices.sms("+13375550102", "OTHER FICTIONAL MESSAGE"), false);
      assert.equal(await notices.sms("+13375552000", "OTHER NUMBER MESSAGE"), false);
      assert.equal(await notices.sms("${fictionalPhone}", "Synthetic code 123456"), true);
      assert.equal(fetchCalls, 0);
    `,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Geaux337 DEV SMS/);
  assert.match(result.stdout, /Synthetic code 123456/);
  assert.doesNotMatch(
    result.stdout,
    /OTHER FICTIONAL MESSAGE|OTHER NUMBER MESSAGE/,
  );
});

test("test SMS refuses unsafe configurations at startup", () => {
  const invalid: Record<string, string>[] = [
    { DEV_TEST_SMS_PHONE: "+13375552000" },
    { NODE_ENV: "production" },
    { NODE_ENV: "test" },
    { HOST: "0.0.0.0" },
    { HOST: "::" },
    {
      CLIENT_URL: "https://geaux337.example",
      CLERK_AUTHORIZED_PARTIES: "https://geaux337.example",
    },
    { CLERK_ENABLED: "false" },
    {
      CLERK_PUBLISHABLE_KEY: "pk_live_local_placeholder",
      CLERK_SECRET_KEY: "sk_live_local_placeholder",
    },
  ];
  for (const overrides of invalid) {
    const result = run(overrides);
    assert.notEqual(result.status, 0, JSON.stringify(overrides));
    assert.match(result.stderr, /DEV_TEST_SMS_PHONE/);
    assert.doesNotMatch(result.stdout, /DEV SMS/);
  }
});

test("normal delivery with preview disabled uses the existing Twilio transport without logging the SMS", () => {
  const result = run(
    {
      NODE_ENV: "production",
      DEV_TEST_SMS_PHONE: "",
      CLERK_PUBLISHABLE_KEY: "pk_live_local_placeholder",
      CLERK_SECRET_KEY: "sk_live_local_placeholder",
      CLIENT_URL: "https://geaux337.example",
      CLERK_AUTHORIZED_PARTIES: "https://geaux337.example",
    },
    `
      import assert from "node:assert/strict";
      import { createNotifications } from "./src/platform/notifications.ts";
      let fetchCalls = 0;
      globalThis.fetch = async (url, options) => {
        fetchCalls++;
        assert.match(url, /^https:\\/\\/api\\.twilio\\.com\\//);
        assert.equal(options.body.get("To"), "${fictionalPhone}");
        assert.equal(options.body.get("Body"), "Synthetic code 654321");
        return new Response(null, { status: 201 });
      };
      const notices = createNotifications();
      assert.equal(notices.isLocalTestRecipient("${fictionalPhone}"), false);
      assert.equal(await notices.sms("${fictionalPhone}", "Synthetic code 654321"), true);
      assert.equal(fetchCalls, 1);
    `,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /DEV SMS|Synthetic code 654321/);
});
