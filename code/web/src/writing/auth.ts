import { hasOwnerSession } from "../lib/auth";
import { provider, authOrigin } from "../lib/auth-runtime";

export function localSeedConfigured(env: { LOCAL_SEED_MODE?: string }): boolean {
  return import.meta.env.DEV && env.LOCAL_SEED_MODE === "true";
}

export async function hasAdminSession(request: Request): Promise<boolean> {
  const origin = authOrigin(request);
  if (!origin || !request.headers.has("cookie")) return false;
  return hasOwnerSession(provider(origin), request.headers);
}

export async function writingAuthor(request: Request, env: { LOCAL_SEED_MODE?: string }): Promise<boolean> {
  return localSeedConfigured(env) || hasAdminSession(request);
}
