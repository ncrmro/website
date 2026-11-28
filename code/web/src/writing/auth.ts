import { requireAdminSession, type AuthEnv } from "../lib/auth";
type SeedEnv = AuthEnv & { LOCAL_SEED_MODE?: string; LOCAL_SEED_PASSWORD?: string };
export function localSeedConfigured(env: AuthEnv): boolean {
  const seed = env as SeedEnv;
  return import.meta.env.DEV && seed.LOCAL_SEED_MODE === "true" && !!seed.LOCAL_SEED_PASSWORD;
}
export function localSeedMode(request: Request, env: AuthEnv): boolean {
  if (!localSeedConfigured(env)) return false;
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Basic ")) return false;
  try {
    return atob(authorization.slice(6)) === `seed:${(env as SeedEnv).LOCAL_SEED_PASSWORD}`;
  } catch {
    return false;
  }
}
export async function writingAuthor(request: Request, env: AuthEnv): Promise<boolean> {
  if (localSeedMode(request, env)) return true;
  try { await requireAdminSession(request, env); return true; } catch { return false; }
}
