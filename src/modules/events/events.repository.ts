import type { ImportMetadata } from "./imports/imports.types.js";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type {
  EngagementInput,
  EventContent,
  EventDecision,
  EventScope,
  EventWriteFailure,
  ManagementEventList,
  PublicEventList,
  PromotionChange,
  PromotionAdjustment,
} from "./events.types.js";

import {
  promotionSelection,
  writePromotion,
  adjustPromotion,
} from "./promotions/promotions.repository.js";
import { canAttachImage } from "./images/images.repository.js";
import type { ImageFields } from "./images/images.types.js";
import { createAnalyticsRepository } from "./analytics/analytics.repository.js";

const publicFields = {
  id: true,
  hostName: true,
  title: true,
  description: true,
  category: true,
  categoryRecord: { select: { label: true } },
  status: true,
  startsAt: true,
  endsAt: true,
  schedule: {
    select: { startsAt: true, endsAt: true },
    orderBy: { startsAt: "asc" },
  },
  archiveAt: true,
  venueName: true,
  address: true,
  city: true,
  ageInfo: true,
  imageUrl: true,
  imageThumbnailUrl: true,
  imageDetailUrl: true,
  websiteUrl: true,
  latitude: true,
  longitude: true,
  ticketMode: true,
  ticketUrl: true,
  priceCents: true,
  promotions: promotionSelection,
} as const;

const managementFields = {
  ...publicFields,
  imageId: true,
  importSource: true,
  importSourceUrl: true,
  importedAt: true,
  importReviewedAt: true,
  organizationId: true,
  organization: {
    select: { applicationId: true, application: { select: { status: true } } },
  },
  capacity: true,
  maxPerOrder: true,
  requestedPromotionPlan: true,
  publishedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  statusHistory: {
    where: { reason: { not: null } },
    select: { reason: true, createdAt: true },
    orderBy: { eventVersion: "desc" },
    take: 1,
  },
} as const satisfies Prisma.EventSelect;

const decisionFields = {
  ...managementFields,
  statusHistory: {
    select: {
      previousStatus: true,
      status: true,
      actorKind: true,
      reason: true,
      eventVersion: true,
      createdAt: true,
    },
    orderBy: { eventVersion: "desc" },
    take: 100,
  },
} as const satisfies Prisma.EventSelect;

const organizationScope = (
  scope: Extract<EventScope, { organizationId: string }>,
) =>
  ({
    application: { status: "ACTIVE" },
    memberships: {
      some: { userId: scope.userId, role: scope.kind, revokedAt: null },
    },
  }) satisfies Prisma.OrganizationWhereInput;

const eventScope = (scope: EventScope): Prisma.EventWhereInput =>
  scope.kind === "ADMIN"
    ? {}
    : {
        organizationId: scope.organizationId,
        organization: { is: organizationScope(scope) },
      };

const publishScope: Prisma.EventWhereInput = {
  OR: [
    { organizationId: null },
    { organization: { is: { application: { status: "ACTIVE" } } } },
  ],
};
const visible = (now: Date): Prisma.EventWhereInput => ({
  status: "PUBLISHED",
  archiveAt: { gt: now },
  ...publishScope,
});

