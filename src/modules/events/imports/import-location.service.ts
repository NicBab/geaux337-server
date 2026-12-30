import type { LocationSearch } from "../../../platform/geocoding.js";

type Location = Awaited<ReturnType<LocationSearch>>[number];
type Address = {
  address: string | null;
  city: string;
  latitude: number | null;
  longitude: number | null;
};

const equivalents: Record<string, string> = {
  street: "st",
  avenue: "ave",
  road: "rd",
  boulevard: "blvd",
  drive: "dr",
  lane: "ln",
  court: "ct",
  place: "pl",
  highway: "hwy",
  parkway: "pkwy",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  northeast: "ne",
  northwest: "nw",
  southeast: "se",
  southwest: "sw",
};

function streetKey(address: string) {
  return address
    .toLowerCase()
    .replace(/\./g, "")
    .trim()
    .split(/\s+/)
    .map((word) => equivalents[word] ?? word)
    .join(" ");
}

// Accept a trailing city/state/ZIP from publisher addresses, but never strip
// unit numbers or other potentially distinguishing street-level information.
function streetAddress(address: string, city: string) {
  const parts = address.split(",").map((part) => part.trim());
  if (
    parts.length > 1 &&
    parts[1]?.toLowerCase() === city.toLowerCase() &&
    parts
      .slice(2)
      .every((part) =>
        /^(?:la|louisiana)(?:\s+\d{5}(?:-\d{4})?)?$|^\d{5}(?:-\d{4})?$|^(?:us|usa|united states)$/i.test(
          part,
        ),
      )
  )
    return parts[0]!;
  return address.trim();
}

export function sameImportAddress(a: string, b: string, city: string) {
  return (
    streetKey(streetAddress(a, city)) === streetKey(streetAddress(b, city))
  );
}

// A per-operation cache avoids repeated requests for events at the same venue.
// No city/street centroids, approximate number matches, or ambiguous pins.
export function createImportLocationResolver(search?: LocationSearch) {
  const cache = new Map<string, Promise<Location | null>>();
  async function lookup(
    address: string,
    city: string,
  ): Promise<Location | null> {
    const street = streetAddress(address, city);
    if (!search || !/^\d+[a-z]?\s+\S/i.test(street)) return null;
    const key = city.toLowerCase() + "|" + streetKey(street);
    let pending = cache.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const results = await search({ address: street, city });
          const exact = results.filter(
            (row) =>
              row.city.toLowerCase() === city.toLowerCase() &&
              sameImportAddress(row.address, street, city) &&
              Number.isFinite(row.latitude) &&
              Math.abs(row.latitude) <= 90 &&
              Number.isFinite(row.longitude) &&
              Math.abs(row.longitude) <= 180,
          );
          const unique = new Map(
            exact.map((row) => [row.latitude + "|" + row.longitude, row]),
          );
          return unique.size === 1 ? [...unique.values()][0]! : null;
        } catch {
          return null;
        }
      })();
      cache.set(key, pending);
    }
    return pending;
  }
  async function resolve<T extends Address>(row: T): Promise<T> {
    if (!row.address || row.latitude !== null || row.longitude !== null)
      return row;
    const match = await lookup(row.address, row.city);
    return match
      ? { ...row, latitude: match.latitude, longitude: match.longitude }
      : row;
  }
  async function resolveMany<T extends Address>(rows: T[]): Promise<T[]> {
    const result: T[] = [];
    // Bound concurrent provider requests even for a batch of distinct venues.
    for (let index = 0; index < rows.length; index += 5)
      result.push(
        ...(await Promise.all(rows.slice(index, index + 5).map(resolve))),
      );
    return result;
  }
  return { resolve, resolveMany };
}
