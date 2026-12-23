import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type {
  InvitationPolicy,
  StaffInvitationInput,
  StaffMutationFailure,
} from "./staff.types.js";

const ownerScope = (userId: string) =>
  ({
    memberships: { some: { userId, role: "OWNER", revokedAt: null } },
  }) satisfies Prisma.OrganizationWhereInput;

const invitationFields = {
  id: true,
  organizationId: true,
  phone: true,
  displayName: true,
  status: true,
  expiresAt: true,
  issuedAt: true,
} as const;

const memberFields = {
  userId: true,
  role: true,
  displayName: true,
  invitedPhone: true,
  createdAt: true,
  revokedAt: true,
} as const;

type Failure = { error: StaffMutationFailure };

function failure(error: StaffMutationFailure): Failure {
  return { error };
}

export function createStaffRepository(prisma: PrismaClient) {
  // Serializable writes prevent parallel invite sends from bypassing limits,
  // and prevent racing acceptance/cancellation from granting stale access.
  async function atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: "Serializable",
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.code === "P2002")
      )
        return failure("conflict");
      throw error;
    }
  }

  return {
    roster: (organizationId: string, ownerId: string) =>
      prisma.organization.findFirst({
        where: { id: organizationId, ...ownerScope(ownerId) },
        select: {
          memberships: {
            select: memberFields,
            orderBy: [{ role: "asc" }, { createdAt: "asc" }],
          },
          invitations: {
            where: { status: { not: "ACCEPTED" } },
            select: invitationFields,
            orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
          },
        },
      }),

    issue: (
      organizationId: string,
      ownerId: string,
      input: StaffInvitationInput,
      policy: InvitationPolicy,
    ) =>
      atomic(async (tx) => {
        const organization = await tx.organization.findFirst({
          where: { id: organizationId, ...ownerScope(ownerId) },
          select: { name: true },
        });
        if (!organization) return failure("scope");
        const where = {
          organizationId_phone: { organizationId, phone: input.phone },
        };
        const previous = await tx.organizationInvitation.findUnique({ where });
        const activeStaff = await tx.organizationMembership.findFirst({
          where: {
            organizationId,
            invitedPhone: input.phone,
            revokedAt: null,
          },
          select: { userId: true },
        });
        if (activeStaff) return failure("conflict");

        const cutoff = new Date(policy.now.getTime() - policy.windowMs);
        const sameWindow = previous && previous.sendWindowAt > cutoff;
        if (
          previous &&
          (policy.now.getTime() - previous.issuedAt.getTime() <
            policy.cooldownMs ||
            (sameWindow && previous.sendCount >= policy.maxPerPhone))
        )
          return failure("limited");

        const budget = await tx.organizationInvitation.aggregate({
          where: { organizationId, sendWindowAt: { gt: cutoff } },
          _sum: { sendCount: true },
        });
        if ((budget._sum.sendCount ?? 0) >= policy.maxPerOrganization)
          return failure("limited");

        const data = {
          displayName: input.name || "Invited staff",
          status: "PENDING" as const,
          invitedByUserId: ownerId,
          issuedAt: policy.now,
          expiresAt: policy.expiresAt,
          sendWindowAt: sameWindow ? previous.sendWindowAt : policy.now,
          sendCount: sameWindow ? previous.sendCount + 1 : 1,
          acceptedByUserId: null,
          acceptedAt: null,
          canceledAt: null,
        };
        const invitation = await tx.organizationInvitation.upsert({
          where,
          create: { organizationId, phone: input.phone, ...data },
          update: data,
          select: invitationFields,
        });
        return { invitation, organizationName: organization.name };
      }),

    pendingForPhone: (phone: string, now: Date) =>
      prisma.organizationInvitation.findMany({
        where: { phone, status: "PENDING", expiresAt: { gt: now } },
        select: {
          id: true,
          organizationId: true,
          expiresAt: true,
          organization: { select: { name: true } },
        },
        orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
      }),

    accept: (id: string, phone: string, userId: string, now: Date) =>
      atomic(async (tx) => {
        const invitation = await tx.organizationInvitation.findFirst({
          where: { id, phone, status: "PENDING", expiresAt: { gt: now } },
          select: invitationFields,
        });
        if (!invitation) return failure("unavailable");
        const where = {
          organizationId_userId: {
            organizationId: invitation.organizationId,
            userId,
          },
        };
        const existing = await tx.organizationMembership.findUnique({ where });
        // Never modify an owner account or an already-active staff membership.
        if (existing && (existing.role !== "STAFF" || !existing.revokedAt))
          return failure("conflict");

        const claimed = await tx.organizationInvitation.updateMany({
          where: { id, phone, status: "PENDING", expiresAt: { gt: now } },
          data: {
            status: "ACCEPTED",
            acceptedByUserId: userId,
            acceptedAt: now,
          },
        });
        if (!claimed.count) return failure("unavailable");
        const data = {
          displayName: invitation.displayName,
          invitedPhone: phone,
          revokedAt: null,
        };
        const membership = await tx.organizationMembership.upsert({
          where,
          create: {
            organizationId: invitation.organizationId,
            userId,
            role: "STAFF",
            ...data,
          },
          update: data,
          select: { organizationId: true, role: true },
        });
        return { membership };
      }),

    cancel: (organizationId: string, ownerId: string, id: string, now: Date) =>
      atomic(async (tx) => {
        const result = await tx.organizationInvitation.updateMany({
          where: {
            id,
            organizationId,
            status: "PENDING",
            organization: ownerScope(ownerId),
          },
          data: { status: "CANCELED", canceledAt: now },
        });
        return result.count
          ? { canceled: true as const }
          : failure("unavailable");
      }),

    revoke: (
      organizationId: string,
      ownerId: string,
      userId: string,
      now: Date,
    ) =>
      atomic(async (tx) => {
        const result = await tx.organizationMembership.updateMany({
          where: {
            organizationId,
            userId,
            role: "STAFF",
            revokedAt: null,
            organization: ownerScope(ownerId),
          },
          data: { revokedAt: now },
        });
        if (!result.count) return failure("unavailable");
        await tx.organizationInvitation.updateMany({
          where: {
            organizationId,
            acceptedByUserId: userId,
            status: "ACCEPTED",
          },
          data: { status: "CANCELED", canceledAt: now },
        });
        return { revoked: true as const };
      }),
  };
}

export type StaffRepository = ReturnType<typeof createStaffRepository>;
