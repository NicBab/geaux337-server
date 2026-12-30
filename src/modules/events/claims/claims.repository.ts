import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";

export class ClaimConflict extends Error {}

const eventFields = {
  id: true,
  title: true,
  venueName: true,
  address: true,
  city: true,
  startsAt: true,
  endsAt: true,
  version: true,
  importSourceUrl: true,
  importSource: true,
  imageId: true,
  status: true,
} as const;

const claimFields = {
  id: true,
  eventId: true,
  eventVersion: true,
  venueName: true,
  venueAddress: true,
  venueCity: true,
  relationship: true,
  evidence: true,
  officialUrl: true,
  requestVenueVerification: true,
  status: true,
  reviewedAt: true,
  reviewedByUserId: true,
  reviewReason: true,
  verifyVenue: true,
  transferredAt: true,
  transferredOrganizationId: true,
  createdAt: true,
  history: {
    select: { status: true, reason: true, createdAt: true, actorUserId: true },
    orderBy: { createdAt: "asc" },
  },
  event: { select: eventFields },
  application: {
    select: {
      id: true,
      organization: true,
      contactEmail: true,
      status: true,
      userId: true,
    },
  },
} as const satisfies Prisma.EventClaimSelect;

export const eligible = (now: Date): Prisma.EventWhereInput => ({
  organizationId: null,
  importKey: { not: null },
  importSource: { not: null },
  status: "PUBLISHED",
  endsAt: { gt: now },
  archiveAt: { gt: now },
  ticketMode: { not: "NATIVE" },
});

const venueFilter = (venue: {
  venueName: string;
  address: string;
  city: string;
}): Prisma.EventWhereInput => ({
  venueName: { equals: venue.venueName, mode: "insensitive" },
  address: { equals: venue.address, mode: "insensitive" },
  city: { equals: venue.city, mode: "insensitive" },
});

const ownerScope = (userId: string): Prisma.OrganizationWhereInput => ({
  application: { status: "ACTIVE", userId },
  memberships: { some: { userId, role: "OWNER", revokedAt: null } },
});

