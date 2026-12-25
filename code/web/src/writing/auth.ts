import { getVerifiedSession, hasOwnerSession } from "../lib/auth";
import { provider, authOrigin, isAuthConfigured } from "../lib/auth-runtime";

export function localSeedConfigured(env: { LOCAL_SEED_MODE?: string }): boolean {
  return import.meta.env.DEV && env.LOCAL_SEED_MODE === "true";
}

export async function getSignedInUser(request: Request): Promise<{ email: string; name?: string | null } | null> {
  if (!isAuthConfigured()) {
    return import.meta.env.DEV ? { email: "dev@localhost", name: "Local Dev" } : null;
  }
  const origin = authOrigin(request);
  if (!origin || !request.headers.has("cookie")) return null;
  const session = await getVerifiedSession(provider(origin), request.headers);
  return session ? { email: session.user.email, name: session.user.name } : null;
}

export async function hasSignedInSession(request: Request): Promise<boolean> {
  return (await getSignedInUser(request)) !== null;
}

export async function hasAdminSession(request: Request): Promise<boolean> {
  if (!isAuthConfigured()) return import.meta.env.DEV;
  const origin = authOrigin(request);
  if (!origin || !request.headers.has("cookie")) return false;
  return hasOwnerSession(provider(origin), request.headers);
}

export async function writingAuthor(request: Request, env: { LOCAL_SEED_MODE?: string }): Promise<boolean> {
  return localSeedConfigured(env) || hasAdminSession(request);
}
