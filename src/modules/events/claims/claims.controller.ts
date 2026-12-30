import type { Request, RequestHandler } from "express";
import { OrganizerError } from "../../organizers/organizers.service.js";
import { ClaimConflict } from "./claims.repository.js";
import { ClaimError, type ClaimService } from "./claims.service.js";
import {
  claimId,
  claimInput,
  bulkClaimInput,
  reviewClaimInput,
  claimsQuery,
} from "./claims.schemas.js";
import type { z } from "zod";

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ClaimError(400, "Invalid claim input.");
  return result.data;
}
function handle(
  work: (subject: string, req: Request) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    if (!req.verifiedClerkUserId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      res.json(await work(req.verifiedClerkUserId, req));
    } catch (error) {
      if (error instanceof ClaimError || error instanceof OrganizerError)
        res.status(error.status).json({ error: error.message });
      else if (error instanceof ClaimConflict)
        res.status(409).json({ error: error.message });
      else next(error);
    }
  };
}
export function claimControllers(service: ClaimService) {
  return {
    submit: handle((s, r) => service.submit(s, parse(claimInput, r.body))),
    mine: handle((s, r) => service.mine(s, parse(claimsQuery, r.query).page)),
    finalize: handle((s) => service.finalize(s)),
    venues: handle((s) => service.venues(s)),
    candidates: handle((s, r) =>
      service.candidates(s, parse(claimId, r.params.id)),
    ),
    bulk: handle((s, r) => service.bulk(s, parse(bulkClaimInput, r.body))),
    adminList: handle((s, r) =>
      service.adminList(s, parse(claimsQuery, r.query)),
    ),
    review: handle((s, r) =>
      service.review(
        s,
        parse(claimId, r.params.id),
        parse(reviewClaimInput, r.body),
      ),
    ),
  };
}
