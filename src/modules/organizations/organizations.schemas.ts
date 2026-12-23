import { z } from "zod";

export const organizationIdSchema = z.uuid();

export const organizationProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    contactEmail: z.string().trim().email().max(254).optional(),
  })
  .strict()
  .refine(
    (input) => input.name !== undefined || input.contactEmail !== undefined,
  );

export const organizationListSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    search: z.string().trim().max(200).default(""),
  })
  .strict();
