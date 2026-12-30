import type { ImportCandidate } from "./imports.types.js";
import { missingImportFacts } from "./imports.service.js";

export function automationMissingFacts(row: ImportCandidate, now: Date) {
  const missing = missingImportFacts(row);
  if (row.latitude === null || row.longitude === null)
    missing.push("Verified map pin");
  if (new Date(row.startsAt) <= now) missing.push("Future start time");
  return missing;
}

export function occurrenceText(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function possibleAutomationDuplicate(
  row: ImportCandidate,
  events: {
    id: string;
    title: string;
    venueName: string;
    startsAt: Date | null;
  }[],
) {
  const title = occurrenceText(row.title);
  const venue = occurrenceText(row.venueName ?? "");
  const startsAt = new Date(row.startsAt).getTime();
  return (
    events.length >= 101 ||
    events.some((event) => {
      const existingTitle = occurrenceText(event.title);
      const sameVenue = !!venue && venue === occurrenceText(event.venueName);
      const minutes =
        Math.abs((event.startsAt?.getTime() ?? 0) - startsAt) / 60000;
      return title === existingTitle || (sameVenue && minutes <= 15);
    })
  );
}
