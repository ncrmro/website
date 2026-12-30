import { canPublish } from "./writing/policy";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { NOINDEX_ROBOTS_VALUE, shouldSendNoindexHeader } from "./lib/discovery";
import { SPACECRAFT_EDITION_PATH } from "./lib/spacecraft-edition";
import { prefersMarkdown } from "./lib/quiescent-md";
import { hasAdminSession, hasSignedInSession, localSeedConfigured, writingAuthor } from "./writing/auth";

function withNoindex(response: Response, noindex: boolean): Response {
  if (!noindex) return response;
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", NOINDEX_ROBOTS_VALUE);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname;
  const draftResearchPage = context.routePattern === "/research/[slug]" &&
    context.url.searchParams.get("preview") === "1";
  const draftResearchBundle = context.routePattern === "/lab/preview/bundles/[slug]/[...path]";
  const researchPreview = draftResearchPage || draftResearchBundle;
  const sendNoindex = researchPreview || shouldSendNoindexHeader(path, context.url.hostname);
  const editor = path === "/admin" || path.startsWith("/admin/");
  const api = path.startsWith("/api/documents/") || path.startsWith("/api/tags/");
  const connector = path === "/mcp" || path.startsWith("/api/auth/") || path.startsWith("/connect/");
  const isTripMedia = path.startsWith("/api/trips/") && path.includes("/media/");
  const trips = (path === "/trips" || path.startsWith("/trips/") || path.startsWith("/api/trips/")) && !isTripMedia;
  const aiaaPage = path === "/lab/aiaa" || path.startsWith("/lab/aiaa/");
  const spacecraftEdition = path === SPACECRAFT_EDITION_PATH || path.startsWith(SPACECRAFT_EDITION_PATH + "/");
  const labPreview = path === "/lab/preview" || path.startsWith("/lab/preview/");
  const labMovement = path === "/lab/movement" || path.startsWith("/lab/movement/");
  const labIndex = path === "/lab" || path === "/lab/" || path === "/web/lab" || path.startsWith("/web/lab/");
  const privateLab = aiaaPage || spacecraftEdition || labPreview || labMovement || labIndex;
  const isAdmin = context.request.headers.has("cookie")
    ? await hasAdminSession(context.request)
    : false;
  context.locals.isAdmin = isAdmin;
  const privateRoute = isAdmin || connector || editor || api || trips || privateLab || researchPreview || path.startsWith("/_server-islands/");
  if (privateRoute) context.cache.set(false);
  if (researchPreview && !isAdmin) {
    const signedIn = draftResearchPage && (await hasSignedInSession(context.request));
    const response = draftResearchPage && !signedIn
      ? context.redirect(`/connect/login?returnTo=${encodeURIComponent(path + context.url.search)}`)
      : new Response("Preview unavailable", { status: 404 });
    response.headers.set("Cache-Control", "private, no-store");
    return withNoindex(response, true);
  }
  if ((aiaaPage || spacecraftEdition) && !(await hasSignedInSession(context.request))) {
    const response = path.startsWith("/lab/aiaa/assets/") || path === SPACECRAFT_EDITION_PATH + "/paper.pdf"
      ? new Response("Sign in required", { status: 401 })
      : context.redirect(`/connect/login?returnTo=${encodeURIComponent(context.url.pathname + context.url.search)}`);
    response.headers.set("Cache-Control", "private, no-store");
    return withNoindex(response, sendNoindex);
  }
  const seedMode = localSeedConfigured(env);
  if ((editor || api) && !(await writingAuthor(context.request, env))) {
    const signedIn = editor && (await hasSignedInSession(context.request));
    const response = signedIn
      ? new Response("Only the site owner can access admin tools.", { status: 403 })
      : editor
        ? context.redirect(`/connect/login?returnTo=${encodeURIComponent(context.url.pathname + context.url.search)}`)
        : new Response("Sign in to write", { status: 401 });
    response.headers.set("Cache-Control", "private, no-store");
    return withNoindex(response, sendNoindex);
  }
  if (api && seedMode && !["GET", "HEAD", "OPTIONS"].includes(context.request.method))
    return withNoindex(new Response("Local seed mode is read-only", { status: 403, headers: { "Cache-Control": "private, no-store" } }), sendNoindex);
  if (path.startsWith("/api/documents/") && !canPublish(context.url.hostname) && !seedMode)
    return withNoindex(new Response("Publishing is available on ncrmro.com. Version previews are read-only.", {status: 403, headers: {"Cache-Control": "private, no-store"}}), sendNoindex);
  if (api && !["GET", "HEAD", "OPTIONS"].includes(context.request.method) && context.request.headers.get("Origin") !== context.url.origin)
    return withNoindex(new Response("Invalid origin", { status: 403, headers: { "Cache-Control": "private, no-store" } }), sendNoindex);
  if (api && !env.SERVICE_TOKEN) return withNoindex(Response.json({error: "Writing is awaiting its repository connection (SERVICE_TOKEN)."}, {status: 503, headers: {"Cache-Control":"private, no-store"}}), sendNoindex);
  const postPage =
    path === "/" ||
    path === "/posts" ||
    path.startsWith("/posts/") ||
    (path.startsWith("/research/") && path.endsWith(".md")) ||
    path === "/onto.json";
  if (postPage && !env.SERVICE_TOKEN) {
    context.cache.set(false);
    return withNoindex(new Response("Posts are temporarily unavailable while the repository connection is configured.", {status: 503, headers: {"Cache-Control": "no-store"}}), sendNoindex);
  }
  const mdMatch = !researchPreview && (context.request.method === "GET" || context.request.method === "HEAD")
    ? path.match(/^\/(posts|research)\/([^/.]+)\/?$/)
    : null;
  if (mdMatch && prefersMarkdown(context.request)) {
    context.cache.set(false);
    return withNoindex(new Response(null, {
      status: 303,
      headers: { Location: `/${mdMatch[1]}/${mdMatch[2]}.md`, "Cache-Control": "private, no-store", Vary: "Accept" },
    }), sendNoindex);
  }
  const response = await next();
  if (!mdMatch && !privateRoute && !connector && !sendNoindex) return response;
  const headers = new Headers(response.headers);
  if (mdMatch) headers.append("Vary", "Accept");
  if (privateRoute) headers.set("Cache-Control", "private, no-store");
  if (isAdmin) headers.append("Vary", "Cookie");
  if (connector) {
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }
  if (sendNoindex) {
    headers.set("X-Robots-Tag", NOINDEX_ROBOTS_VALUE);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
});
