import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { AuditQuery } from "./audit.schemas.js";
export type AuditInput = Pick<
  Prisma.PlatformAuditEntryCreateInput,
  "actor" | "action" | "resource" | "domain" | "outcome" | "detail"
>;
export function createAuditRepository(prisma: PrismaClient) {
  return {
    append: async (input: AuditInput) =>
      prisma.platformAuditEntry.create({ data: input }),
    async list(input: AuditQuery) {
      const where: Prisma.PlatformAuditEntryWhereInput = {
        ...(input.domain !== "all" ? { domain: input.domain } : {}),
        ...(input.outcome !== "all" ? { outcome: input.outcome } : {}),
        ...(input.search
          ? {
              OR: ["actor", "action", "resource", "detail"].map((field) => ({
                [field]: { contains: input.search, mode: "insensitive" },
              })),
            }
          : {}),
      };
      const [records, total] = await prisma.$transaction([
        prisma.platformAuditEntry.findMany({
          where,
          orderBy: [{ [input.sort]: input.direction }, { id: "desc" }],
          skip: (input.page - 1) * 50,
          take: 50,
        }),
        prisma.platformAuditEntry.count({ where }),
      ]);
      return { records, total, page: input.page, pageSize: 50 };
    },
  };
}
export type AuditRepository = ReturnType<typeof createAuditRepository>;
