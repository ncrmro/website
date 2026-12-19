import { requireMcpAuth } from "@better-auth/mcp";
import { ALLOWED_EMAIL, ALL_SCOPES, scopes, type WebsiteAuth } from "../lib/auth.ts";

/** Verify the resource-bound access token, then recheck the owner's current grant. */
export function protectPosts(
  auth: WebsiteAuth,
  origin: string,
  handle: (request: Request, scopes: Set<string>) => Promise<Response>,
) {
  return requireMcpAuth(
    auth,
    async (request, claims) => {
      const clientId = claims.azp;
      const denied = () =>
        new Response("No active owner grant.", { status: 403 });
      if (
        typeof claims.sub !== "string" ||
        typeof clientId !== "string" ||
        typeof claims.scope !== "string"
      )
        return denied();
      const { adapter, internalAdapter } = await auth.$context;
      const user = await internalAdapter.findUserById(claims.sub);
      if (!user?.emailVerified || user.email.toLowerCase() !== ALLOWED_EMAIL)
        return denied();
      const client = await adapter.findOne<{ disabled: boolean }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: clientId }],
      });
      if (!client || client.disabled) return denied();
      const consent = await adapter.findOne<{ scopes: string[] }>({
        model: "oauthConsent",
        where: [
          { field: "clientId", value: clientId },
          { field: "userId", value: user.id },
        ],
      });
      if (!consent) return denied();
      const granted = new Set(
        claims.scope
          .split(" ")
          .filter((scope) => consent.scopes.includes(scope)),
      );
      if (!ALL_SCOPES.some((scope) => granted.has(scope))) return denied();
      return handle(request, granted);
    },
    { resource: origin + "/mcp", challengeScopes: scopes },
  );
}

/** Verify an MCP OAuth access token and return its active owner-granted scopes, or null. */
export async function verifyMcpOAuthScopes(
  auth: WebsiteAuth,
  origin: string,
  request: Request,
): Promise<Set<string> | null> {
  let verified: Set<string> | null = null;
  const response = await protectPosts(auth, origin, async (_req, granted) => {
    verified = granted;
    return new Response(null, { status: 204 });
  })(request);
  return response.status === 204 ? verified : null;
}
