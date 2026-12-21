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

const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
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
    TWILIO_ACCOUNT_SID: z
      .string()
      .regex(/^AC[a-fA-F0-9]{32}$/)
      .optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    TWILIO_MESSAGING_SERVICE_SID: z
      .string()
      .regex(/^MG[a-fA-F0-9]{32}$/)
      .optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM_ADDRESS: z.string().email().optional(),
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
