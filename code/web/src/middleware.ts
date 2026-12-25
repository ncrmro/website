import { canPublish } from "./writing/policy";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { prefersMarkdown } from "./lib/quiescent-md";
import { hasSignedInSession, localSeedConfigured, writingAuthor } from "./writing/auth";
export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname;
  const editor = path === "/admin" || path.startsWith("/admin/");
  const api = path.startsWith("/api/documents/") || path.startsWith("/api/tags/");
  const connector = path === "/mcp" || path.startsWith("/api/auth/") || path.startsWith("/connect/");
  const isTripMedia = path.startsWith("/api/trips/") && path.includes("/media/");
  const trips = (path === "/trips" || path.startsWith("/trips/") || path.startsWith("/api/trips/")) && !isTripMedia;
  const aiaaPage = path === "/lab/aiaa" || path.startsWith("/lab/aiaa/");
  const lab = path === "/lab" || path.startsWith("/lab/") || path === "/web/lab" || path.startsWith("/web/lab/");
  const privateRoute = connector || editor || api || trips || lab || path.startsWith("/_server-islands/");
  if (privateRoute) context.cache.set(false);
  if (aiaaPage && !(await hasSignedInSession(context.request))) {
    const response = path.startsWith("/lab/aiaa/assets/")
      ? new Response("Sign in required", { status: 401 })
      : context.redirect(`/connect/login?returnTo=${encodeURIComponent(context.url.pathname + context.url.search)}`);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  const seedMode = localSeedConfigured(env);
  if ((editor || api) && !(await writingAuthor(context.request, env))) {
    const signedIn = editor && (await hasSignedInSession(context.request));
    const response = signedIn
      ? new Response("Only the site owner can access admin tools.", { status: 403 })
      : editor
        ? context.redirect(`/connect/login?returnTo=${encodeURIComponent(context.url.pathname + context.url.search)}`)
        : new Response("Sign in to write", { status: 401 });
    response.headers.set("Cache-Control", "private, no-store"); return response;
  }
  if (api && seedMode && !["GET", "HEAD", "OPTIONS"].includes(context.request.method))
    return new Response("Local seed mode is read-only", { status: 403, headers: { "Cache-Control": "private, no-store" } });
  if (path.startsWith("/api/documents/") && !canPublish(context.url.hostname) && !seedMode)
    return new Response("Publishing is available on ncrmro.com. Version previews are read-only.", {status: 403, headers: {"Cache-Control": "private, no-store"}});
  if (api && !["GET", "HEAD", "OPTIONS"].includes(context.request.method) && context.request.headers.get("Origin") !== context.url.origin)
    return new Response("Invalid origin", { status: 403, headers: { "Cache-Control": "private, no-store" } });
  if (api && !env.SERVICE_TOKEN) return Response.json({error: "Writing is awaiting its repository connection (SERVICE_TOKEN)."}, {status: 503, headers: {"Cache-Control":"private, no-store"}});
  const postPage = path === "/" || path === "/posts" || path.startsWith("/posts/") || path === "/research" || path.startsWith("/research/") || path === "/onto.json" || path === "/rss.xml" || path === "/sitemap-0.xml";
  if (postPage && !env.SERVICE_TOKEN) {
    context.cache.set(false);
    return new Response("Posts are temporarily unavailable while the repository connection is configured.", {status: 503, headers: {"Cache-Control": "no-store"}});
  }
  const mdMatch = (context.request.method === "GET" || context.request.method === "HEAD")
    ? path.match(/^\/(posts|research)\/([^/.]+)\/?$/)
    : null;
  if (mdMatch && prefersMarkdown(context.request)) {
    context.cache.set(false);
    return new Response(null, {
      status: 303,
      headers: { Location: `/${mdMatch[1]}/${mdMatch[2]}.md`, "Cache-Control": "private, no-store", Vary: "Accept" },
    });
  }
  const response = await next();
  if (!mdMatch && !privateRoute && !connector) return response;
  const headers = new Headers(response.headers);
  if (mdMatch) headers.append("Vary", "Accept");
  if (privateRoute) headers.set("Cache-Control", "private, no-store");
  if (connector) {
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
});
