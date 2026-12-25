import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const prerender = false;

export const GET: APIRoute = async () => {
  const deckObj = await env.TRIPS_R2?.get("private/aiaa/deck.html");
  if (!deckObj) {
    return new Response("AIAA deck is not uploaded to private R2 storage yet.", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }
  const deckHtml = (await deckObj.text()).replaceAll("../figures/", "/lab/aiaa/assets/figures/");
  return new Response(deckHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "frame-ancestors 'self'",
    },
  });
};
