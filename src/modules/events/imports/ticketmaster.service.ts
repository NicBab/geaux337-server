import { z } from "zod";
import { importCandidateSchema } from "./imports.schemas.js";
import type { ImportCandidate, ImportSearch } from "./imports.types.js";

const named = z.object({ name: z.string().optional() });
const venue = z.object({
  name: z.string().optional(),
  city: named.optional(),
  state: z.object({ stateCode: z.string() }).optional(),
  country: z.object({ countryCode: z.string() }).optional(),
  address: z.object({ line1: z.string().optional() }).optional(),
  location: z
    .object({ latitude: z.string(), longitude: z.string() })
    .optional(),
});
const event = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  test: z.boolean().optional(),
  dates: z.object({
    status: z.object({ code: z.string() }),
    start: z.object({
      dateTime: z.string().optional(),
      dateTBD: z.boolean().optional(),
      dateTBA: z.boolean().optional(),
      timeTBA: z.boolean().optional(),
      noSpecificTime: z.boolean().optional(),
    }),
    end: z
      .object({
        dateTime: z.string().optional(),
        approximate: z.boolean().optional(),
        noSpecificTime: z.boolean().optional(),
      })
      .optional(),
  }),
  classifications: z
    .array(
      z.object({
        primary: z.boolean().optional(),
        segment: named.optional(),
        genre: named.optional(),
      }),
    )
    .optional(),
  promoter: named.optional(),
  info: z.string().optional(),
  images: z
    .array(
      z.object({
        url: z.string(),
        width: z.number().optional(),
        height: z.number().optional(),
        fallback: z.boolean().optional(),
      }),
    )
    .optional(),
  priceRanges: z
    .array(
      z.object({
        currency: z.string(),
        min: z.number().finite().nonnegative(),
      }),
    )
    .optional(),
  _embedded: z.object({ venues: z.array(venue) }).optional(),
});
const pageSchema = z.object({
  _embedded: z.object({ events: z.array(z.unknown()).max(50) }).optional(),
  page: z.object({
    number: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
const category = (segment: string | undefined, genre: string | undefined) => {
  if (genre?.toLowerCase() === "family") return "FAMILY";
  switch (segment?.toLowerCase()) {
    case "music":
      return "MUSIC";
    case "sports":
      return "SPORTS";
    case "arts & theatre":
      return "ARTS";
    default:
      return "ARTS";
  }
};
function normalize(
  row: unknown,
  now: Date,
  until: Date,
): ImportCandidate | null {
  const parsed = event.safeParse(row);
  if (!parsed.success) return null;
  const value = parsed.data;
  const start = value.dates.start;
  const place = value._embedded?.venues[0];
  if (
    value.test ||
    !["onsale", "offsale"].includes(value.dates.status.code) ||
    start.dateTBD ||
    start.dateTBA ||
    start.timeTBA ||
    start.noSpecificTime ||
    !start.dateTime ||
    !Number.isFinite(Date.parse(start.dateTime)) ||
    Date.parse(start.dateTime) <= now.getTime() ||
    Date.parse(start.dateTime) > until.getTime() ||
    !place?.city?.name ||
    place.state?.stateCode !== "LA" ||
    place.country?.countryCode !== "US"
  )
    return null;
  const end = value.dates.end;
  const knownEnd =
    end?.dateTime &&
    !end.approximate &&
    !end.noSpecificTime &&
    Number.isFinite(Date.parse(end.dateTime)) &&
    Date.parse(end.dateTime) > Date.parse(start.dateTime)
      ? end.dateTime
      : null;
  const classification =
    value.classifications?.find((item) => item.primary) ??
    value.classifications?.[0];
  const prices = (value.priceRanges ?? [])
    .filter((price) => price.currency === "USD")
    .map((price) => Math.round(price.min * 100));
  const lat = place.location?.latitude?.trim()
    ? Number(place.location.latitude)
    : NaN;
  const lon = place.location?.longitude?.trim()
    ? Number(place.location.longitude)
    : NaN;
  const located =
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180;
  const imageUrl =
    (value.images ?? [])
      .filter((image) => {
        try {
          const url = new URL(image.url);
          return (
            !image.fallback &&
            url.protocol === "https:" &&
            !url.username &&
            !url.password
          );
        } catch {
          return false;
        }
      })
      .sort((a, b) => {
        const score = (image: typeof a) =>
          Math.min(image.width ?? 0, 1920) +
          ((image.width ?? 0) > (image.height ?? Infinity) ? 3000 : 0);
        return score(b) - score(a);
      })[0]?.url ?? null;
  const candidate = importCandidateSchema.safeParse({
    source: "TICKETMASTER",
    externalId: value.id,
    sourceUrl: value.url,
    title: value.name,
    hostName: value.promoter?.name || null,
    description: value.info?.trim().slice(0, 2000) ?? "",
    category: category(
      classification?.segment?.name,
      classification?.genre?.name,
    ),
    startsAt: start.dateTime,
    endsAt: knownEnd,
    venueName: place.name || null,
    address: place.address?.line1 || null,
    city: place.city.name,
    latitude: located ? lat : null,
    longitude: located ? lon : null,
    priceCents: prices.length ? Math.min(...prices) : null,
    ticketUrl: value.url,
    imageUrl,
    admissionMode: "EXTERNAL",
  });
  return candidate.success ? candidate.data : null;
}

export function createTicketmasterDiscovery(
  apiKey: string,
  request: typeof fetch = fetch,
): ImportSearch {
  return async (input, now) => {
    const until = new Date(now.getTime() + input.days * 86400000);
    const iso = (value: Date) => value.toISOString().replace(/\.\d{3}Z$/, "Z");
    // Only this fixed vendor endpoint is ever fetched. No redirects or admin-
    // supplied target URLs; the secret never reaches the browser.
    const url = new URL(
      "https://app.ticketmaster.com/discovery/v2/events.json",
    );
    url.search = new URLSearchParams({
      apikey: apiKey,
      latlong: "30.2241,-92.0198",
      radius: String(input.radiusMiles),
      unit: "miles",
      countryCode: "US",
      stateCode: "LA",
      startDateTime: iso(now),
      endDateTime: iso(until),
      includeTBA: "no",
      includeTBD: "no",
      includeTest: "no",
      sort: "date,asc",
      size: "25",
      page: String(input.page),
    }).toString();
    const response = await request(url, {
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("Ticketmaster discovery request failed");
    const data = pageSchema.parse(await response.json());
    const candidates: ImportCandidate[] = [];
    const ids = new Set<string>();
    let skipped = 0;
    for (const raw of data._embedded?.events ?? []) {
      const candidate = normalize(raw, now, until);
      if (!candidate || ids.has(candidate.externalId)) {
        skipped++;
        continue;
      }
      ids.add(candidate.externalId);
      candidates.push(candidate);
    }
    return {
      candidates,
      skipped,
      nextPage:
        data.page.number + 1 < Math.min(data.page.totalPages, 40)
          ? data.page.number + 1
          : null,
    };
  };
}
