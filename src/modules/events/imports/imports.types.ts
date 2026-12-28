import type { z } from "zod";
import type {
  discoverySearchSchema,
  importCandidateSchema,
} from "./imports.schemas.js";

export type ImportCandidate = z.infer<typeof importCandidateSchema>;
export type DiscoverySearch = z.infer<typeof discoverySearchSchema>;
export type ImportMetadata = {
  importKey: string;
  importSource: ImportCandidate["source"];
  importSourceUrl: string;
  importedAt: Date;
};
export type ImportSearch = (
  input: DiscoverySearch,
  now: Date,
) => Promise<{
  candidates: ImportCandidate[];
  skipped: number;
  nextPage: number | null;
}>;
