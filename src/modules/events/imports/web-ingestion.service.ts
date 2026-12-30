import { flyerResultSchema, type FlyerProviderInput } from "./flyer.schemas.js";
import { z } from "zod";
import {
  googleResultSchema,
  type GoogleDiscoveryInput,
} from "./google-discovery.schemas.js";
import { importCandidateSchema } from "./imports.schemas.js";

export const webDiscoverySchema = z
  .object({
    sourceId: z.string().regex(/^[a-z0-9-]{1,64}$/),
    days: z.number().int().min(1).max(90),
  })
  .strict();

const sourcesSchema = z
  .object({
    sources: z
      .array(
        z
          .object({
            id: webDiscoverySchema.shape.sourceId,
            name: z.string().min(1).max(160),
            kind: z.enum(["VENUE", "PUBLISHER"]),
            url: z.url().nullable(),
            status: z.enum([
              "PENDING_ADAPTER",
              "AUTHORIZATION_REQUIRED",
              "ENABLED",
            ]),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();

const resultSchema = z
  .object({
    candidates: z
      .array(
        importCandidateSchema.refine((row) => row.source === "LOCAL_LISTING"),
      )
      .max(50),
    skipped: z.number().int().min(0).max(1000),
  })
  .strict();

const sourceHosts: Readonly<Record<string, string>> = {
  rocknbowl: "www.rocknbowl.com",
  "lafayette-comedy": "www.lafayettecomedy.com",
  "moncus-park": "moncuspark.org",
  cajundome: "www.cajundome.com",
  "heymann-center": "www.heymanncenter.com",
  "hideaway-on-lee": "www.hideawayonlee.com",
  "adopted-dog": "adopteddogbrewing.com",
  "acadiana-center-for-the-arts": "acadianacenterforthearts.org",
  "lafayette-travel": "www.lafayettetravel.com",
  "parc-sans-souci": "www.downtownlafayette.org",
  "parc-international": "www.downtownlafayette.org",
  "good-vibes": "www.socialentertainment.net",
  "chez-la-fete": "www.chezlafete.com",
  "social-entertainment": "www.socialentertainment.net",
};

export function createWebIngestion(
  origin: string,
  token: string,
  fetcher = fetch,
) {
  async function request(
    path:
      | "/v1/sources"
      | "/v1/discover"
      | "/v1/google-discover"
      | "/v1/flyer-extract",
    input?:
      | z.infer<typeof webDiscoverySchema>
      | GoogleDiscoveryInput
      | FlyerProviderInput,
  ) {
    const response = await fetcher(origin + path, {
      method: input ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        ...(input ? { "Content-Type": "application/json" } : {}),
      },
      body: input ? JSON.stringify(input) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(input ? 75000 : 10000),
    });
    if (!response.ok || !response.body)
      throw new Error("Ingestion unavailable");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 1024 * 1024)
          throw new Error("Ingestion response too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }
  return {
    async sources() {
      return sourcesSchema.parse(await request("/v1/sources"));
    },
    async extractFlyer(input: FlyerProviderInput) {
      return flyerResultSchema.parse(await request("/v1/flyer-extract", input));
    },
    async discoverGoogle(input: GoogleDiscoveryInput) {
      const result = googleResultSchema.parse(
        await request("/v1/google-discover", input),
      );
      if (
        input.city !== "Acadiana" &&
        result.candidates.some((row) => row.city !== input.city)
      )
        throw new Error("Unexpected event location");
      return result;
    },
    async discover(input: z.infer<typeof webDiscoverySchema>) {
      const host = sourceHosts[input.sourceId];
      if (!Object.hasOwn(sourceHosts, input.sourceId) || !host)
        throw new Error("Unsupported website adapter");
      const result = resultSchema.parse(await request("/v1/discover", input));
      if (
        result.candidates.some(
          (row) => new URL(row.sourceUrl).hostname !== host,
        )
      )
        throw new Error("Unexpected publisher");
      return result;
    },
  };
}

export type WebIngestion = ReturnType<typeof createWebIngestion>;
