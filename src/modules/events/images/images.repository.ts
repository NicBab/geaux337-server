import type { Prisma, PrismaClient } from "../../../generated/prisma/client.js";
import type { EventScope } from "../events.types.js";

const stageDeadline = () => new Date(Date.now() - 24 * 60 * 60 * 1000);
const staged = (scope: EventScope): Prisma.EventImageWhereInput => ({
  uploadedByUserId: scope.userId,
  organizationId: scope.kind === "ADMIN" ? null : scope.organizationId,
  event: { is: null },
  createdAt: { gte: stageDeadline() },
});

function attachable(
  scope: EventScope,
  id: string,
  eventId?: string,
): Prisma.EventImageWhereInput {
  return {
    id,
    OR: [
      staged(scope),
      ...(eventId
        ? [
            {
              event: {
                is: {
                  id: eventId,
                  ...(scope.kind === "ADMIN"
                    ? {}
                    : { organizationId: scope.organizationId }),
                },
              },
            },
          ]
        : []),
    ],
  };
}
export function canAttachImage(
  tx: Prisma.TransactionClient,
  scope: EventScope,
  id: string,
  eventId?: string,
) {
  return tx.eventImage.findFirst({
    where: attachable(scope, id, eventId),
    select: { id: true },
  });
}
export function createImageRepository(prisma: PrismaClient) {
  return {
    async create(
      scope: EventScope,
      data: { id: string; width: number; height: number; bytes: number },
    ) {
      // Recheck active ownership in the write transaction, not just before uploading.
      return prisma.$transaction(
        async (tx) => {
          if (scope.kind === "STAFF") return null;
          if (
            scope.kind === "OWNER" &&
            !(await tx.organization.findFirst({
              where: {
                id: scope.organizationId,
                application: { status: "ACTIVE" },
                memberships: {
                  some: {
                    userId: scope.userId,
                    role: "OWNER",
                    revokedAt: null,
                  },
                },
              },
              select: { id: true },
            }))
          )
            return null;
          return tx.eventImage.create({
            data: {
              ...data,
              uploadedByUserId: scope.userId,
              organizationId:
                scope.kind === "ADMIN" ? null : scope.organizationId,
            },
            select: { id: true },
          });
        },
        { isolationLevel: "Serializable" },
      );
    },
    cloneSource(scope: EventScope, id: string, eventId: string) {
      return prisma.eventImage.findFirst({
        where: {
          id,
          event: {
            is: {
              id: eventId,
              organizationId:
                scope.kind === "ADMIN" ? null : scope.organizationId,
            },
          },
        },
        select: { width: true, height: true, bytes: true },
      });
    },
    countToday(scope: EventScope) {
      return prisma.eventImage.count({
        where: {
          uploadedByUserId: scope.userId,
          createdAt: { gte: stageDeadline() },
        },
      });
    },
    attachable: (scope: EventScope, id: string, eventId?: string) =>
      prisma.eventImage.findFirst({
        where: attachable(scope, id, eventId),
        select: { id: true },
      }),
    preview: (scope: EventScope, id: string) =>
      prisma.eventImage.findFirst({
        where: {
          id,
          OR: [
            staged(scope),
            {
              event: {
                is:
                  scope.kind === "ADMIN"
                    ? {}
                    : { organizationId: scope.organizationId },
              },
            },
          ],
        },
        select: { id: true },
      }),
  };
}
export type ImageRepository = ReturnType<typeof createImageRepository>;
