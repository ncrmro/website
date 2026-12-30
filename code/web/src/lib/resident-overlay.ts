export interface AdminOverlayConfig {
  loaderUrl: string;
  apiBase: string;
  mode: "always";
}

export interface OverlayEnvLike {
  RESIDENT_OVERLAY_LOADER_URL?: string;
  RESIDENT_OVERLAY_API_BASE?: string;
}

function isSafeHttpsOrRelativeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Resolves the Tailscale-only Resident Overlay script configuration exclusively
 * for authenticated site admins. Returns `null` for all public visitors,
 * non-admin signed-in users, and auth/connect pages so public HTML receives
 * zero overlay markup or requests.
 */
export function resolveAdminOverlayConfig(opts: {
  isAdmin: boolean;
  pathname: string;
  env?: OverlayEnvLike | null;
}): AdminOverlayConfig | null {
  if (!opts.isAdmin) return null;
  if (opts.pathname === "/connect" || opts.pathname.startsWith("/connect/")) return null;

  const loaderUrl = (opts.env?.RESIDENT_OVERLAY_LOADER_URL || "").trim();
  if (!isSafeHttpsOrRelativeUrl(loaderUrl)) return null;

  const rawApiBase = (opts.env?.RESIDENT_OVERLAY_API_BASE || "").trim();
  const apiBase = rawApiBase && isSafeHttpsOrRelativeUrl(rawApiBase) ? rawApiBase.replace(/\/+$/, "") : "";

  return {
    loaderUrl,
    apiBase,
    mode: "always",
  };
}
