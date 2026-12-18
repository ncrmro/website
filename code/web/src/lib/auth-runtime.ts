import { env } from "cloudflare:workers";
import { websiteAuth } from "./auth";

export function authOrigin(request: Request) {
  const url = new URL(request.url);
  if (url.origin === "https://ncrmro.com") return url.origin;
  if (
    import.meta.env.DEV &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname)
  )
    return url.origin;
  return null;
}

export function isAuthConfigured() {
  return Boolean(env.AUTH_SECRET && env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET);
}

export function provider(origin: string) {
  if (!env.AUTH_SECRET || !env.AUTH_GOOGLE_ID || !env.AUTH_GOOGLE_SECRET)
    throw new Error("Website sign-in is not configured.");
  return websiteAuth(origin, env.MCP_AUTH, env.AUTH_SECRET, {
    clientId: env.AUTH_GOOGLE_ID,
    clientSecret: env.AUTH_GOOGLE_SECRET,
  });
}
