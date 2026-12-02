import type { APIRoute } from "astro";
import { provider, mcpOrigin } from "../../../mcp/runtime";

// Only expose the endpoints used by external clients and Google sign-in.
const endpoints = new Set([
  "oauth2/authorize",
  "oauth2/token",
  "oauth2/register",
  "oauth2/revoke",
  "oauth2/introspect",
  "jwks",
  "callback/google",
  "sign-in/social",
  "oauth2/consent",
]);
export const ALL: APIRoute = ({ request, params }) => {
  const origin = mcpOrigin(request);
  if (!origin || !endpoints.has(params.path ?? ""))
    return new Response(null, { status: 404 });
  return provider(origin).handler(request);
};
