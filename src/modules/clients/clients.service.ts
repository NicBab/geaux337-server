import type { z } from "zod";
import type { clientListSchema } from "./clients.schemas.js";
import type { ClientRepository } from "./clients.repository.js";

export class ClientDirectoryError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createClientService(
  repository: ClientRepository,
  adminSubjects: readonly string[],
) {
  function requireAdmin(subject: string) {
    if (!adminSubjects.includes(subject))
      throw new ClientDirectoryError(
        403,
        "Platform administrator access required",
      );
  }
  return {
    async list(subject: string, input: z.infer<typeof clientListSchema>) {
      requireAdmin(subject);
      try {
        return await repository.list(input);
      } catch {
        throw new ClientDirectoryError(
          503,
          "Client directory temporarily unavailable",
        );
      }
    },
    async detail(subject: string, id: string) {
      requireAdmin(subject);
      const client = await repository.find(id).catch(() => {
        throw new ClientDirectoryError(
          503,
          "Client directory temporarily unavailable",
        );
      });
      if (!client)
        throw new ClientDirectoryError(404, "Client account not found");
      return { client };
    },
  };
}
export type ClientService = ReturnType<typeof createClientService>;
