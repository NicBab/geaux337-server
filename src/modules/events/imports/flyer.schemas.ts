import { z } from "zod";
import { importCandidateSchema } from "./imports.schemas.js";

const image = z
  .string()
  .min(1)
  .max(14 * 1024 * 1024);
const url = z
  .url()
  .max(2048)
  .refine((value) => {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  });
export const flyerExtractSchema = z
  .object({
    imageBase64: image,
    caption: z.string().max(4000),
    venue: z.string().max(650),
  })
  .strict();

const text = (max: number) => z.string().max(max).nullable();
const warnings = z.array(z.string().max(500)).max(25);
export const flyerResultSchema = z
  .object({
    events: z
      .array(
        z
          .object({
            title: text(160),
            hostName: text(160),
            description: text(2000),
            category: text(64),
            startLocal: text(16),
            endLocal: text(16),
            venueName: text(200),
            address: text(300),
            city: text(100),
            ageInfo: text(100),
            ticketUrl: text(2048),
            priceCents: z.number().int().min(0).max(10000000).nullable(),
            admissionMode: z
              .enum(["NONE", "EXTERNAL", "AT_DOOR", "UNKNOWN"])
              .nullable(),
            warnings,
          })
          .strict(),
      )
      .max(20),
    warnings,
  })
  .strict();

export const flyerDraftsSchema = z
  .object({
    imageBase64: image,
    sourceUrl: url.nullable(),
    reuseAuthorized: z.boolean(),
    candidates: z
      .array(
        importCandidateSchema.refine(
          (row) =>
            row.source === "LOCAL_LISTING" &&
            row.imageUrl === null &&
            row.latitude === null &&
            row.longitude === null &&
            row.schedule.length === 0,
        ),
      )
      .min(1)
      .max(20),
  })
  .strict();
export type FlyerExtractInput = z.infer<typeof flyerExtractSchema>;
export type FlyerDraftInput = z.infer<typeof flyerDraftsSchema>;
export type FlyerProviderInput = FlyerExtractInput & {
  categories: string[];
  referenceDate: string;
};
