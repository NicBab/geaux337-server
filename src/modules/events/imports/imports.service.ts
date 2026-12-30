import { createHash } from "node:crypto";
import type { EventInput } from "../events.types.js";
import type { ImportCandidate, ImportMetadata } from "./imports.types.js";

export function importMetadata(
  row: ImportCandidate,
  now: Date,
): ImportMetadata {
  // Source IDs identify occurrences, not reusable calendar pages. For local
  // sources, namespace the stable occurrence ID by the source website.
  const namespace =
    row.source === "LOCAL_LISTING"
      ? new URL(row.sourceUrl).hostname.toLowerCase()
      : "ticketmaster";
  return {
    importKey: createHash("sha256")
      .update(JSON.stringify([row.source, namespace, row.externalId]))
      .digest("hex"),
    importSource: row.source,
    importSourceUrl: row.sourceUrl,
    importedAt: now,
  };
}

export function importDraftContent(row: ImportCandidate): EventInput {
  const mode =
    row.admissionMode ??
    (row.ticketUrl ? "EXTERNAL" : row.priceCents === 0 ? "NONE" : "UNKNOWN");
  return {
    title: row.title,
    description: row.description,
    category: row.category,
    startsAt: new Date(row.startsAt),
    schedule: row.schedule.map((slot) => ({
      startsAt: new Date(slot.startsAt),
      endsAt: new Date(slot.endsAt),
    })),
    endsAt: row.endsAt ? new Date(row.endsAt) : null,
    venueName: row.venueName ?? "",
    address: row.address ?? "",
    city: row.city,
    ageInfo: row.ageInfo ?? "Not confirmed",
    imageUrl: row.imageUrl,
    imageId: null,
    websiteUrl: row.sourceUrl,
    latitude: row.latitude,
    longitude: row.longitude,
    ticketMode: mode,
    ticketUrl: row.ticketUrl,
    priceCents: row.priceCents,
    capacity: null,
    maxPerOrder: null,
    requestedPromotionPlan: "STANDARD",
    intent: "DRAFT",
  };
}

export function missingImportFacts(row: ImportCandidate): string[] {
  return [
    ...(row.hostName ? [] : ["Organizer"]),
    ...(row.description ? [] : ["Description"]),
    ...(row.endsAt ? [] : ["End time"]),
    ...(row.venueName && row.address ? [] : ["Venue/address"]),
    ...(row.ageInfo ? [] : ["Age guidance"]),
    ...(row.imageUrl ? [] : ["Cover image"]),
    ...(row.priceCents === null ? ["Admission price"] : []),
    ...(importDraftContent(row).ticketMode === "UNKNOWN"
      ? ["Admission method"]
      : []),
  ];
}

export function isImportExpired(row: ImportCandidate, now: Date): boolean {
  return new Date(row.endsAt ?? row.startsAt) <= now;
}
