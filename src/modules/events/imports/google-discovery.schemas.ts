import { z } from "zod";
import { importCandidateSchema } from "./imports.schemas.js";

export const googleCities = [
  "Acadiana",
  "Lafayette",
  "Youngsville",
  "Broussard",
  "Scott",
  "Carencro",
  "Maurice",
  "Breaux Bridge",
  "New Iberia",
  "Abbeville",
  "Duson",
  "Rayne",
  "Crowley",
  "Opelousas",
] as const;

export const googleDiscoverySchema = z
  .object({
    city: z.enum(googleCities),
    topic: z.enum([
      "events",
      "music",
      "nightlife",
      "festivals",
      "food",
      "arts",
      "sports",
      "family",
      "facebook",
    ]),
    days: z.number().int().min(1).max(90),
  })
  .strict();

const publicLink = z
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) &&
      !/\.(local|internal|localhost|test|invalid|example)$/i.test(url.hostname)
    );
  });

const googleCandidateSchema = importCandidateSchema.refine(
  (row) =>
    row.source === "LOCAL_LISTING" &&
    row.imageUrl === null &&
    row.latitude === null &&
    row.longitude === null &&
    googleCities.slice(1).some((city) => city === row.city) &&
    publicLink.safeParse(row.sourceUrl).success &&
    (!row.ticketUrl || publicLink.safeParse(row.ticketUrl).success),
);

export const googleDraftsSchema = z
  .object({ candidates: z.array(googleCandidateSchema).min(1).max(50) })
  .strict();

export const googleResultSchema = z
  .object({
    candidates: z.array(googleCandidateSchema).max(50),
    skipped: z.number().int().min(0).max(50),
    leads: z
      .array(
        z
          .object({
            title: z.string().min(1).max(160),
            url: publicLink,
            reason: z.string().min(1).max(200),
          })
          .strict(),
      )
      .max(30),
    query: z.string().min(1).max(200),
    providerRequests: z.number().int().min(1).max(4),
  })
  .strict();

export type GoogleDiscoveryInput = z.infer<typeof googleDiscoverySchema>;
