import astro from "@astrojs/cloudflare/entrypoints/server";
import { authOrigin, provider } from "./lib/auth-runtime";
import { handleUnsubscribeRequest } from "./lib/newsletter";

const tokenEndpoints = new Set([
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/introspect",
]);

const DEFAULT_POSTHOG_KEY = "phc_7PhIDB0fx9Wp0RoUMwkYv37loT9AEWagfhw4zNLsik8";
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext) {
    const pathname = new URL(request.url).pathname;
    const contentType =
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";

    // RFC 8058 one-click List-Unsubscribe-Post requests come from mail clients
    // without a browser Origin header or cookies. Handle before Astro's form CSRF check.
    if (
      request.method === "POST" &&
      pathname === "/api/unsubscribe" &&
      !request.headers.has("cookie") &&
      (contentType === "application/x-www-form-urlencoded" || contentType === "")
    ) {
      return handleUnsubscribeRequest(request, env.MCP_AUTH, {
        secret: env.NEWSLETTER_UNSUBSCRIBE_SECRET ?? env.AUTH_SECRET,
        posthogKey: env.POSTHOG_KEY ?? DEFAULT_POSTHOG_KEY,
        posthogHost: env.POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST,
      });
    }

    // OAuth clients send form-encoded POSTs without a browser Origin header.
    // Handle only cookieless back-channel requests before Astro's form CSRF check.
    if (
      request.method === "POST" &&
      tokenEndpoints.has(pathname) &&
      !request.headers.has("origin") &&
      !request.headers.has("cookie") &&
      contentType === "application/x-www-form-urlencoded"
    ) {
      const origin = authOrigin(request);
      if (!origin) return new Response(null, { status: 404 });
      const response = await provider(origin).handler(request);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    return astro.fetch(request, env, context);
  },
};
