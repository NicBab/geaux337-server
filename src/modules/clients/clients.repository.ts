import type { z } from "zod";
import type { clientListSchema } from "./clients.schemas.js";
import type { ClerkClient, User } from "@clerk/backend";
import { isClerkAPIResponseError } from "@clerk/backend/errors";
import type { ClientAccount, ClientDirectoryPage } from "./clients.types.js";

const pageSize = 50;

export function toClientAccount(user: User): ClientAccount {
  const email = user.emailAddresses.find(
    (item) => item.id === user.primaryEmailAddressId,
  );
  const phone = user.phoneNumbers.find(
    (item) => item.id === user.primaryPhoneNumberId,
  );
  return {
    id: user.id,
    username: user.username,
    name: [user.firstName, user.lastName].filter(Boolean).join(" ") || null,
    email: email?.emailAddress ?? null,
    emailVerified: email?.verification?.status === "verified",
    phone: phone?.phoneNumber ?? null,
    phoneVerified: phone?.verification?.status === "verified",
    connectedAccounts: [
      ...new Set(
        user.externalAccounts
          .filter((account) => account.verification?.status === "verified")
          .map((account) => account.provider),
      ),
    ].sort(),
    status: user.banned
      ? "banned"
      : user.deprovisioned
        ? "deprovisioned"
        : user.locked
          ? "locked"
          : "active",
    joined: new Date(user.createdAt).toISOString(),
    lastActive:
      user.lastActiveAt == null
        ? null
        : new Date(user.lastActiveAt).toISOString(),
  };
}

export interface ClientRepository {
  list(input: z.infer<typeof clientListSchema>): Promise<ClientDirectoryPage>;
  find(id: string): Promise<ClientAccount | null>;
}

export function createClientRepository(
  clerk: Pick<ClerkClient, "users">,
): ClientRepository {
  return {
    async list({ page, search, sort, direction }) {
      const response = await clerk.users.getUserList({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        orderBy: sort
          ? `${direction === "desc" ? "-" : "+"}${sort}`
          : "-created_at",
        ...(search ? { query: search } : {}),
      });
      return {
        clients: response.data.map(toClientAccount),
        total: response.totalCount,
        page,
        pageSize,
      };
    },
    async find(id) {
      try {
        return toClientAccount(await clerk.users.getUser(id));
      } catch (error) {
        if (isClerkAPIResponseError(error) && error.status === 404) return null;
        throw error;
      }
    },
  };
}
