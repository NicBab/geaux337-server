import { z } from "zod";

export const applicationSchema = z
  .object({
    organization: z.string().trim().min(2).max(160),
    contact_email: z.string().trim().email().max(254),
    event_focus: z.string().trim().min(2).max(300),
    smsConsent: z.literal(true),
    message: z.string().trim().max(2000),
  })
  .strict();

export const activationSchema = z
  .object({
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();

export const applicationIdSchema = z.uuid();

export const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(200).default(""),
  sort: z
    .enum(["organization", "contactEmail", "eventFocus", "createdAt", "status"])
    .optional(),
  direction: z.enum(["asc", "desc"]).optional(),
  status: z
    .enum(["all", "PENDING", "APPROVED", "ACTIVE", "REJECTED"])
    .default("all"),
});
