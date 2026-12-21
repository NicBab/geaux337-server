import type { PrismaClient } from "../generated/prisma/client.js";

export type DatabaseProbe = () => Promise<boolean>;

export function createDatabaseProbe(prisma: PrismaClient): DatabaseProbe {
  return async () => {
    try {
      // Technical readiness probe only; no business table access.
      await prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  };
}
