import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleSubscribeRequest } from "../../lib/newsletter";

export const POST: APIRoute = async ({ request, cache }) => {
  cache.set(false);
  return handleSubscribeRequest(request, env.MCP_AUTH);
};
