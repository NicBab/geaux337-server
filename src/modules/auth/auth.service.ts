import type { createAuthRepository } from "./auth.repository.js";
import type { ApplicationIdentity } from "./auth.types.js";

type AuthRepository = ReturnType<typeof createAuthRepository>;

export interface AuthService {
  ensureIdentity(verifiedClerkUserId: string): Promise<ApplicationIdentity>;
}

export function createAuthService(repository: AuthRepository): AuthService {
  return {
    async ensureIdentity(verifiedClerkUserId) {
      // The verified Clerk subject is the only source of identity. This does
      // not grant organizer membership, administrative rights, or any role.
      return repository.ensureIdentity(verifiedClerkUserId);
    },
  };
}
