import { requireAdminSession, type AuthEnv } from "../lib/auth";
export function localSeedMode(request: Request, env: AuthEnv): boolean {
  const host = new URL(request.url).hostname;
  return import.meta.env.DEV && (host === "localhost" || host === "127.0.0.1") &&
    (env as AuthEnv & { LOCAL_SEED_MODE?: string }).LOCAL_SEED_MODE === "true";
}
export async function writingAuthor(request: Request, env: AuthEnv): Promise<boolean> {
  if (localSeedMode(request, env)) return true;
  try { await requireAdminSession(request, env); return true; } catch { return false; }
}
