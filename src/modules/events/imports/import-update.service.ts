import { sameImportAddress } from "./import-location.service.js";
import type { EventInput } from "../events.types.js";
import type { ImportCandidate, ImportUpdateMode } from "./imports.types.js";
import { importDraftContent } from "./imports.service.js";

type ExistingListing = Omit<EventInput, "intent" | "imageId"> & {
  hostName: string;
  imageId: string | null;
  status: "DRAFT" | "PUBLISHED";
};

type Change = { label: string; before: string | null; after: string | null };

export function planImportUpdate(
  current: ExistingListing,
  row: ImportCandidate,
  mode: ImportUpdateMode,
) {
  const candidate = importDraftContent(row);
  const input: EventInput = {
    title: current.title,
    description: current.description,
    category: current.category,
    startsAt: current.startsAt,
    endsAt: current.endsAt,
    schedule: current.schedule,
    venueName: current.venueName,
    address: current.address,
    city: current.city,
    ageInfo: current.ageInfo,
    imageUrl: current.imageUrl,
    imageId: current.imageId,
    websiteUrl: current.websiteUrl,
    latitude: current.latitude,
    longitude: current.longitude,
    ticketMode: current.ticketMode,
    ticketUrl: current.ticketUrl,
    priceCents: current.priceCents,
    capacity: current.capacity,
    maxPerOrder: current.maxPerOrder,
    requestedPromotionPlan: current.requestedPromotionPlan,
    intent: current.status === "PUBLISHED" ? "PUBLISH" : "DRAFT",
  };
  let hostName = current.hostName;
  const changes: Change[] = [];
  const display = (
    value: string | number | Date | null | undefined,
  ): string | null =>
    value instanceof Date
      ? value.toISOString()
      : value == null || value === ""
        ? null
        : String(value);
  function record(
    label: string,
    previous: string | number | Date | null | undefined,
    next: string | number | Date | null | undefined,
  ) {
    const before = display(previous);
    const after = display(next);
    if (before === after) return false;
    changes.push({ label, before, after });
    return true;
  }
  const replace = mode === "REPLACE";
  function text(
    field: "description" | "venueName" | "address" | "ageInfo" | "websiteUrl",
    label: string,
    supplied: string | null,
    missing = !input[field],
  ) {
    if (
      supplied &&
      (replace || missing) &&
      record(label, input[field], supplied)
    )
      input[field] = supplied;
  }
  text("description", "Description", row.description);
  text("venueName", "Venue", row.venueName);
  text("address", "Address", row.address);
  text(
    "ageInfo",
    "Age guidance",
    row.ageInfo,
    !input.ageInfo || input.ageInfo === "Not confirmed",
  );
  text("websiteUrl", "Listing website", row.sourceUrl);
  if (
    row.hostName &&
    (replace || !hostName || hostName === "Organizer not confirmed") &&
    record("Organizer", hostName, row.hostName)
  )
    hostName = row.hostName;

  // Never swap an administrator-uploaded managed cover for a scraped URL.
  if (
    !current.imageId &&
    row.imageUrl &&
    (replace || !input.imageUrl) &&
    record("Cover image", input.imageUrl, row.imageUrl)
  ) {
    input.imageUrl = row.imageUrl;
    input.imageId = null;
  }

  // The identified occurrence and any explicitly managed multi-day schedule stay intact.
  if (
    !current.schedule?.length &&
    candidate.endsAt &&
    (replace || !input.endsAt) &&
    record("End time", input.endsAt, candidate.endsAt)
  ) {
    input.endsAt = candidate.endsAt;
  }

  // Coordinate pairs describe the address, not the event identity.
  if (!sameImportAddress(input.address, current.address, current.city)) {
    const lat = row.latitude;
    const lon = row.longitude;
    if (
      record(
        "Map coordinates",
        current.latitude === null
          ? null
          : current.latitude + ", " + current.longitude,
        lat === null ? null : lat + ", " + lon,
      )
    ) {
      input.latitude = lat;
      input.longitude = lon;
    }
  } else if (
    row.latitude !== null &&
    row.longitude !== null &&
    input.latitude === null &&
    !!row.address &&
    sameImportAddress(input.address, row.address, current.city) &&
    record(
      "Map coordinates",
      input.latitude === null ? null : input.latitude + ", " + input.longitude,
      row.latitude + ", " + row.longitude,
    )
  ) {
    input.latitude = row.latitude;
    input.longitude = row.longitude;
  }

  // Admission is a coherent group. Unknown values must never clear a known amount or link.
  const nextMode = candidate.ticketMode;
  const sameMode = nextMode === current.ticketMode;
  const canChangeMethod =
    nextMode !== "UNKNOWN" &&
    (replace || current.ticketMode === "UNKNOWN") &&
    (current.priceCents === null ||
      candidate.priceCents !== null ||
      sameMode ||
      (current.ticketMode === "UNKNOWN" && current.priceCents > 0)) &&
    (replace ||
      current.priceCents === null ||
      candidate.priceCents === null ||
      candidate.priceCents === current.priceCents);
  if (canChangeMethod) {
    const amount = candidate.priceCents ?? current.priceCents;
    if (nextMode === "NONE" ? amount === 0 : amount !== 0) {
      if (record("Admission method", input.ticketMode, nextMode))
        input.ticketMode = nextMode;
      if (record("Ticket link", input.ticketUrl, candidate.ticketUrl))
        input.ticketUrl = candidate.ticketUrl;
      if (
        record(
          "Admission price (USD)",
          input.priceCents === null
            ? null
            : (input.priceCents / 100).toFixed(2),
          amount === null ? null : (amount / 100).toFixed(2),
        )
      )
        input.priceCents = amount;
    }
  } else if (
    candidate.priceCents !== null &&
    (replace || current.priceCents === null) &&
    (sameMode || nextMode === "UNKNOWN" || current.ticketMode === "UNKNOWN") &&
    (current.ticketMode === "NONE"
      ? candidate.priceCents === 0
      : candidate.priceCents > 0)
  ) {
    if (
      record(
        "Admission price (USD)",
        input.priceCents === null ? null : (input.priceCents / 100).toFixed(2),
        (candidate.priceCents / 100).toFixed(2),
      )
    )
      input.priceCents = candidate.priceCents;
  }
  return { input, hostName, changes };
}
