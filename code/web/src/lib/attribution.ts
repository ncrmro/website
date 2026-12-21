export const ATTRIBUTION_STORAGE_KEY = "site_attribution_v1";

const MAX_TAG_LENGTH = 128;
const MAX_PATH_LENGTH = 256;

export interface SiteAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  initial_referrer?: string;
  landing_path?: string;
  captured_at: string;
}

export interface AttributionParams {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  release_id?: string;
}

export interface AttributionEnvironment {
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  search?: string;
  pathname?: string;
  referrer?: string;
  origin?: string;
  now?: () => Date;
}

function sanitizeTag(raw: unknown, maxLength = MAX_TAG_LENGTH): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeReferrer(raw: unknown, currentOrigin?: string): string | undefined {
  const cleaned = sanitizeTag(raw, MAX_PATH_LENGTH);
  if (!cleaned) return undefined;
  try {
    const url = new URL(cleaned);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (currentOrigin && url.origin === currentOrigin) return undefined;
    // Strip query params and hash to prevent accidental PII/token leakage in referrers.
    return `${url.origin}${url.pathname}`.slice(0, MAX_PATH_LENGTH);
  } catch {
    return undefined;
  }
}

function sanitizeLandingPath(raw: unknown): string | undefined {
  const cleaned = sanitizeTag(raw, MAX_PATH_LENGTH);
  if (!cleaned) return undefined;
  const pathOnly = cleaned.split(/[?#]/, 1)[0];
  return pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}`;
}

function resolveEnv(env?: AttributionEnvironment) {
  const hasWindow = typeof window !== "undefined";
  let defaultStorage: Pick<Storage, "getItem" | "setItem"> | null = null;
  if (env?.storage !== undefined) {
    defaultStorage = env.storage;
  } else if (hasWindow) {
    try {
      defaultStorage = window.sessionStorage;
    } catch {
      defaultStorage = null;
    }
  }

  return {
    storage: defaultStorage,
    search: env?.search ?? (hasWindow ? window.location.search : ""),
    pathname: env?.pathname ?? (hasWindow ? window.location.pathname : "/"),
    referrer: env?.referrer ?? (typeof document !== "undefined" ? document.referrer : ""),
    origin: env?.origin ?? (hasWindow ? window.location.origin : undefined),
    now: env?.now ?? (() => new Date()),
  };
}

function readUrlUtms(search: string): AttributionParams {
  const params = new URLSearchParams(search);
  const result: AttributionParams = {};
  const utmSource = sanitizeTag(params.get("utm_source"));
  const utmMedium = sanitizeTag(params.get("utm_medium"));
  const utmCampaign = sanitizeTag(params.get("utm_campaign"));
  const utmContent = sanitizeTag(params.get("utm_content"));
  const releaseId = sanitizeTag(params.get("release_id"));

  if (utmSource) result.utm_source = utmSource;
  if (utmMedium) result.utm_medium = utmMedium;
  if (utmCampaign) result.utm_campaign = utmCampaign;
  if (utmContent) result.utm_content = utmContent;
  if (releaseId) result.release_id = releaseId;

  return result;
}

export function readStoredAttribution(
  storage?: Pick<Storage, "getItem"> | null,
): SiteAttribution | null {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;

  if (!target) return null;

  try {
    const raw = target.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const capturedAt = sanitizeTag(record.captured_at, 64);
    if (!capturedAt) return null;

    const attribution: SiteAttribution = { captured_at: capturedAt };
    const utmSource = sanitizeTag(record.utm_source);
    const utmMedium = sanitizeTag(record.utm_medium);
    const utmCampaign = sanitizeTag(record.utm_campaign);
    const utmContent = sanitizeTag(record.utm_content);
    const initialReferrer = sanitizeReferrer(record.initial_referrer);
    const landingPath = sanitizeLandingPath(record.landing_path);

    if (utmSource) attribution.utm_source = utmSource;
    if (utmMedium) attribution.utm_medium = utmMedium;
    if (utmCampaign) attribution.utm_campaign = utmCampaign;
    if (utmContent) attribution.utm_content = utmContent;
    if (initialReferrer) attribution.initial_referrer = initialReferrer;
    if (landingPath) attribution.landing_path = landingPath;

    return attribution;
  } catch {
    return null;
  }
}

/**
 * Captures first-touch campaign attribution into sessionStorage (`site_attribution_v1`)
 * without setting any cookies or storing PII.
 */
export function captureFirstTouchAttribution(
  env?: AttributionEnvironment,
): SiteAttribution | null {
  const resolved = resolveEnv(env);
  const existing = readStoredAttribution(resolved.storage);
  const current = readUrlUtms(resolved.search);

  const next: SiteAttribution = existing
    ? {
        ...existing,
        ...(existing.utm_source ? {} : current.utm_source ? { utm_source: current.utm_source } : {}),
        ...(existing.utm_medium ? {} : current.utm_medium ? { utm_medium: current.utm_medium } : {}),
        ...(existing.utm_campaign
          ? {}
          : current.utm_campaign
            ? { utm_campaign: current.utm_campaign }
            : {}),
        ...(existing.utm_content
          ? {}
          : current.utm_content
            ? { utm_content: current.utm_content }
            : {}),
      }
    : {
        ...(current.utm_source ? { utm_source: current.utm_source } : {}),
        ...(current.utm_medium ? { utm_medium: current.utm_medium } : {}),
        ...(current.utm_campaign ? { utm_campaign: current.utm_campaign } : {}),
        ...(current.utm_content ? { utm_content: current.utm_content } : {}),
        ...(sanitizeReferrer(resolved.referrer, resolved.origin)
          ? { initial_referrer: sanitizeReferrer(resolved.referrer, resolved.origin) }
          : {}),
        ...(sanitizeLandingPath(resolved.pathname)
          ? { landing_path: sanitizeLandingPath(resolved.pathname) }
          : {}),
        captured_at: resolved.now().toISOString().replace(/\.\d{3}Z$/, "Z"),
      };

  if (resolved.storage) {
    try {
      resolved.storage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }

  return next;
}

/**
 * Resolves attribution for API submissions and analytics events.
 * Precedence: current URL query params override stored `site_attribution_v1` values.
 */
export function getCurrentAttribution(env?: AttributionEnvironment): AttributionParams {
  const resolved = resolveEnv(env);
  const stored = readStoredAttribution(resolved.storage);
  const current = readUrlUtms(resolved.search);

  const utmSource = current.utm_source ?? stored?.utm_source;
  const utmMedium = current.utm_medium ?? stored?.utm_medium;
  const utmCampaign = current.utm_campaign ?? stored?.utm_campaign;
  const utmContent = current.utm_content ?? stored?.utm_content;
  const releaseId = current.release_id;

  return {
    ...(utmSource ? { utm_source: utmSource } : {}),
    ...(utmMedium ? { utm_medium: utmMedium } : {}),
    ...(utmCampaign ? { utm_campaign: utmCampaign } : {}),
    ...(utmContent ? { utm_content: utmContent } : {}),
    ...(releaseId ? { release_id: releaseId } : {}),
  };
}
