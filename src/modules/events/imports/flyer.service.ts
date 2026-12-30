import { createHash } from "node:crypto";
import {
  maxImageBytes,
  optimizeImage,
  InvalidImageError,
} from "../../../platform/image-processing.js";
import { occurrenceText } from "./automation-policy.js";
import type { ImportCandidate } from "./imports.types.js";

export async function readFlyer(value: string) {
  const bytes = Buffer.from(value, "base64");
  if (
    bytes.length > maxImageBytes ||
    !bytes.length ||
    bytes.toString("base64") !== value
  )
    throw new InvalidImageError(
      "Choose a valid JPEG, PNG or WebP image up to 10 MB.",
    );
  const optimized = await optimizeImage(bytes);
  const image = optimized.variants.find((variant) => variant.width === 1600);
  if (!image) throw new InvalidImageError("Unable to normalize flyer.");
  return {
    bytes: image.data,
    hash: createHash("sha256").update(bytes).digest("hex"),
  };
}

export function flyerCandidates(
  rows: ImportCandidate[],
  sourceUrl: string | null,
  hash: string,
) {
  return rows.map((row) => ({
    ...row,
    sourceUrl: sourceUrl ?? "https://geaux337.com/#flyer-" + hash,
    externalId:
      "flyer-" +
      createHash("sha256")
        .update(
          JSON.stringify([
            occurrenceText(row.title),
            occurrenceText(row.city),
            occurrenceText(row.venueName ?? ""),
            row.startsAt,
          ]),
        )
        .digest("hex"),
  }));
}

export function centralDate(now: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
