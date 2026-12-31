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

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function renderAdminOverlayScript(config: AdminOverlayConfig): string {
  const attrs = [
    `async`,
    `data-ks-resident-overlay="true"`,
    `src="${escapeHtmlAttr(config.loaderUrl)}"`,
  ];
  if (config.apiBase) {
    attrs.push(`data-api-base="${escapeHtmlAttr(config.apiBase)}"`);
  }
  attrs.push(`data-mode="${escapeHtmlAttr(config.mode)}"`);
  return `<script ${attrs.join(" ")}></script>`;
}

export function injectAdminOverlayHtml(html: string, config: AdminOverlayConfig): string {
  if (html.includes('data-ks-resident-overlay="true"') || html.includes(config.loaderUrl)) {
    return html;
  }
  const tag = renderAdminOverlayScript(config);
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${tag}</head>`);
  }
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${tag}</body>`);
  }
  return `${html}\n${tag}`;
}
