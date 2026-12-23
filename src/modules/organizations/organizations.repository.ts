import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { z } from "zod";
import type {
  organizationListSchema,
  organizationProfileSchema,
} from "./organizations.schemas.js";

const organizationFields = {
  id: true,
  name: true,
  contactEmail: true,
  createdAt: true,
  updatedAt: true,
} as const;

const membershipFields = {
  organizationId: true,
  userId: true,
  role: true,
  organization: { select: organizationFields },
} as const;

const adminFields = {
  ...organizationFields,
  applicationId: true,
  _count: { select: { memberships: { where: { revokedAt: null } } } },
} as const;

const ownerScope = (userId: string) =>
  ({
    memberships: { some: { userId, role: "OWNER", revokedAt: null } },
  }) satisfies Prisma.OrganizationWhereInput;

export function createOrganizationRepository(prisma: PrismaClient) {
  return {
    listMemberships: (userId: string) =>
      prisma.organizationMembership.findMany({
        where: { userId, revokedAt: null },
        select: membershipFields,
        orderBy: [{ organization: { name: "asc" } }, { organizationId: "asc" }],
      }),
    findMembership: (organizationId: string, userId: string) =>
      prisma.organizationMembership.findFirst({
        where: { organizationId, userId, revokedAt: null },
        select: membershipFields,
      }),
    updateProfile: async (
      organizationId: string,
      userId: string,
      input: z.infer<typeof organizationProfileSchema>,
    ) => {
      const rows = await prisma.organization.updateManyAndReturn({
        where: { id: organizationId, ...ownerScope(userId) },
        data: input,
        select: organizationFields,
      });
      return rows[0] ?? null;
    },
    listMembers: (organizationId: string, userId: string) =>
      prisma.organization.findFirst({
        where: { id: organizationId, ...ownerScope(userId) },
        select: {
          memberships: {
            where: { revokedAt: null },
            select: { userId: true, role: true, createdAt: true },
            orderBy: [{ role: "asc" }, { createdAt: "asc" }, { userId: "asc" }],
          },
        },
      }),
    listForAdmin: async (input: z.infer<typeof organizationListSchema>) => {
      const where: Prisma.OrganizationWhereInput = input.search
        ? { name: { contains: input.search, mode: "insensitive" } }
        : {};
      const [organizations, total] = await prisma.$transaction([
        prisma.organization.findMany({
          where,
          select: adminFields,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip: (input.page - 1) * 50,
          take: 50,
        }),
        prisma.organization.count({ where }),
      ]);
      return { organizations, total, page: input.page, pageSize: 50 };
    },
    findForAdmin: (organizationId: string) =>
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: adminFields,
      }),
  };
}

export type OrganizationRepository = ReturnType<
  typeof createOrganizationRepository
>;
