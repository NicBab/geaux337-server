import { z } from "zod";
import { applicationSchema } from "../../organizers/organizers.schemas.js";

const evidence = z.string().trim().min(10).max(2000);
const relationship = z.enum(["OWNER", "MANAGER", "PROMOTER", "REPRESENTATIVE"]);
const officialUrl = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  });
export const claimInput = z
  .object({
    eventId: z.uuid(),
    relationship,
    evidence,
    officialUrl,
    authorized: z.literal(true),
    requestVenueVerification: z.boolean().default(false),
    application: applicationSchema.optional(),
  })
  .strict();
export const bulkClaimInput = z
  .object({
    venueId: z.uuid(),
    eventIds: z
      .array(z.uuid())
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length),
    relationship,
    evidence,
    officialUrl,
    authorized: z.literal(true),
  })
  .strict();
export const reviewClaimInput = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    reason: z.string().trim().min(5).max(1000),
    verifyVenue: z.boolean().default(false),
  })
  .strict()
  .refine((input) => input.decision === "APPROVE" || !input.verifyVenue);
export const claimsQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    status: z
      .enum(["all", "PENDING", "APPROVED", "TRANSFERRED", "REJECTED"])
      .default("all"),
  })
  .strict();
export const claimId = z.uuid();
