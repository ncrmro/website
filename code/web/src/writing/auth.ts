import { requireAdminSession, type AuthEnv } from "../lib/auth";
type SeedEnv = AuthEnv & { LOCAL_SEED_MODE?: string };
export function localSeedConfigured(env: AuthEnv): boolean {
  const seed = env as SeedEnv;
  return import.meta.env.DEV && seed.LOCAL_SEED_MODE === "true";
}
export function localSeedMode(_request: Request, env: AuthEnv): boolean {
  return localSeedConfigured(env);
}
export async function hasAdminSession(request: Request, env: AuthEnv): Promise<boolean> {
  try { await requireAdminSession(request, env); return true; } catch { return false; }
}
export async function writingAuthor(request: Request, env: AuthEnv): Promise<boolean> {
  return localSeedMode(request, env) || hasAdminSession(request, env);
}
