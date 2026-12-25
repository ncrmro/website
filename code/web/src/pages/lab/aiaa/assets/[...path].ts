import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const prerender = false;

const SAFE_PATH = /^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/;
const MIME_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export const GET: APIRoute = async ({ params }) => {
  const relPath = params.path ?? "";
  if (!SAFE_PATH.test(relPath) || relPath.includes("..")) {
    return new Response("Invalid asset path", {
      status: 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const obj = await env.TRIPS_R2?.get(`private/aiaa/${relPath}`);
  if (!obj) {
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
    });
  }
  const ext = relPath.slice(relPath.lastIndexOf(".")).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? obj.httpMetadata?.contentType ?? "application/octet-stream";
  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
};
