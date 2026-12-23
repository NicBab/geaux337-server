import { z } from "zod";

const result = z.object({
  formatted: z.string().trim().min(1).max(500),
  street: z.string().trim().min(1).max(250),
  housenumber: z.string().trim().min(1).max(40),
  city: z.string().trim().min(1).max(100),
  state_code: z.literal("LA"),
  country_code: z.literal("us"),
  result_type: z.enum(["building", "amenity"]),
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
});
const responseSchema = z.object({ results: z.array(z.unknown()).max(10) });

export type LocationSearch = (input: {
  address: string;
  city: string;
}) => Promise<
  {
    label: string;
    address: string;
    city: string;
    latitude: number;
    longitude: number;
  }[]
>;

// Only confirmed street-level premises in the selected Louisiana city are
// suggested. Never silently substitute a street or city centroid.
export function createGeoapifyLocationSearch(
  apiKey: string,
  request: typeof fetch = fetch,
): LocationSearch {
  return async ({ address, city }) => {
    const url = new URL("https://api.geoapify.com/v1/geocode/autocomplete");
    url.search = new URLSearchParams({
      text: `${address}, ${city}, Louisiana`,
      filter: "countrycode:us",
      bias: "proximity:-92.0198,30.2241",
      format: "json",
      limit: "8",
      apiKey,
    }).toString();
    const response = await request(url, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("Address search failed");
    const { results } = responseSchema.parse(await response.json());
    const unique = new Map<
      string,
      Awaited<ReturnType<LocationSearch>>[number]
    >();
    for (const item of results) {
      const parsed = result.safeParse(item);
      if (!parsed.success) continue;
      const row = parsed.data;
      if (row.city.toLowerCase() !== city.toLowerCase()) continue;
      const address = `${row.housenumber} ${row.street}`;
      if (address.length > 300) continue;
      const key = `${address.toLowerCase()}|${row.lat}|${row.lon}`;
      unique.set(key, {
        label: row.formatted,
        address,
        city,
        latitude: row.lat,
        longitude: row.lon,
      });
    }
    return [...unique.values()].slice(0, 5);
  };
}
