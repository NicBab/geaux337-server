import { importCandidateSchema } from "./imports.schemas.js";
import type { ImportCandidate } from "./imports.types.js";

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value];
const normalized = (value: unknown) =>
  typeof value === "string"
    ? value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
    : "";
const text = (value: unknown) =>
  typeof value === "string"
    ? value
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";
function https(value: unknown, base: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href.length <= 2048
      ? url.href
      : null;
  } catch {
    return null;
  }
}
function nodes(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 8) return [];
  if (Array.isArray(value))
    return value.flatMap((item) => nodes(item, depth + 1));
  const row = object(value);
  if (!row) return [];
  return [
    row,
    ...nodes(row["@graph"], depth + 1),
    ...nodes(row.itemListElement, depth + 1),
    ...nodes(row.item, depth + 1),
  ];
}
function matchesStart(value: unknown, row: ImportCandidate): boolean {
  if (typeof value !== "string") return false;
  if (/(?:Z|[+-]\d\d:\d\d)$/i.test(value))
    return Date.parse(value) === Date.parse(row.startsAt);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return false;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(row.startsAt));
  const field = (type: string) =>
    parts.find((part) => part.type === type)?.value;
  const central = `${field("year")}-${field("month")}-${field("day")}T${field("hour")}:${field("minute")}:${field("second")}`;
  return value.length === 16 ? central.startsWith(value) : central === value;
}
function meta(html: string, name: string): string | null {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries(
      [...match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
        (attribute) => [
          attribute[1]!.toLowerCase(),
          attribute[2] ?? attribute[3],
        ],
      ),
    );
    if (attrs.property === name && typeof attrs.content === "string")
      return attrs.content.replace(/&amp;/g, "&");
  }
  return null;
}

function cents(value: unknown): number | null {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+(\.\d{1,2})?$/.test(value))
  )
    return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100000
    ? Math.round(number * 100)
    : null;
}

// Extract only a uniquely matched Event node, never unrelated page images,
// generic site prices or prices guessed from event title.
export function enrichLocalListing(
  row: ImportCandidate,
  html: string,
): ImportCandidate {
  const candidates: Record<string, unknown>[] = [];
  for (const match of html.matchAll(
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    try {
      candidates.push(...nodes(JSON.parse(match[1]!)));
    } catch {
      /* malformed source */
    }
  }
  const matching = candidates.filter(
    (item) =>
      list(item["@type"]).some(
        (type) => typeof type === "string" && /(?:^|\/)\w*Event$/.test(type),
      ) &&
      normalized(item.name) === normalized(row.title) &&
      matchesStart(item.startDate, row),
  );
  if (matching.length !== 1) return row;
  const item = matching[0]!;
  if (
    typeof item.eventStatus === "string" &&
    !item.eventStatus.endsWith("EventScheduled")
  )
    return row;
  const eventMetaMatch =
    normalized(meta(html, "og:title")) === normalized(row.title);
  const image =
    list(item.image)
      .flatMap((value) => {
        const image = object(value);
        return [https(image?.contentUrl ?? image?.url ?? value, row.sourceUrl)];
      })
      .find(Boolean) ??
    (eventMetaMatch ? https(meta(html, "og:image"), row.sourceUrl) : null);
  const offers = list(item.offers)
    .map(object)
    .filter((offer) => offer?.priceCurrency === "USD");
  const prices = offers.flatMap((offer) => {
    const value = cents(offer?.price ?? offer?.lowPrice);
    return value === null ? [] : [value];
  });
  const description = text(item.description);
  const doorMatches = [
    ...description.matchAll(
      /\$(\d+(?:\.\d{1,2})?)\s+(?:cover (?:charge )?)?(?:at the door|at door)\b|\b(?:door cover|door admission)\s*[:–-]?\s*\$(\d+(?:\.\d{1,2})?)/gi,
    ),
  ];
  const doorPrices = [
    ...new Set(
      doorMatches
        .map((match) => cents(match[1] ?? match[2]))
        .filter((value): value is number => value !== null && value > 0),
    ),
  ];
  const door =
    doorPrices.length > 0 ||
    /\b(?:pay|paid|cash|tickets? (?:sold|available)|admission (?:paid|sold)) (?:at the door|at door)\b/i.test(
      description,
    );
  const ticketUrl =
    offers
      .map((offer) => https(offer?.url, row.sourceUrl))
      .find((url) => url && url !== row.sourceUrl) ?? null;
  const link = row.ticketUrl ?? (door ? null : ticketUrl);
  const price =
    row.priceCents ??
    (item.isAccessibleForFree === true
      ? 0
      : door && !link
        ? doorPrices.length === 1
          ? doorPrices[0]!
          : null
        : prices.length
          ? Math.min(...prices)
          : null);
  const mode =
    row.admissionMode && row.admissionMode !== "UNKNOWN"
      ? row.admissionMode
      : link
        ? "EXTERNAL"
        : price === 0
          ? "NONE"
          : door
            ? "AT_DOOR"
            : "UNKNOWN";
  const end =
    typeof item.endDate === "string" &&
    /(?:Z|[+-]\d\d:\d\d)$/i.test(item.endDate) &&
    Number.isFinite(Date.parse(item.endDate)) &&
    Date.parse(item.endDate) > Date.parse(row.startsAt)
      ? new Date(item.endDate).toISOString()
      : null;
  const organizer = list(item.organizer)
    .map(object)
    .map((org) => text(org?.name))
    .find(Boolean);
  const age = text(item.typicalAgeRange);
  const result = importCandidateSchema.safeParse({
    ...row,
    endsAt: row.endsAt ?? end,
    hostName: row.hostName ?? (organizer ? organizer.slice(0, 160) : null),
    description: row.description || description.slice(0, 2000),
    ageInfo: row.ageInfo ?? (age ? age.slice(0, 100) : null),
    imageUrl: row.imageUrl ?? image,
    priceCents: price,
    ticketUrl: link,
    admissionMode: mode,
  });
  return result.success
    ? result.data
    : { ...row, imageUrl: row.imageUrl ?? image };
}

export function createLocalListingEnricher(
  read: (url: string) => Promise<string | null>,
) {
  return async (rows: ImportCandidate[]): Promise<ImportCandidate[]> => {
    const cache = new Map<string, Promise<string | null>>();
    const result: ImportCandidate[] = [];
    // Bounded batches to avoid flooding small local venue websites.
    for (let index = 0; index < rows.length; index += 4) {
      result.push(
        ...(await Promise.all(
          rows.slice(index, index + 4).map(async (row) => {
            if (row.source !== "LOCAL_LISTING") return row;
            let page = cache.get(row.sourceUrl);
            if (!page) {
              page = read(row.sourceUrl).catch(() => null);
              cache.set(row.sourceUrl, page);
            }
            const html = await page;
            return html ? enrichLocalListing(row, html) : row;
          }),
        )),
      );
    }
    return result;
  };
}
