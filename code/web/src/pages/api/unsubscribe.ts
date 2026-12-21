import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleUnsubscribeRequest } from "../../lib/newsletter";

const DEFAULT_POSTHOG_KEY = "phc_7PhIDB0fx9Wp0RoUMwkYv37loT9AEWagfhw4zNLsik8";
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

function unsubscribeOptions() {
  return {
    secret: env.NEWSLETTER_UNSUBSCRIBE_SECRET ?? env.AUTH_SECRET,
    posthogKey: env.POSTHOG_KEY ?? import.meta.env.PUBLIC_POSTHOG_KEY ?? DEFAULT_POSTHOG_KEY,
    posthogHost: env.POSTHOG_HOST ?? import.meta.env.PUBLIC_POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST,
  };
}

export const GET: APIRoute = async ({ request, cache }) => {
  cache.set(false);
  return handleUnsubscribeRequest(request, env.MCP_AUTH, unsubscribeOptions());
};

export const POST: APIRoute = async ({ request, cache }) => {
  cache.set(false);
  return handleUnsubscribeRequest(request, env.MCP_AUTH, unsubscribeOptions());
};
