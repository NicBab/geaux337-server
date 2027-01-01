import type {
  OrganizerApplication,
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client.js";
import type { z } from "zod";
import type { applicationSchema, listSchema } from "./organizers.schemas.js";

const publicFields = {
  id: true,
  organization: true,
  contactEmail: true,
  eventFocus: true,
  message: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  activatedAt: true,
} as const;

export function createOrganizerRepository(prisma: PrismaClient) {
  return {
    find: (userId: string) =>
      prisma.organizerApplication.findUnique({ where: { userId } }),
    findById: (id: string) =>
      prisma.organizerApplication.findUnique({
        where: { id },
        include: { user: { select: { clerkUserId: true } } },
      }),
    detail: (id: string) =>
      prisma.organizerApplication.findUnique({
        where: { id },
        select: publicFields,
      }),
    list: async (input: z.infer<typeof listSchema>) => {
      const where: Prisma.OrganizerApplicationWhereInput = {
        ...(input.status !== "all" ? { status: input.status } : {}),
        ...(input.search
          ? {
              OR: [
                {
                  organization: { contains: input.search, mode: "insensitive" },
                },
                {
                  contactEmail: { contains: input.search, mode: "insensitive" },
                },
                { eventFocus: { contains: input.search, mode: "insensitive" } },
              ],
            }
          : {}),
      };
      const [applications, total, pending, active] = await prisma.$transaction([
        prisma.organizerApplication.findMany({
          where,
          select: publicFields,
          orderBy: input.sort
            ? [{ [input.sort]: input.direction ?? "asc" }, { id: "asc" }]
            : [{ status: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          skip: (input.page - 1) * 50,
          take: 50,
        }),
        prisma.organizerApplication.count({ where }),
        prisma.organizerApplication.count({ where: { status: "PENDING" } }),
        prisma.organizerApplication.count({ where: { status: "ACTIVE" } }),
      ]);
      return {
        applications,
        total,
        pending,
        active,
        page: input.page,
        pageSize: 50,
      };
    },
    submit: (
      userId: string,
      phone: string,
      input: z.infer<typeof applicationSchema>,
    ) =>
      prisma.organizerApplication.upsert({
        where: { userId },
        create: {
          userId,
          verifiedPhone: phone,
          smsConsentAt: new Date(),
          organization: input.organization,
          contactEmail: input.contact_email,
          eventFocus: input.event_focus,
          message: input.message,
        },
        update: { userId },
        select: publicFields,
      }),
    approve: (id: string, reviewer: string, now: Date) =>
      prisma.organizerApplication.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "APPROVED", reviewedBy: reviewer, reviewedAt: now },
      }),
    reject: (id: string, reviewer: string, now: Date) =>
      prisma.organizerApplication.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "REJECTED", reviewedBy: reviewer, reviewedAt: now },
      }),
    issue: (
      id: string,
      version: number,
      data: {
        activationHash: string;
        activationExpiresAt: Date;
        activationSentAt: Date;
        activationWindowAt: Date;
        activationSends: number;
        activationAttempts: number;
      },
    ) =>
      prisma.organizerApplication.updateMany({
        where: { id, status: "APPROVED", version },
        data: { ...data, version: { increment: 1 } },
      }),
    attempt: (
      record: Pick<
        OrganizerApplication,
        "id" | "version" | "userId" | "organization" | "contactEmail"
      >,
      now: Date,
      valid: boolean,
    ) =>
      prisma.$transaction(async (tx) => {
        const result = await tx.organizerApplication.updateMany({
          where: {
            id: record.id,
            userId: record.userId,
            status: "APPROVED",
            version: record.version,
            activationExpiresAt: { gt: now },
            activationAttempts: { lt: 5 },
          },
          data: valid
            ? {
                version: { increment: 1 },
                status: "ACTIVE",
                activatedAt: now,
                activationHash: null,
                activationExpiresAt: null,
              }
            : {
                activationAttempts: { increment: 1 },
                version: { increment: 1 },
              },
        });
        if (valid && result.count === 1) {
          // A successful activation provisions the application-owned tenant and
          // its initial owner as a nested write in the same transaction.
          await tx.organizerApplication.update({
            where: { id: record.id },
            data: {
              approvedOrganization: {
                create: {
                  name: record.organization,
                  contactEmail: record.contactEmail,
                  memberships: {
                    create: {
                      role: "OWNER",
                      user: { connect: { id: record.userId } },
                    },
                  },
                },
              },
            },
          });
        }
        return result;
      }),
  };
}
export type OrganizerRepository = ReturnType<typeof createOrganizerRepository>;
