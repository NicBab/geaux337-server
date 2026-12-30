import type { z } from "zod";
import type { AuthService } from "../../auth/auth.service.js";
import type { OrganizerService } from "../../organizers/organizers.service.js";
import type { ClaimRepository } from "./claims.repository.js";
import { ClaimConflict } from "./claims.repository.js";
import type {
  claimInput,
  bulkClaimInput,
  reviewClaimInput,
  claimsQuery,
} from "./claims.schemas.js";

export class ClaimError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createClaimService(options: {
  repository: ClaimRepository;
  auth: AuthService;
  organizers: OrganizerService;
  adminSubjects: readonly string[];
  clock?: () => Date;
}) {
  const { repository, auth, organizers } = options;
  const clock = options.clock ?? (() => new Date());
  const requireAdmin = (subject: string) => {
    if (!options.adminSubjects.includes(subject))
      throw new ClaimError(403, "Platform administrator access required");
  };
  async function finalize(subject: string) {
    const user = await auth.ensureIdentity(subject);
    if (!(await repository.owner(user.id)))
      return { transferred: 0, blocked: 0 };
    let transferred = 0,
      blocked = 0;
    for (const claim of await repository.approved(user.id)) {
      try {
        if (await repository.transfer(claim.id, clock())) transferred++;
      } catch (error) {
        if (!(error instanceof ClaimConflict)) throw error;
        blocked++;
      }
    }
    return { transferred, blocked };
  }
  return {
    async submit(subject: string, input: z.infer<typeof claimInput>) {
      const user = await auth.ensureIdentity(subject);
      if (!(await repository.candidate(input.eventId, clock())))
        throw new ClaimError(404, "Claimable event not found.");
      const application = await repository.application(user.id);
      if (!application) {
        if (!input.application)
          throw new ClaimError(
            400,
            "Complete the organizer application and SMS consent.",
          );
        await organizers.apply(subject, input.application);
      } else if (application.status === "REJECTED") {
        throw new ClaimError(
          403,
          "Organizer application was rejected. Contact Geaux337.",
        );
      }
      const claims = await repository.submit(
        {
          userId: user.id,
          eventIds: [input.eventId],
          relationship: input.relationship,
          evidence: input.evidence,
          officialUrl: input.officialUrl,
          requestVenueVerification: input.requestVenueVerification,
        },
        clock(),
      );
      return { claims };
    },
    async mine(subject: string, page: number) {
      const user = await auth.ensureIdentity(subject);
      return {
        claims: await repository.listMine(user.id, page),
        page,
        pageSize: 50,
      };
    },
    async venues(subject: string) {
      const user = await auth.ensureIdentity(subject);
      if (!(await repository.owner(user.id)))
        throw new ClaimError(403, "Active organizer owner required.");
      return { venues: await repository.venues(user.id) };
    },
    async candidates(subject: string, venueId: string) {
      const user = await auth.ensureIdentity(subject);
      const events = await repository.venueCandidates(
        user.id,
        venueId,
        clock(),
      );
      if (!events) throw new ClaimError(404, "Verified venue not found.");
      return { events };
    },
    async bulk(subject: string, input: z.infer<typeof bulkClaimInput>) {
      const user = await auth.ensureIdentity(subject);
      if (!(await repository.owner(user.id)))
        throw new ClaimError(403, "Active organizer owner required.");
      return {
        claims: await repository.submit(
          {
            userId: user.id,
            venueId: input.venueId,
            eventIds: input.eventIds,
            relationship: input.relationship,
            evidence: input.evidence,
            officialUrl: input.officialUrl,
            requestVenueVerification: false,
          },
          clock(),
        ),
      };
    },
    async adminList(subject: string, input: z.infer<typeof claimsQuery>) {
      requireAdmin(subject);
      return repository.listAdmin(
        input.status === "all" ? undefined : input.status,
        input.page,
      );
    },
    async review(
      subject: string,
      id: string,
      input: z.infer<typeof reviewClaimInput>,
    ) {
      requireAdmin(subject);
      const admin = await auth.ensureIdentity(subject);
      const claim = await repository.review(
        id,
        admin.id,
        input.decision,
        input.reason,
        input.verifyVenue,
        clock(),
      );
      // Claim review is independent of organizer approval; the existing admin
      // organizer workflow sends the existing verified-phone SMS activation.
      if (
        claim.status === "APPROVED" &&
        claim.application.status === "ACTIVE"
      ) {
        try {
          const transferred = await repository.transfer(id, clock());
          return { claim: transferred ?? claim };
        } catch (error) {
          if (!(error instanceof ClaimConflict)) throw error;
          return { claim, transferBlocked: true };
        }
      }
      return { claim };
    },
    finalize,
  };
}
export type ClaimService = ReturnType<typeof createClaimService>;
