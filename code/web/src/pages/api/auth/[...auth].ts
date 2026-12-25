import type { APIRoute } from "astro";
import { hasOwnerSession } from "../../../lib/auth";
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
export const ALL: APIRoute = async ({ request, params }) => {
  const origin = authOrigin(request);
  if (!origin || !endpoints.has(params.auth ?? ""))
    return new Response(null, { status: 404 });
  const auth = provider(origin);
  if (params.auth === "oauth2/consent" && !(await hasOwnerSession(auth, request.headers))) {
    return new Response("Only the site owner can authorize publishing clients.", {
      status: 403,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return auth.handler(request);
};