function filters(
  input: ManagementEventList | PublicEventList,
): Prisma.EventWhereInput {
  return {
    ...(input.city
      ? { city: { equals: input.city, mode: "insensitive" } }
      : {}),
    ...(input.category ? { category: input.category } : {}),
    ...(input.search
      ? {
          OR: [
            { title: { contains: input.search, mode: "insensitive" } },
            { description: { contains: input.search, mode: "insensitive" } },
            { venueName: { contains: input.search, mode: "insensitive" } },
            { hostName: { contains: input.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

function statusFilter(
  status: ManagementEventList["status"],
  now: Date,
): Prisma.EventWhereInput {
  switch (status) {
    case "PUBLISHED":
      return { status, endsAt: { gt: now } };
    case "PASSED":
      return {
        status: "PUBLISHED",
        endsAt: { lte: now },
        archiveAt: { gt: now },
      };
    case "ARCHIVED":
      return {
        OR: [
          { status: "ARCHIVED" },
          { status: "PUBLISHED", archiveAt: { lte: now } },
        ],
      };
    case undefined:
      return {};
    default:
      return { status };
  }
}

const failure = (error: EventWriteFailure) => ({ error });

export function createEventRepository(prisma: PrismaClient) {
  const analytics = createAnalyticsRepository(prisma);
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
        return failure("conflict");
      throw error;
    }
  }

  return {
    listCategories: () =>
      prisma.eventCategory.findMany({
        select: { id: true, label: true },
        orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
      }),
    categoryExists: async (id: string) =>
      Boolean(
        await prisma.eventCategory.findUnique({
          where: { id },
          select: { id: true },
        }),
      ),
    createCategory: async (id: string, label: string) => {
      try {
        return await prisma.eventCategory.create({
          data: { id, label },
          select: { id: true, label: true },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          return null;
        throw error;
      }
    },
    engagementCounts: (scope: EventScope, ids: string[]) =>
      analytics.counts(eventScope(scope), ids),
    dailyAnalytics: analytics.daily,
    recordActive: analytics.recordActive,
    trackEngagement: (id: string, input: EngagementInput, now: Date) =>
      atomic(async (tx) => {
        const event = await tx.event.findFirst({
          where: {
            id,
            ...visible(now),
            ...(input.kind === "TICKET_CLICK"
              ? {
                  ticketMode: "EXTERNAL",
                  ticketUrl: { not: null },
                  endsAt: { gt: now },
                }
              : {}),
          },
          select: { id: true },
        });
        if (!event) return { accepted: false };
        await tx.eventEngagement.createMany({
          data: [
            {
              id: input.requestId,
              eventId: event.id,
              kind: input.kind,
              createdAt: now,
            },
          ],
          skipDuplicates: true,
        });
        return { accepted: true };
      }),
    publicList: async (input: PublicEventList, now: Date) => {
      const where: Prisma.EventWhereInput = {
        AND: [
          filters(input),
          visible(now),
          ...(input.from || input.to
            ? [
                {
                  OR: [
                    {
                      schedule: {
                        some: {
                          ...(input.from ? { endsAt: { gt: input.from } } : {}),
                          ...(input.to ? { startsAt: { lt: input.to } } : {}),
                        },
                      },
                    },
                    {
                      schedule: { none: {} },
                      ...(input.from ? { endsAt: { gt: input.from } } : {}),
                      ...(input.to ? { startsAt: { lt: input.to } } : {}),
                    },
                  ],
                },
              ]
            : []),
        ],
      };
      const [events, total] = await prisma.$transaction([
        prisma.event.findMany({
          where,
          select: publicFields,
          orderBy: [{ startsAt: "asc" }, { id: "asc" }],
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
        }),
        prisma.event.count({ where }),
      ]);
      return { events, total, page: input.page, pageSize: input.pageSize };
    },
    publicFind: (id: string, now: Date) =>
      prisma.event.findFirst({
        where: { id, ...visible(now) },
        select: publicFields,
      }),

    // Share the public visibility predicate and projection with discovery.
    savedList: (userId: string, now: Date) =>
      prisma.event.findMany({
        where: { AND: [visible(now), { savedBy: { some: { userId } } }] },
        select: publicFields,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      }),
    save: (userId: string, id: string, now: Date) =>
      atomic(async (tx) => {
        const event = await tx.event.findFirst({
          where: { id, ...visible(now) },
          select: publicFields,
        });
        if (!event) return { event: null };
        const saved = await tx.savedEvent.createMany({
          data: [{ userId, eventId: event.id, createdAt: now }],
          skipDuplicates: true,
        });
        if (saved.count)
          await tx.eventEngagement.create({
            data: { eventId: event.id, kind: "SAVE", createdAt: now },
          });
        return { event };
      }),
    unsave: (userId: string, eventId: string) =>
      prisma.savedEvent.deleteMany({ where: { userId, eventId } }),

    // Staff see only publicly visible events from their authorized organization.
    staffList: async (
      scope: EventScope,
      input: ManagementEventList,
      now: Date,
    ) => {
      const where = {
        AND: [
          eventScope(scope),
          visible(now),
          filters(input),
          statusFilter(input.status, now),
        ],
      };
      const [events, total] = await prisma.$transaction([
        prisma.event.findMany({
          where,
          select: publicFields,
          orderBy: [{ startsAt: "asc" }, { id: "asc" }],
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
        }),
        prisma.event.count({ where }),
      ]);
      return { events, total, page: input.page, pageSize: input.pageSize };
    },
    staffFind: (scope: EventScope, id: string, now: Date) =>
      prisma.event.findFirst({
        where: { AND: [{ id }, eventScope(scope), visible(now)] },
        select: publicFields,
      }),

    list: async (scope: EventScope, input: ManagementEventList, now: Date) => {
      const where = {
        AND: [
          eventScope(scope),
          filters(input),
          statusFilter(input.status, now),
        ],
      };
      const [events, total] = await prisma.$transaction([
        prisma.event.findMany({
          where,
          select: managementFields,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
        }),
        prisma.event.count({ where }),
      ]);
      return { events, total, page: input.page, pageSize: input.pageSize };
    },
    find: (scope: EventScope, id: string) =>
      prisma.event.findFirst({
        where: { AND: [{ id }, eventScope(scope)] },
        select: decisionFields,
      }),

    findImportMatch: async (
      key: string,
      title: string,
      city: string,
      startsAt: Date,
    ) => {
      const imported = await prisma.event.findUnique({
        where: { importKey: key },
        select: { id: true },
      });
      if (imported) return { id: imported.id, kind: "IMPORTED" as const };
      const duplicate = await prisma.event.findFirst({
        where: {
          title: { equals: title, mode: "insensitive" },
          city: { equals: city, mode: "insensitive" },
          startsAt,
        },
        select: { id: true },
      });
      return duplicate
        ? { id: duplicate.id, kind: "DUPLICATE" as const }
        : null;
    },

    findCreated: (scope: EventScope, id: string) =>
      prisma.event.findFirst({
        where: {
          AND: [
            {
              id,
              createdByUserId: scope.userId,
              ...(scope.kind === "ADMIN" ? { organizationId: null } : {}),
            },
            eventScope(scope),
          ],
        },
        select: decisionFields,
      }),

    create: (
      scope: EventScope,
      content: EventContent,
      decision: EventDecision,
      hostName: string | null,
      promotion?: PromotionChange,
      requestId?: string,
      imported?: ImportMetadata,
    ) =>
      atomic(async (tx) => {
        if (scope.kind === "STAFF") return failure("scope");
        if (imported) {
          if (scope.kind !== "ADMIN" || decision.status !== "DRAFT")
            return failure("scope");
          const duplicate = await tx.event.findFirst({
            where: {
              OR: [
                { importKey: imported.importKey },
                {
                  title: { equals: content.title, mode: "insensitive" },
                  city: { equals: content.city, mode: "insensitive" },
                  startsAt: content.startsAt,
                },
              ],
            },
            select: { id: true },
          });
          if (duplicate) return failure("conflict");
        }
        const organization =
          scope.kind === "OWNER"
            ? await tx.organization.findFirst({
                where: {
                  id: scope.organizationId,
                  ...organizationScope(scope),
                },
                select: { id: true, name: true },
              })
            : null;
        if (scope.kind === "OWNER" && !organization) return failure("scope");
        if (
          content.imageId &&
          !(await canAttachImage(tx, scope, content.imageId))
        )
          return failure("conflict");
        const { schedule, ...fields } = content;
        const event = await tx.event.create({
          data: {
            ...fields,
            ...(requestId ? { id: requestId } : {}),
            ...imported,
            schedule: { create: schedule },
            organizationId: organization?.id ?? null,
            createdByUserId: scope.userId,
            hostName: organization?.name ?? hostName ?? "Geaux337",
            status: decision.status,
            publishedAt: decision.publishedAt,
            statusHistory: {
              create: {
                actorUserId: scope.userId,
                actorKind: decision.actorKind,
                status: decision.status,
                reason: decision.reason,
                eventVersion: 0,
              },
            },
          },
          select: decisionFields,
        });
        if (promotion) {
          await writePromotion(tx, event, scope.userId, promotion);
          return {
            event: await tx.event.findUniqueOrThrow({
              where: { id: event.id },
              select: decisionFields,
            }),
          };
        }
        return { event };
      }),

    changePromotion: (
      scope: Extract<EventScope, { kind: "ADMIN" }>,
      current: { id: string; version: number },
      change: PromotionChange,
      now: Date,
    ) =>
      atomic(async (tx) => {
        const changed = await tx.event.updateMany({
          where: {
            id: current.id,
            version: current.version,
            ...(change.action === "GRANT"
              ? { ...visible(now), endsAt: { gt: now } }
              : {}),
          },
          data: { version: { increment: 1 } },
        });
        if (!changed.count) return failure("conflict");
        await writePromotion(
          tx,
          { ...current, version: current.version + 1 },
          scope.userId,
          change,
        );
        const event = await tx.event.findUniqueOrThrow({
          where: { id: current.id },
          select: decisionFields,
        });
        return { event };
      }),

    update: (
      scope: EventScope,
      current: { id: string; version: number; status: EventDecision["status"] },
      changes: {
        content?: EventContent;
        image?: ImageFields;
        hostName?: string;
        platformOnly?: boolean;
        importReviewedAt?: Date;
        decision: EventDecision;
        promotionAdjustment?: { adjustment: PromotionAdjustment; now: Date };
        promotion?: PromotionChange;
      },
    ) =>
      atomic(async (tx) => {
        if (scope.kind === "STAFF") return failure("scope");
        const imageId = changes.image?.imageId ?? changes.content?.imageId;
        if (imageId && !(await canAttachImage(tx, scope, imageId, current.id)))
          return failure("conflict");
        // The membership scope, original version and status must still match at
        // mutation time; a stale form cannot override moderation or revocation.
        const { schedule, ...fields } = changes.content ?? {};
        const result = await tx.event.updateMany({
          where: {
            AND: [
              {
                id: current.id,
                version: current.version,
                status: current.status,
              },
              eventScope(scope),
              ...(changes.platformOnly ? [{ organizationId: null }] : []),
              ...(changes.decision.status === "PUBLISHED"
                ? [publishScope]
                : []),
            ],
          },
          data: {
            ...fields,
            ...changes.image,
            ...(changes.hostName !== undefined
              ? { hostName: changes.hostName }
              : {}),
            ...(changes.importReviewedAt
              ? { importReviewedAt: changes.importReviewedAt }
              : {}),
            status: changes.decision.status,
            publishedAt: changes.decision.publishedAt,
            version: { increment: 1 },
          },
        });
        if (!result.count) return failure("conflict");
        if (schedule) {
          await tx.eventSchedule.deleteMany({ where: { eventId: current.id } });
          if (schedule.length)
            await tx.eventSchedule.createMany({
              data: schedule.map((slot) => ({ ...slot, eventId: current.id })),
            });
        }
        if (changes.promotion) {
          await writePromotion(
            tx,
            { ...current, version: current.version + 1 },
            scope.userId,
            changes.promotion,
          );
        } else if (changes.promotionAdjustment) {
          await adjustPromotion(
            tx,
            current.id,
            scope.userId,
            changes.promotionAdjustment.adjustment,
            changes.promotionAdjustment.now,
          );
        }
        if (current.status !== changes.decision.status) {
          await tx.eventStatusHistory.create({
            data: {
              eventId: current.id,
              actorUserId: scope.userId,
              actorKind: changes.decision.actorKind,
              previousStatus: current.status,
              status: changes.decision.status,
              reason: changes.decision.reason,
              eventVersion: current.version + 1,
            },
          });
        }
        const event = await tx.event.findUniqueOrThrow({
          where: { id: current.id },
          select: decisionFields,
        });
        return { event };
      }),
  };
}

export type EventRepository = ReturnType<typeof createEventRepository>;
