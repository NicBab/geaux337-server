import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("production Stripe requires explicit live mode and live credentials", () => {
  const base = {
    PATH: process.env.PATH,
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    DATABASE_URL: "postgresql://fixture:fixture@localhost:5432/fixture",
    CLERK_ENABLED: "true",
    CLERK_PUBLISHABLE_KEY: "pk_live_fixture",
    CLERK_SECRET_KEY: "sk_live_fixture",
    CLERK_ISSUER: "https://clerk.geaux337.example",
    CLERK_AUTHORIZED_PARTIES:
      "https://app.geaux337.example,https://organizer.geaux337.example",
    CLIENT_URL: "https://app.geaux337.example",
    PLATFORM_ADMIN_CLERK_USER_IDS: "user_fixture",
    ORGANIZER_ACTIVATION_SECRET: "x".repeat(32),
    STRIPE_PROMOTIONS_ENABLED: "true",
    STRIPE_PAYMENT_MODE: "live",
    STRIPE_SECRET_KEY: "sk_live_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_ORGANIZER_URL: "https://organizer.geaux337.example",
    PROMOTIONS_DEV_MODE: "false",
    DOTENV_CONFIG_PATH: "nonexistent-test-env",
  };
  const verify = (overrides: Record<string, string>, expected: number) => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        "await import('./src/config/env.ts')",
      ],
      {
        env: { ...base, ...overrides },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, expected, result.stderr);
  };
  verify({}, 0);
  verify({ STRIPE_PAYMENT_MODE: "test" }, 1);
  verify({ STRIPE_SECRET_KEY: "sk_test_fixture" }, 1);
  verify({ STRIPE_WEBHOOK_SECRET: "invalid" }, 1);
  verify({ STRIPE_ORGANIZER_URL: "http://localhost:3002" }, 1);
  verify({ CLERK_ENABLED: "false" }, 1);
  verify({ NODE_ENV: "development" }, 1);
  verify({ STRIPE_PROMOTIONS_ENABLED: "false" }, 0);
});
