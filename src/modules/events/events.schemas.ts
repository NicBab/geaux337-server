import { z } from "zod";

export const eventIdSchema = z.uuid();
const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine(
    (value) =>
      Number.isFinite(value.getTime()) &&
      value.getUTCFullYear() >= 1900 &&
      value.getUTCFullYear() <= 2200,
    "Invalid event date",
  );
const optionalInstant = instant.nullable().default(null);
const https = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        Boolean(url.hostname) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, "Use a public HTTPS URL without credentials");
const optionalUrl = https.nullable().default(null);
const category = z
  .string()
  .max(64)
  .regex(/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/)
  .refine((value) => value !== "ALL");
export const createCategorySchema = z
  .object({ label: z.string().trim().min(2).max(60) })
  .strict();
const lifecycleStatuses = [
  "DRAFT",
  "PENDING_REVIEW",
  "PUBLISHED",
  "REJECTED",
  "UNPUBLISHED",
  "CANCELLED",
  "PASSED",
  "ARCHIVED",
] as const;
const content = z
  .object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(8000).default(""),
    category: category,
    startsAt: optionalInstant,
    endsAt: optionalInstant,
    schedule: z
      .array(z.object({ startsAt: instant, endsAt: instant }).strict())
      .max(31)
      .optional(),
    venueName: z.string().trim().max(200).default(""),
    address: z.string().trim().max(300).default(""),
    city: z.string().trim().min(1).max(100),
    ageInfo: z.string().trim().min(1).max(100).default("All ages"),
    imageUrl: optionalUrl,
    imageId: z.uuid().nullable().optional(),
    websiteUrl: optionalUrl,
    latitude: z.number().finite().min(-90).max(90).nullable().default(null),
    longitude: z.number().finite().min(-180).max(180).nullable().default(null),
    ticketMode: z
      .enum(["NONE", "EXTERNAL", "NATIVE", "AT_DOOR", "UNKNOWN"])
      .default("NONE"),
    ticketUrl: optionalUrl,
    priceCents: z.number().int().min(0).max(10000000).nullable().default(0),
    capacity: z.number().int().min(1).max(100000).nullable().default(null),
    maxPerOrder: z.number().int().min(1).max(100).nullable().default(null),
    requestedPromotionPlan: z
      .enum([
        "STANDARD",
        "CATEGORY_1D",
        "CATEGORY_3D",
        "CATEGORY_7D",
        "HOMEPAGE_1D",
      ])
      .default("STANDARD"),
    intent: z.enum(["DRAFT", "PUBLISH"]),
  })
  .strict();

const version = z.number().int().min(0).max(2147483646);
export const createEventSchema = content;
export const createEventRequestSchema = content.extend({
  requestId: z.uuidv4().optional(),
});
export const duplicateEventSchema = z
  .object({ version, requestId: z.uuidv4() })
  .strict();
export const updateEventSchema = content.extend({ version });
export const createAdminEventSchema = content.extend({
  hostName: z.string().trim().min(1).max(160),
});
export const createAdminEventRequestSchema = createAdminEventSchema.extend({
  requestId: z.uuidv4().optional(),
});
export const updateAdminEventSchema = createAdminEventSchema.extend({
  version,
  importReviewConfirmed: z.boolean().optional(),
});
export const cancelEventSchema = z.object({ version }).strict();
export const moderateEventSchema = z
  .object({
    version,
    action: z.enum(["PUBLISH", "REJECT", "UNPUBLISH", "CANCEL"]),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

const filters = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
    search: z.string().trim().max(200).default(""),
    city: z.string().trim().min(1).max(100).optional(),
    category: category.optional(),
  })
  .strict();

export const managementEventListSchema = filters.extend({
  status: z.enum(lifecycleStatuses).optional(),
});
export const publicEventListSchema = filters
  .extend({
    from: instant.optional(),
    to: instant.optional(),
  })
  .refine(
    (input) => !input.from || !input.to || input.from < input.to,
    "Invalid date range",
  );

export const engagementSchema = z
  .object({
    requestId: z.uuid(),
    kind: z.enum(["VIEW", "TICKET_CLICK"]),
  })
  .strict();
export const analyticsRangeSchema = z
  .object({
    days: z.enum(["7", "14"]).default("14").transform(Number),
  })
  .strict();

export const promotionActionSchema = z
  .object({
    version,
    action: z.enum(["GRANT", "MODIFY", "REVOKE"]),
    reason: z.string().trim().min(1).max(500),
    plan: z
      .enum(["CATEGORY_1D", "CATEGORY_3D", "CATEGORY_7D", "HOMEPAGE_1D"])
      .optional(),
    durationHours: z.number().int().min(1).max(168).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (
      (input.action === "REVOKE" && (input.plan || input.durationHours)) ||
      (input.action === "MODIFY" && !input.plan)
    )
      ctx.addIssue({
        code: "custom",
        path: ["plan"],
        message:
          "Select a plan when modifying; revocation accepts no plan or duration",
      });
  });

export const locationSearchSchema = z
  .object({
    address: z.string().trim().min(3).max(300),
    city: z.string().trim().min(1).max(100),
  })
  .strict();

export const deleteDraftsSchema = z
  .object({
    confirmed: z.literal(true),
    reason: z.string().trim().min(1).max(500),
    events: z
      .array(z.object({ id: eventIdSchema, version }).strict())
      .min(1)
      .max(50),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.events.map((row) => row.id)).size === input.events.length,
    "Duplicate event IDs",
  );

export const backfillImportLocationsSchema = z
  .object({
    events: z
      .array(z.object({ id: eventIdSchema, version }).strict())
      .min(1)
      .max(25),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.events.map((row) => row.id)).size === input.events.length,
    "Duplicate event IDs",
  );
