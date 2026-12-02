import type { APIRoute } from "astro";
import { issuerPath } from "../lib/auth";
import { authOrigin, provider } from "../lib/auth-runtime";
export const metadata: APIRoute = ({ request }) => {
  const origin = authOrigin(request);
  if (!origin) return new Response(null, { status: 404 });
  const url = new URL(request.url);
  if (
    url.pathname.replace(/\/$/, "") ===
    "/.well-known/oauth-authorization-server"
  )
    url.pathname = "/.well-known/oauth-authorization-server" + issuerPath;
  return provider(origin).handler(new Request(url, request));
};
