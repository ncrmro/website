import astro from "@astrojs/cloudflare/entrypoints/server";
import { authOrigin, provider } from "./lib/auth-runtime";

const tokenEndpoints = new Set([
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/introspect",
]);

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext) {
    // OAuth clients send form-encoded POSTs without a browser Origin header.
    // Handle only cookieless back-channel requests before Astro's form CSRF check.
    if (
      request.method === "POST" &&
      tokenEndpoints.has(new URL(request.url).pathname) &&
      !request.headers.has("origin") &&
      !request.headers.has("cookie") &&
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ===
        "application/x-www-form-urlencoded"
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