export function createClaimRepository(prisma: PrismaClient) {
  async function atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: "Serializable",
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002"].includes(error.code)
      )
        throw new ClaimConflict(
          "Claim changed or already exists. Refresh and try again.",
        );
      throw error;
    }
  }
  return {
    application: (userId: string) =>
      prisma.organizerApplication.findUnique({
        where: { userId },
        select: { id: true, status: true },
      }),
    owner: (userId: string) =>
      prisma.organization.findFirst({
        where: ownerScope(userId),
        select: { id: true, name: true },
      }),
    candidate: (id: string, now: Date) =>
      prisma.event.findFirst({
        where: { id, ...eligible(now) },
        select: eventFields,
      }),
    listMine: (userId: string, page: number) =>
      prisma.eventClaim.findMany({
        where: { application: { userId } },
        select: claimFields,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 50,
        take: 50,
      }),
    listAdmin: async (
      status: Prisma.EventClaimWhereInput["status"],
      page: number,
    ) => {
      const where = { status };
      const [claims, total] = await prisma.$transaction([
        prisma.eventClaim.findMany({
          where,
          select: claimFields,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * 50,
          take: 50,
        }),
        prisma.eventClaim.count({ where }),
      ]);
      return { claims, total, page, pageSize: 50 };
    },
    detail: (id: string) =>
      prisma.eventClaim.findUnique({ where: { id }, select: claimFields }),
    approved: (userId: string) =>
      prisma.eventClaim.findMany({
        where: { application: { userId }, status: "APPROVED" },
        select: { id: true },
        take: 100,
      }),
    venues: (userId: string) =>
      prisma.verifiedEventVenue.findMany({
        where: { organization: ownerScope(userId) },
        select: { id: true, venueName: true, address: true, city: true },
        take: 100,
        orderBy: { venueName: "asc" },
      }),
    venueCandidates: async (userId: string, venueId: string, now: Date) => {
      const venue = await prisma.verifiedEventVenue.findFirst({
        where: { id: venueId, organization: ownerScope(userId) },
      });
      if (!venue) return null;
      return prisma.event.findMany({
        where: {
          ...eligible(now),
          ...venueFilter(venue),
          claims: {
            none: {
              application: { userId },
              status: { in: ["PENDING", "APPROVED"] },
            },
          },
        },
        select: eventFields,
        orderBy: { startsAt: "asc" },
        take: 100,
      });
    },
    submit: (
      input: {
        userId: string;
        eventIds: string[];
        venueId?: string;
        relationship: string;
        evidence: string;
        officialUrl: string;
        requestVenueVerification: boolean;
      },
      now: Date,
    ) =>
      atomic(async (tx) => {
        const application = await tx.organizerApplication.findUnique({
          where: { userId: input.userId },
        });
        if (!application || application.status === "REJECTED")
          throw new ClaimConflict("Organizer application is required.");
        if (
          application.status === "ACTIVE" &&
          !(await tx.organization.findFirst({
            where: ownerScope(input.userId),
          }))
        )
          throw new ClaimConflict("Active owner membership required.");
        const venue = input.venueId
          ? await tx.verifiedEventVenue.findFirst({
              where: {
                id: input.venueId,
                organization: ownerScope(input.userId),
              },
            })
          : null;
        if (input.venueId && !venue)
          throw new ClaimConflict("Verified venue not available.");
        const candidates = await tx.event.findMany({
          where: {
            id: { in: input.eventIds },
            ...eligible(now),
            ...(venue ? venueFilter(venue) : {}),
          },
          select: eventFields,
        });
        if (candidates.length !== input.eventIds.length)
          throw new ClaimConflict(
            "One or more events are no longer claimable.",
          );
        if (
          (await tx.eventClaim.count({
            where: {
              applicationId: application.id,
              status: { in: ["PENDING", "APPROVED"] },
            },
          })) +
            candidates.length >
          100
        )
          throw new ClaimConflict("Too many open claims; wait for review.");
        const claims = [];
        for (const event of candidates) {
          if (
            await tx.eventClaim.findFirst({
              where: {
                eventId: event.id,
                applicationId: application.id,
                status: { in: ["PENDING", "APPROVED"] },
              },
            })
          )
            throw new ClaimConflict(
              "A claim for this event is already awaiting review.",
            );
          claims.push(
            await tx.eventClaim.create({
              data: {
                eventId: event.id,
                applicationId: application.id,
                eventVersion: event.version,
                venueName: event.venueName,
                venueAddress: event.address,
                venueCity: event.city,
                relationship: input.relationship,
                evidence: input.evidence,
                officialUrl: input.officialUrl,
                requestVenueVerification: input.requestVenueVerification,
                history: {
                  create: { actorUserId: input.userId, status: "PENDING" },
                },
              },
              select: claimFields,
            }),
          );
        }
        return claims;
      }),
    // Conditional persistence: reviewer must see the same event version and
    // pending claim; no competing approval can reserve the same event.
    review: (
      id: string,
      reviewer: string,
      decision: "APPROVE" | "REJECT",
      reason: string,
      verifyVenue: boolean,
      now: Date,
    ) =>
      atomic(async (tx) => {
        const claim = await tx.eventClaim.findUnique({
          where: { id },
          include: { application: true },
        });
        if (
          !claim ||
          (claim.status !== "PENDING" &&
            !(decision === "REJECT" && claim.status === "APPROVED"))
        )
          throw new ClaimConflict("Claim is no longer reviewable.");
        if (decision === "APPROVE") {
          if (
            claim.application.status === "REJECTED" ||
            !(await tx.event.findFirst({
              where: {
                id: claim.eventId,
                version: claim.eventVersion,
                ...eligible(now),
              },
            }))
          )
            throw new ClaimConflict(
              "Event or application changed. Reject this claim and request a new one.",
            );
          if (
            verifyVenue &&
            (!claim.requestVenueVerification ||
              !claim.venueName.trim() ||
              !claim.venueAddress.trim() ||
              !claim.venueCity.trim())
          )
            throw new ClaimConflict(
              "Venue verification was not requested or location is incomplete.",
            );
          if (
            await tx.eventClaim.findFirst({
              where: {
                eventId: claim.eventId,
                status: { in: ["APPROVED", "TRANSFERRED"] },
              },
            })
          )
            throw new ClaimConflict(
              "Another claim has already been approved for this event.",
            );
        }
        const result = await tx.eventClaim.updateMany({
          where: { id, status: claim.status },
          data: {
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
            reviewedByUserId: reviewer,
            reviewedAt: now,
            reviewReason: reason,
            verifyVenue,
          },
        });
        if (!result.count) throw new ClaimConflict("Claim changed.");
        await tx.eventClaimAudit.create({
          data: {
            claimId: id,
            actorUserId: reviewer,
            status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
            reason,
          },
        });
        return tx.eventClaim.findUniqueOrThrow({
          where: { id },
          select: claimFields,
        });
      }),
    transfer: (id: string, now: Date) =>
      atomic(async (tx) => {
        const claim = await tx.eventClaim.findUnique({
          where: { id },
          include: { application: true },
        });
        if (!claim || claim.status !== "APPROVED" || !claim.reviewedByUserId)
          return null;
        const organization = await tx.organization.findFirst({
          where: {
            applicationId: claim.applicationId,
            ...ownerScope(claim.application.userId),
          },
          select: { id: true },
        });
        if (!organization) return null; // Await existing verified SMS activation.
        const event = await tx.event.findFirst({
          where: {
            id: claim.eventId,
            version: claim.eventVersion,
            ...eligible(now),
          },
          select: eventFields,
        });
        if (!event)
          throw new ClaimConflict(
            "Approved event changed or expired. Administrator must reject and re-review.",
          );
        const updated = await tx.event.updateMany({
          where: { id: event.id, version: event.version, ...eligible(now) },
          data: {
            organizationId: organization.id,
            importReviewedAt: now,
            version: { increment: 1 },
          },
        });
        if (!updated.count) throw new ClaimConflict("Event changed.");
        if (event.imageId) {
          const image = await tx.eventImage.updateMany({
            where: {
              id: event.imageId,
              organizationId: null,
              event: { is: { id: event.id } },
            },
            data: { organizationId: organization.id },
          });
          if (!image.count)
            throw new ClaimConflict("Event image scope changed.");
        }
        await tx.eventStatusHistory.create({
          data: {
            eventId: event.id,
            actorUserId: claim.reviewedByUserId,
            actorKind: "ADMIN",
            previousStatus: "PUBLISHED",
            status: "PUBLISHED",
            eventVersion: event.version + 1,
            reason:
              "Verified event ownership transferred (claim " + claim.id + ")",
          },
        });
        if (claim.verifyVenue) {
          const key = {
            organizationId: organization.id,
            venueName: claim.venueName,
            address: claim.venueAddress,
            city: claim.venueCity,
          };
          await tx.verifiedEventVenue.upsert({
            where: { organizationId_venueName_address_city: key },
            create: { ...key, verifiedByUserId: claim.reviewedByUserId },
            update: {},
          });
        }
        const complete = await tx.eventClaim.updateMany({
          where: { id, status: "APPROVED" },
          data: {
            status: "TRANSFERRED",
            transferredAt: now,
            transferredOrganizationId: organization.id,
          },
        });
        if (!complete.count) throw new ClaimConflict("Claim changed.");
        await tx.eventClaimAudit.create({
          data: {
            claimId: id,
            actorUserId: claim.reviewedByUserId,
            status: "TRANSFERRED",
            reason: "Ownership transferred after organizer activation",
          },
        });
        return tx.eventClaim.findUniqueOrThrow({
          where: { id },
          select: claimFields,
        });
      }),
  };
}
export type ClaimRepository = ReturnType<typeof createClaimRepository>;
