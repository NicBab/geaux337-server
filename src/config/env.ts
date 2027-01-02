import "dotenv/config";
import { z } from "zod";

const postgresUrl = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const protocol = new URL(value).protocol;
    return protocol === "postgresql:" || protocol === "postgres:";
  });

const origin = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin === value &&
      !parsed.username &&
      !parsed.password
    );
  });

const sourceIds = z
  .string()
  .default("")
  .transform((value) => [
    ...new Set(
      value
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ])
  .pipe(z.array(z.string().regex(/^[a-z0-9-]{1,64}$/)).max(13));

const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    STRIPE_PAYMENT_MODE: z.enum(["test", "live"]).default("test"),
    STRIPE_PROMOTIONS_ENABLED: z.enum(["true", "false"]).default("false"),
    STRIPE_SECRET_KEY: z.string().trim().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
    STRIPE_ORGANIZER_URL: origin.default("http://localhost:3002"),
    PROMOTIONS_DEV_MODE: z.enum(["true", "false"]).default("false"),
    HOST: z.string().min(1).default("127.0.0.1"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5001),
    DATABASE_URL: postgresUrl,
    PLATFORM_ADMIN_CLERK_USER_IDS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ORGANIZER_ACTIVATION_SECRET: z.string().min(32).optional(),
    CLIENT_URL: origin.default("http://localhost:3001"),
    DEV_TEST_SMS_PHONE: z
      .string()
      .regex(
        /^\+1[2-9][0-9]{2}55501[0-9]{2}$/,
        "Use a reserved fictional North American test number",
      )
      .optional(),
    TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[a-fA-F0-9]{32}$/)
      .optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    TWILIO_MESSAGING_SERVICE_SID: z
      .string()
      .regex(/^MG[a-fA-F0-9]{32}$/)
      .optional(),
    R2_ACCOUNT_ID: z
      .string()
      .regex(/^[0-9a-f]{32}$/i)
      .optional(),
    R2_ACCESS_KEY_ID: z.string().trim().min(1).max(256).optional(),
    R2_SECRET_ACCESS_KEY: z.string().trim().min(1).max(256).optional(),
    R2_PRIVATE_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
      .optional(),
    R2_PUBLIC_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
      .optional(),
    R2_PUBLIC_BASE_URL: z
      .string()
      .trim()
      .transform((value) => value.replace(/\/$/, ""))
      .pipe(origin.refine((value) => value.startsWith("https://")))
      .optional(),
    EVENT_INGESTION_URL: origin
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" ||
          ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
        );
      })
      .optional(),
    EVENT_INGESTION_TOKEN: z.string().min(32).optional(),
    EVENT_AUTOMATION_ENABLED: z.enum(["true", "false"]).default("false"),
    EVENT_AUTOMATION_SOURCES: sourceIds,
    EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES: sourceIds,
    EVENT_AUTOMATION_INTERVAL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(24)
      .default(6),
    EVENT_AUTOMATION_DAYS: z.coerce.number().int().min(7).max(90).default(30),
    EVENT_AUTOMATION_ADMIN_SUBJECT: z.string().min(1).optional(),
    EVENT_IMPORT_LOCAL_HOSTS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((host) => host.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(
        z
          .array(
            z
              .string()
              .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/),
          )
          .max(50),
      ),
    TICKETMASTER_API_KEY: z.string().trim().min(1).max(256).optional(),
    GEOAPIFY_API_KEY: z.string().trim().min(1).max(256).optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM_ADDRESS: z.string().email().default("noreply@mail.geaux337.com"),
    EMAIL_CONTACT_TO: z.string().email().default("contact@geaux337.com"),
    EMAIL_REPLY_TO: z.string().email().default("support@geaux337.com"),
    EMAIL_ORGANIZERS_TO: z.string().email().default("organizers@geaux337.com"),
    EMAIL_BILLING_TO: z.string().email().default("billing@geaux337.com"),
    CLERK_ENABLED: z.enum(["true", "false"]).default("false"),
    CLERK_PUBLISHABLE_KEY: z.string().optional(),
    CLERK_SECRET_KEY: z.string().optional(),
    CLERK_ISSUER: z.string().optional(),
    CLERK_AUTHORIZED_PARTIES: z
      .string()
      .default(
        "http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003",
      )
      .transform((value) => [
        ...new Set(
          value
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean),
        ),
      ])
      .pipe(z.array(origin).min(1)),
  })
  .superRefine((config, ctx) => {
    if (
      config.STRIPE_PROMOTIONS_ENABLED === "true" &&
      config.STRIPE_PAYMENT_MODE === "test" &&
      (config.NODE_ENV !== "development" ||
        !["127.0.0.1", "::1"].includes(config.HOST) ||
        !config.STRIPE_SECRET_KEY?.startsWith("sk_test_") ||
        !config.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
        config.PROMOTIONS_DEV_MODE === "true" ||
        !["http://localhost:3002", "http://127.0.0.1:3002"].includes(
          config.STRIPE_ORGANIZER_URL,
        ))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["STRIPE_PROMOTIONS_ENABLED"],
        message:
          "Sandbox checkout requires local development, test keys, webhook secret, local organizer URL, and complimentary dev mode off",
      });
    }

    if (
      config.STRIPE_PAYMENT_MODE === "live" &&
      (config.NODE_ENV !== "production" ||
        (config.STRIPE_PROMOTIONS_ENABLED === "true" &&
          (!config.STRIPE_SECRET_KEY?.startsWith("sk_live_") ||
            !config.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
            config.PROMOTIONS_DEV_MODE === "true" ||
            config.CLERK_ENABLED !== "true" ||
            !config.PLATFORM_ADMIN_CLERK_USER_IDS.length ||
            !config.STRIPE_ORGANIZER_URL.startsWith("https://") ||
            !config.CLERK_AUTHORIZED_PARTIES.includes(
              config.STRIPE_ORGANIZER_URL,
            ))))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["STRIPE_PAYMENT_MODE"],
        message:
          "Live checkout requires production, live Stripe keys, signed webhooks, authorized HTTPS organizer origin, Clerk and platform administrators",
      });
    }

    if (
      config.EVENT_AUTOMATION_ENABLED === "true" &&
      (!config.EVENT_INGESTION_URL ||
        !config.EVENT_INGESTION_TOKEN ||
        config.CLERK_ENABLED !== "true" ||
        !config.EVENT_AUTOMATION_ADMIN_SUBJECT ||
        !config.PLATFORM_ADMIN_CLERK_USER_IDS.includes(
          config.EVENT_AUTOMATION_ADMIN_SUBJECT,
        ) ||
        !config.EVENT_AUTOMATION_SOURCES.length ||
        config.EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES.some(
          (id) => !config.EVENT_AUTOMATION_SOURCES.includes(id),
        ))
    )
      ctx.addIssue({
        code: "custom",
        path: ["EVENT_AUTOMATION_ENABLED"],
        message:
          "Configure authorized sources, ingestion and a designated platform administrator",
      });

    if (
      Boolean(config.EVENT_INGESTION_URL) !==
      Boolean(config.EVENT_INGESTION_TOKEN)
    )
      ctx.addIssue({
        code: "custom",
        path: ["EVENT_INGESTION_URL"],
        message: "Configure both ingestion URL and token",
      });
    if (
      config.PROMOTIONS_DEV_MODE === "true" &&
      (config.NODE_ENV !== "development" ||
        !["127.0.0.1", "::1"].includes(config.HOST))
    )
      ctx.addIssue({
        code: "custom",
        path: ["PROMOTIONS_DEV_MODE"],
        message: "Development promotions require a local development server",
      });
    const r2Fields = [
      "R2_ACCOUNT_ID",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_PRIVATE_BUCKET",
      "R2_PUBLIC_BUCKET",
      "R2_PUBLIC_BASE_URL",
    ] as const;
    if (r2Fields.some((key) => config[key])) {
      for (const key of r2Fields)
        if (!config[key])
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Complete all six R2 settings",
          });
      if (
        config.R2_PRIVATE_BUCKET &&
        config.R2_PRIVATE_BUCKET === config.R2_PUBLIC_BUCKET
      )
        ctx.addIssue({
          code: "custom",
          path: ["R2_PUBLIC_BUCKET"],
          message: "Private and public buckets must differ",
        });
      if (
        config.NODE_ENV === "production" &&
        config.R2_PUBLIC_BASE_URL &&
        URL.canParse(config.R2_PUBLIC_BASE_URL) &&
        new URL(config.R2_PUBLIC_BASE_URL).hostname.endsWith(".r2.dev")
      )
        ctx.addIssue({
          code: "custom",
          path: ["R2_PUBLIC_BASE_URL"],
          message: "Use a production custom domain",
        });
    }
    if (config.DEV_TEST_SMS_PHONE) {
      const localClient =
        origin.safeParse(config.CLIENT_URL).success &&
        ["localhost", "127.0.0.1", "[::1]"].includes(
          new URL(config.CLIENT_URL).hostname,
        );
      if (
        config.NODE_ENV !== "development" ||
        !["127.0.0.1", "::1"].includes(config.HOST) ||
        !localClient ||
        config.CLERK_ENABLED !== "true" ||
        !config.CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") ||
        !config.CLERK_SECRET_KEY?.startsWith("sk_test_")
      )
        ctx.addIssue({
          code: "custom",
          path: ["DEV_TEST_SMS_PHONE"],
          message:
            "Test SMS requires a loopback-only development server, local client and Clerk test keys",
        });
    }
    if (config.CLERK_ENABLED === "true") {
      if (!config.ORGANIZER_ACTIVATION_SECRET)
        ctx.addIssue({
          code: "custom",
          path: ["ORGANIZER_ACTIVATION_SECRET"],
          message: "Organizer activation secret required",
        });
      if (!config.CLERK_AUTHORIZED_PARTIES.includes(config.CLIENT_URL))
        ctx.addIssue({
          code: "custom",
          path: ["CLIENT_URL"],
          message: "Client origin must be authorized",
        });
      if (
        config.NODE_ENV === "production" &&
        !config.CLIENT_URL.startsWith("https://")
      )
        ctx.addIssue({
          code: "custom",
          path: ["CLIENT_URL"],
          message: "Production requires HTTPS",
        });

      if (
        !/^pk_(test|live)_[A-Za-z0-9_-]+$/.test(
          config.CLERK_PUBLISHABLE_KEY ?? "",
        )
      )
        ctx.addIssue({
          code: "custom",
          path: ["CLERK_PUBLISHABLE_KEY"],
          message: "Clerk publishable key required",
        });
      if (
        !/^sk_(test|live)_[A-Za-z0-9_-]+$/.test(config.CLERK_SECRET_KEY ?? "")
      )
        ctx.addIssue({
          code: "custom",
          path: ["CLERK_SECRET_KEY"],
          message: "Clerk secret key required",
        });
      if (
        !origin.safeParse(config.CLERK_ISSUER).success ||
        !config.CLERK_ISSUER?.startsWith("https://")
      )
        ctx.addIssue({
          code: "custom",
          path: ["CLERK_ISSUER"],
          message: "Clerk HTTPS Frontend API origin required",
        });
      const environment = config.CLERK_PUBLISHABLE_KEY?.split("_")[1];
      if (environment !== config.CLERK_SECRET_KEY?.split("_")[1])
        ctx.addIssue({
          code: "custom",
          path: ["CLERK_SECRET_KEY"],
          message: "Clerk key environments must match",
        });
      if (config.NODE_ENV === "production" && environment !== "live")
        ctx.addIssue({
          code: "custom",
          path: ["CLERK_SECRET_KEY"],
          message: "Production requires live Clerk keys",
        });
    }
    if (
      config.NODE_ENV === "production" &&
      config.CLERK_AUTHORIZED_PARTIES.some(
        (value) => !value.startsWith("https://"),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["CLERK_AUTHORIZED_PARTIES"],
        message: "Production requires HTTPS origins",
      });
  });
const result = schema.safeParse(
  Object.fromEntries(
    Object.entries(process.env).filter(([, value]) => value !== ""),
  ),
);
if (!result.success) {
  // Report only variable names, never input values or secrets.
  throw new Error(
    `Invalid configuration: ${[...new Set(result.error.issues.map((issue) => issue.path.join(".") || "environment"))].join(", ")}`,
  );
}
export const env = result.data;
