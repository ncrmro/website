import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const prerender = false;

const safePath = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)*$/;

export const GET: APIRoute = async ({ params }) => {
  const path = (params.path ?? "").replace(/\/$/, "");
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "frame-ancestors 'self'",
  });
  if (path && (!safePath.test(path) || path.includes(".."))) {
    return new Response("Invalid slide path", { status: 400, headers });
  }

  // Slidev's numbered routes are client-side navigation within the same deck.
  const file = !path || /^(?:\d+|overview|entry|notes(?:-edit)?|presenter(?:\/\d+)?|print)$/.test(path) ? "index.html" : path;
  const asset = await env.TRIPS_R2?.get(`private/aiaa/slidev-edition/${file}`);
  if (!asset) return new Response("Slides unavailable", { status: 404, headers });
  headers.set("Content-Type", asset.httpMetadata?.contentType ?? "application/octet-stream");
  return new Response(asset.body, { headers });
};
