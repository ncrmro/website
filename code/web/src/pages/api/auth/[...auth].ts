import type { APIRoute } from "astro";
import { provider, authOrigin } from "../../../lib/auth-runtime";

// Only expose the endpoints used by external clients and Google sign-in.
const endpoints = new Set([
  "oauth2/authorize",
  "oauth2/token",
  "oauth2/register",
  "oauth2/revoke",
  "oauth2/introspect",
  "get-session",
  "sign-out",
  "jwks",
  "callback/google",
  "error",
  "sign-in/social",
  "oauth2/consent",
]);
export const ALL: APIRoute = ({ request, params }) => {
  const origin = authOrigin(request);
  if (!origin || !endpoints.has(params.auth ?? ""))
    return new Response(null, { status: 404 });
  return provider(origin).handler(request);
};
