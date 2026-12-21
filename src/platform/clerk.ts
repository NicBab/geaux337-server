import { createClerkClient } from "@clerk/backend";

export type SessionVerifier = (token: string) => Promise<string | null>;

type ClerkConfiguration = {
  secretKey: string;
  publishableKey: string;
  issuer: string;
  authorizedParties: string[];
  jwtKey?: string;
};

export function createClerkVerifier(
  config: ClerkConfiguration,
): SessionVerifier {
  const clerk = createClerkClient({
    secretKey: config.secretKey,
    publishableKey: config.publishableKey,
    telemetry: { disabled: true },
  });
  return async (token) => {
    // This is a bearer-only API. No browser cookies, redirects, or client role
    // assertions are forwarded to the verification boundary.
    const request = new Request("http://localhost/api/v1/auth/session", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const state = await clerk.authenticateRequest(request, {
      acceptsToken: "session_token",
      jwtKey: config.jwtKey,
      authorizedParties: config.authorizedParties,
      issuer: config.issuer,
    });
    if (!state.isAuthenticated || state.tokenType !== "session_token")
      return null;
    const auth = state.toAuth();
    if (!auth || !auth.isAuthenticated || !auth.userId || !auth.sessionId)
      return null;
    const claims = auth.sessionClaims;
    if (claims.sts !== undefined && claims.sts !== "active") return null;
    if (
      claims.iss !== config.issuer ||
      typeof claims.azp !== "string" ||
      !config.authorizedParties.includes(claims.azp)
    )
      return null;
    return auth.userId;
  };
}
