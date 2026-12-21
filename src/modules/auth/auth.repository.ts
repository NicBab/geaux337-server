import type { PrismaClient } from "../../generated/prisma/client.js";
import type { ApplicationIdentity } from "./auth.types.js";

export function createAuthRepository(prisma: PrismaClient) {
  return {
    async ensureIdentity(clerkUserId: string): Promise<ApplicationIdentity> {
      return prisma.user.upsert({
        where: { clerkUserId },
        create: { clerkUserId },
        update: { clerkUserId },
        select: { id: true, createdAt: true },
      });
    },
  };
}
