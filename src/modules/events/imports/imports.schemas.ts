import { z } from "zod";

const sourceUrl = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Use a public HTTPS listing URL");
const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const optionalText = (max: number) =>
  z.string().trim().min(1).max(max).nullable().default(null);

export const importCandidateSchema = z
  .object({
    source: z.enum(["TICKETMASTER", "LOCAL_LISTING"]),
    externalId: z.string().trim().min(1).max(200),
    sourceUrl,
    title: z.string().trim().min(1).max(160),
    hostName: optionalText(160),
    description: z.string().trim().max(2000).default(""),
    category: z
      .string()
      .max(64)
      .regex(/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/)
      .refine((value) => value !== "ALL"),
    startsAt: instant,
    endsAt: instant.nullable().default(null),
    schedule: z
      .array(z.object({ startsAt: instant, endsAt: instant }).strict())
      .max(31)
      .default([]),
    venueName: optionalText(200),
    address: optionalText(300),
    city: z.string().trim().min(1).max(100),
    latitude: z.number().finite().min(-90).max(90).nullable().default(null),
    longitude: z.number().finite().min(-180).max(180).nullable().default(null),
    ageInfo: optionalText(100),
    priceCents: z.number().int().min(0).max(10000000).nullable().default(null),
    ticketUrl: sourceUrl.nullable().default(null),
    imageUrl: sourceUrl.nullable().default(null),
    admissionMode: z
      .enum(["NONE", "EXTERNAL", "AT_DOOR", "UNKNOWN"])
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (
      (input.admissionMode === "NONE" && input.priceCents !== 0) ||
      (input.admissionMode === "EXTERNAL" && !input.ticketUrl) ||
      (input.admissionMode &&
        input.admissionMode !== "EXTERNAL" &&
        input.ticketUrl) ||
      ((input.admissionMode === "AT_DOOR" ||
        input.admissionMode === "UNKNOWN") &&
        input.priceCents === 0)
    )
      ctx.addIssue({
        code: "custom",
        path: ["admissionMode"],
        message: "Admission mode, price and ticket URL must agree",
      });
    if (input.endsAt && input.endsAt <= input.startsAt)
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "End must follow start",
      });
    if (
      input.schedule.length &&
      (input.schedule[0]?.startsAt !== input.startsAt ||
        input.schedule.at(-1)?.endsAt !== input.endsAt ||
        input.schedule.some(
          (slot, index) =>
            slot.endsAt <= slot.startsAt ||
            (index > 0 && slot.startsAt < input.schedule[index - 1]!.endsAt),
        ))
    )
      ctx.addIssue({
        code: "custom",
        path: ["schedule"],
        message:
          "Schedule must be ordered, complete and match the event start/end",
      });
    if ((input.latitude === null) !== (input.longitude === null))
      ctx.addIssue({
        code: "custom",
        path: ["latitude"],
        message: "Supply both coordinates or neither",
      });
  });

export const localImportPreviewSchema = z
  .object({
    candidates: z
      .array(
        importCandidateSchema.refine(
          (row) => row.source === "LOCAL_LISTING",
          "Only manually researched local listings are accepted here",
        ),
      )
      .min(1)
      .max(50),
  })
  .strict();

export const importDraftsSchema = z
  .object({
    candidates: z.array(importCandidateSchema).min(1).max(50),
  })
  .strict();

export const discoverySearchSchema = z
  .object({
    radiusMiles: z.number().int().min(10).max(100).default(50),
    days: z.number().int().min(1).max(90).default(30),
    page: z.number().int().min(0).max(39).default(0),
  })
  .strict();

export const publishImportsSchema = z
  .object({
    confirmed: z.literal(true),
    events: z
      .array(
        z
          .object({
            id: z.uuid(),
            version: z.number().int().min(0).max(2147483646),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.events.map((event) => event.id)).size ===
      input.events.length,
    "Duplicate event IDs",
  );

export const updateImportSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int().min(0).max(2147483646),
    candidate: importCandidateSchema,
    mode: z.enum(["ENRICH", "REPLACE"]),
    confirmed: z.literal(true),
  })
  .strict();
