import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type { AutomationSummary } from "./automation.types.js";

export function createAutomationRepository(prisma: PrismaClient) {
  return {
    async claim(sourceId: string, now: Date, intervalHours: number) {
      const runId = randomUUID();
      const data = {
        runId,
        status: "RUNNING",
        startedAt: now,
        finishedAt: null,
        nextRunAt: new Date(now.getTime() + intervalHours * 3600000),
        leaseUntil: new Date(now.getTime() + 30 * 60000),
        summary: Prisma.DbNull,
      };
      try {
        await prisma.eventIngestionRun.create({ data: { sourceId, ...data } });
        return runId;
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== "P2002"
        )
          throw error;
      }
      const result = await prisma.eventIngestionRun.updateMany({
        where: { sourceId, nextRunAt: { lte: now }, leaseUntil: { lte: now } },
        data,
      });
      return result.count === 1 ? runId : null;
    },
    async finish(
      sourceId: string,
      runId: string,
      now: Date,
      summary: AutomationSummary | null,
    ) {
      await prisma.eventIngestionRun.updateMany({
        where: { sourceId, runId, status: "RUNNING" },
        data: {
          status: summary
            ? summary.failed
              ? "PARTIAL"
              : "COMPLETED"
            : "FAILED",
          finishedAt: now,
          leaseUntil: now,
          summary: summary ?? Prisma.DbNull,
        },
      });
    },
    list: () =>
      prisma.eventIngestionRun.findMany({
        orderBy: { sourceId: "asc" },
        select: {
          sourceId: true,
          status: true,
          startedAt: true,
          finishedAt: true,
          nextRunAt: true,
          leaseUntil: true,
          summary: true,
        },
      }),
  };
}
export type AutomationRepository = ReturnType<
  typeof createAutomationRepository
>;
