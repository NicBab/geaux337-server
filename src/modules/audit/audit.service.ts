import type { AuditInput, AuditRepository } from "./audit.repository.js";
import type { AuditQuery } from "./audit.schemas.js";
export class AuditError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function createAuditService(
  repository: AuditRepository,
  admins: readonly string[],
) {
  return {
    append: (input: AuditInput) => repository.append(input),
    list(subject: string, input: AuditQuery) {
      if (!admins.includes(subject))
        throw new AuditError(403, "Platform administrator access required");
      return repository.list(input);
    },
  };
}
export type AuditService = ReturnType<typeof createAuditService>;
