import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { authOrigin, provider } from "../lib/auth-runtime";
import { protectPosts } from "../mcp/auth";
import { postsHandler } from "../mcp/posts";
import { collectionApp } from "../writing/pages";
import { localSeedConfigured } from "../writing/auth";

export const ALL: APIRoute = async ({ request, cache }) => {
  const origin = authOrigin(request);
  if (!origin) return new Response(null, { status: 404 });
  const callerOrigin = request.headers.get("origin");
  if (callerOrigin && callerOrigin !== origin)
    return new Response("Invalid Origin", { status: 403 });
  return protectPosts(provider(origin), origin, async (request, grants) => {
    if (localSeedConfigured(env)) {
      grants.delete("posts:edit");
      grants.delete("posts:publish");
    }
    const { service, pages } = collectionApp(origin, "posts", cache);
    return postsHandler(service, grants, (result) =>
      pages.afterPublication(cache, result.document, false, result.previous),
    ).fetch(request);
  })(request);
};
