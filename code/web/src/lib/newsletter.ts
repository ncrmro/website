export interface NewsletterPreparedStatement {
  bind(...values: unknown[]): {
    run(): Promise<unknown>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
  };
}

export interface NewsletterDatabase {
  prepare(query: string): NewsletterPreparedStatement;
}

export interface SubscribePayload {
  email: string;
  segment: string;
  surface: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  releaseId: string | null;
  website: string;
}

export interface UnsubscribeTokenPayload {
  v: 1;
  id?: string;
  email?: string;
}

export interface UnsubscribeTarget {
  id?: string;
  email?: string;
}

export interface AnalyticsEvent {
  event: "lead_unsubscribed";
  properties: {
    segment: string;
    surface: string;
    utm_campaign?: string;
  };
}

export interface SubscribeOptions {
  now?: () => Date;
  createId?: () => string;
  turnstileSecret?: string;
  allowBypassTurnstile?: boolean;
  expectedHostname?: string;
  fetchImpl?: typeof fetch;
}

export interface UnsubscribeOptions {
  secret?: string;
  now?: () => Date;
  posthogKey?: string;
  posthogHost?: string;
  fetchImpl?: typeof fetch;
  onEvent?: (event: AnalyticsEvent) => void | Promise<void>;
}

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^[a-z]{2,63}$/;

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_FIELD_LENGTH = 64;
const MAX_UTM_LENGTH = 128;
const MAX_TOKEN_LENGTH = 1024;
const UNSUBSCRIBE_DOMAIN_PREFIX = "newsletter-unsubscribe:v1:";
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(email)) return false;

  const atIndex = email.indexOf("@");
  if (atIndex <= 0 || atIndex !== email.lastIndexOf("@")) return false;

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  if (local.length === 0 || local.length > MAX_LOCAL_LENGTH) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!LOCAL_PART_RE.test(local)) return false;

  if (domain.length === 0 || domain.length > 253 || !domain.includes(".")) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!DOMAIN_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  if (!TLD_RE.test(tld)) return false;

  return true;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function sanitizeOptionalTag(value: unknown, fallback: string, maxLength: number): string {
  const cleaned = readString(value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeNullableTag(value: unknown, maxLength: number): string | null {
  const cleaned = readString(value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createUnsubscribeToken(
  target: UnsubscribeTarget,
  secret: string,
): Promise<string> {
  if (!secret) {
    throw new Error("Unsubscribe signing secret is required.");
  }
  const id = sanitizeNullableTag(target.id, MAX_UTM_LENGTH);
  const rawEmail = sanitizeNullableTag(target.email, MAX_EMAIL_LENGTH);
  const email = rawEmail ? normalizeEmail(rawEmail) : null;

  if (!id && !email) {
    throw new Error("Unsubscribe token requires subscriber id or email.");
  }

  const payload: UnsubscribeTokenPayload = {
    v: 1,
    ...(id ? { id } : {}),
    ...(email ? { email } : {}),
  };

  const encodedPayload = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    textEncoder.encode(`${UNSUBSCRIBE_DOMAIN_PREFIX}${encodedPayload}`),
  );
  const encodedSignature = bytesToBase64Url(new Uint8Array(signatureBuffer));
  return `${encodedPayload}.${encodedSignature}`;
}

export async function verifyUnsubscribeToken(
  token: string,
  secret: string,
): Promise<UnsubscribeTarget | null> {
  if (!token || !secret || token.length > MAX_TOKEN_LENGTH) return null;
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== token.lastIndexOf(".")) return null;

  const encodedPayload = token.slice(0, dotIndex);
  const encodedSignature = token.slice(dotIndex + 1);
  if (!encodedPayload || !encodedSignature) return null;

  const signatureBytes = base64UrlToBytes(encodedSignature);
  if (!signatureBytes || signatureBytes.length !== 32) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    textEncoder.encode(`${UNSUBSCRIBE_DOMAIN_PREFIX}${encodedPayload}`),
  );
  if (!valid) return null;

  const payloadBytes = base64UrlToBytes(encodedPayload);
  if (!payloadBytes) return null;

  try {
    const parsed: unknown = JSON.parse(textDecoder.decode(payloadBytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1) return null;

    const id = sanitizeNullableTag(record.id, MAX_UTM_LENGTH) ?? undefined;
    const rawEmail = sanitizeNullableTag(record.email, MAX_EMAIL_LENGTH);
    const email = rawEmail && isValidEmail(rawEmail) ? normalizeEmail(rawEmail) : undefined;
    if (!id && !email) return null;

    return {
      ...(id ? { id } : {}),
      ...(email ? { email } : {}),
    };
  } catch {
    return null;
  }
}

async function parseRequestBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";

  if (contentType === "application/json" || contentType === "") {
    try {
      const parsed: unknown = await request.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }

  if (
    contentType === "application/x-www-form-urlencoded" ||
    contentType === "multipart/form-data"
  ) {
    try {
      const formData = await request.formData();
      const record: Record<string, unknown> = {};
      for (const [key, value] of formData.entries()) {
        if (typeof value === "string") {
          record[key] = value;
        }
      }
      return record;
    } catch {
      return null;
    }
  }

  return null;
}

export async function verifyTurnstileToken(
  token: string,
  secret: string,
  remoteIp?: string | null,
  fetchImpl: typeof fetch = fetch,
  expectedHostname?: string,
): Promise<{ ok: true } | { ok: false; reason: "missing" | "invalid" | "unavailable" }> {
  const trimmedToken = token.trim();
  if (!trimmedToken) {
    return { ok: false, reason: "missing" };
  }

  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", trimmedToken);
  if (remoteIp && remoteIp.trim()) {
    form.set("remoteip", remoteIp.trim());
  }

  try {
    const resp = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) {
      return { ok: false, reason: "unavailable" };
    }
    const payload = (await resp.json().catch(() => null)) as {
      success?: boolean;
      hostname?: string;
    } | null;
    if (payload?.success !== true) {
      return { ok: false, reason: "invalid" };
    }
    if (
      expectedHostname &&
      payload.hostname &&
      payload.hostname.toLowerCase() !== expectedHostname.toLowerCase()
    ) {
      return { ok: false, reason: "invalid" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function handleSubscribeRequest(
  request: Request,
  db: NewsletterDatabase | undefined,
  options?: SubscribeOptions,
): Promise<Response> {
  const rawBody = await parseRequestBody(request);
  if (!rawBody) {
    return Response.json(
      { ok: false, error: "Invalid request body." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const website = readString(rawBody.website).trim();
  if (website.length > 0) {
    return Response.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS });
  }

  const email = normalizeEmail(readString(rawBody.email));
  if (!isValidEmail(email)) {
    return Response.json(
      { ok: false, error: "Please enter a valid email address." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const turnstileSecret = options?.turnstileSecret?.trim() ?? "";
  if (!options?.allowBypassTurnstile) {
    if (!turnstileSecret) {
      return Response.json(
        { ok: false, error: "Verification is not configured." },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    const turnstileToken = readString(
      rawBody["cf-turnstile-response"] ?? rawBody.turnstile_token,
    ).trim();
    const remoteIp = request.headers.get("CF-Connecting-IP");
    const verification = await verifyTurnstileToken(
      turnstileToken,
      turnstileSecret,
      remoteIp,
      options?.fetchImpl,
      options?.expectedHostname,
    );
    if (!verification.ok) {
      if (verification.reason === "unavailable") {
        return Response.json(
          { ok: false, error: "Verification service unavailable. Please try again." },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      return Response.json(
        { ok: false, error: "Please complete the verification check." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }
  }

  if (!db) {
    return Response.json(
      { ok: false, error: "Subscription storage is unavailable." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const segment = sanitizeOptionalTag(rawBody.segment, "newsletter", MAX_FIELD_LENGTH);
  const surface = sanitizeOptionalTag(rawBody.surface, "unknown", MAX_FIELD_LENGTH);
  const utmSource = sanitizeNullableTag(rawBody.utm_source, MAX_UTM_LENGTH);
  const utmMedium = sanitizeNullableTag(rawBody.utm_medium, MAX_UTM_LENGTH);
  const utmCampaign = sanitizeNullableTag(rawBody.utm_campaign, MAX_UTM_LENGTH);
  const utmContent = sanitizeNullableTag(rawBody.utm_content, MAX_UTM_LENGTH);
  const releaseId = sanitizeNullableTag(rawBody.release_id, MAX_UTM_LENGTH);
  const now = (options?.now ?? (() => new Date()))().toISOString();
  const id = (options?.createId ?? (() => crypto.randomUUID()))();

  try {
    await db
      .prepare(
        `INSERT INTO newsletter_subscribers (
          id, email, segment, surface,
          utm_source, utm_medium, utm_campaign, utm_content, release_id,
          consent, unsubscribed_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, NULL, ?10, ?10)
        ON CONFLICT(email) DO UPDATE SET
          segment = excluded.segment,
          surface = excluded.surface,
          utm_source = COALESCE(newsletter_subscribers.utm_source, excluded.utm_source),
          utm_medium = COALESCE(newsletter_subscribers.utm_medium, excluded.utm_medium),
          utm_campaign = COALESCE(newsletter_subscribers.utm_campaign, excluded.utm_campaign),
          utm_content = COALESCE(newsletter_subscribers.utm_content, excluded.utm_content),
          release_id = COALESCE(newsletter_subscribers.release_id, excluded.release_id),
          consent = 1,
          unsubscribed_at = NULL,
          updated_at = excluded.updated_at`,
      )
      .bind(
        id,
        email,
        segment,
        surface,
        utmSource,
        utmMedium,
        utmCampaign,
        utmContent,
        releaseId,
        now,
      )
      .run();
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`newsletter subscribe write failed (${name})`);
    return Response.json(
      { ok: false, error: "Unable to subscribe right now." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json(
    { ok: true, subscribed: true },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

async function emitUnsubscribedEvent(
  event: AnalyticsEvent,
  options?: UnsubscribeOptions,
): Promise<void> {
  if (options?.onEvent) {
    await options.onEvent(event);
  }

  const posthogKey = options?.posthogKey?.trim();
  if (!posthogKey) return;

  const host = (options?.posthogHost?.trim() || DEFAULT_POSTHOG_HOST).replace(/\/+$/, "");
  const fetchFn = options?.fetchImpl ?? fetch;

  try {
    await fetchFn(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: posthogKey,
        event: event.event,
        distinct_id: crypto.randomUUID(),
        properties: {
          ...event.properties,
          $process_person_profile: false,
        },
      }),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`newsletter unsubscribe analytics emit failed (${name})`);
  }
}

function prefersHtml(request: Request): boolean {
  if (request.method !== "GET") return false;
  const accept = request.headers.get("accept")?.toLowerCase() ?? "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

function unsubscribeHtmlResponse(status: number, heading: string, message: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${heading}</title>
</head>
<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;line-height:1.5;">
  <h1 style="font-size:1.25rem;margin-bottom:0.5rem;">${heading}</h1>
  <p>${message}</p>
  <p><a href="/">Return to ncrmro.com</a></p>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}

async function extractUnsubscribeToken(request: Request): Promise<string> {
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token")?.trim();
  if (queryToken) return queryToken;

  if (request.method === "POST") {
    const body = await parseRequestBody(request);
    if (body) {
      const bodyToken = readString(body.token).trim();
      if (bodyToken) return bodyToken;
    }
  }

  return "";
}

interface SubscriberAnalyticsRow {
  id: string;
  segment: string;
  surface: string;
  utm_campaign: string | null;
  unsubscribed_at: string | null;
}

export async function handleUnsubscribeRequest(
  request: Request,
  db: NewsletterDatabase | undefined,
  options?: UnsubscribeOptions,
): Promise<Response> {
  const secret = options?.secret?.trim() ?? "";
  if (!secret || !db) {
    if (prefersHtml(request)) {
      return unsubscribeHtmlResponse(
        503,
        "Unsubscribe unavailable",
        "Unsubscribe service is temporarily unavailable. Please try again later.",
      );
    }
    return Response.json(
      { ok: false, error: "Unsubscribe service is unavailable." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const token = await extractUnsubscribeToken(request);
  const target = await verifyUnsubscribeToken(token, secret);
  if (!target) {
    if (prefersHtml(request)) {
      return unsubscribeHtmlResponse(
        400,
        "Invalid unsubscribe link",
        "This unsubscribe link is invalid or malformed.",
      );
    }
    return Response.json(
      { ok: false, error: "Invalid unsubscribe token." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const now = (options?.now ?? (() => new Date()))().toISOString();

  try {
    const row = target.id
      ? await db
          .prepare(
            `SELECT id, segment, surface, utm_campaign, unsubscribed_at
             FROM newsletter_subscribers
             WHERE id = ?1`,
          )
          .bind(target.id)
          .first<SubscriberAnalyticsRow>()
      : await db
          .prepare(
            `SELECT id, segment, surface, utm_campaign, unsubscribed_at
             FROM newsletter_subscribers
             WHERE email = ?1`,
          )
          .bind(target.email)
          .first<SubscriberAnalyticsRow>();

    if (row) {
      await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET consent = 0, unsubscribed_at = ?1, updated_at = ?1
           WHERE id = ?2`,
        )
        .bind(now, row.id)
        .run();

      if (row.unsubscribed_at === null) {
        await emitUnsubscribedEvent(
          {
            event: "lead_unsubscribed",
            properties: {
              segment: row.segment,
              surface: row.surface,
              ...(row.utm_campaign ? { utm_campaign: row.utm_campaign } : {}),
            },
          },
          options,
        );
      }
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error(`newsletter unsubscribe write failed (${name})`);
    if (prefersHtml(request)) {
      return unsubscribeHtmlResponse(
        500,
        "Unable to unsubscribe",
        "Unable to process your unsubscribe request right now.",
      );
    }
    return Response.json(
      { ok: false, error: "Unable to unsubscribe right now." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  if (prefersHtml(request)) {
    return unsubscribeHtmlResponse(
      200,
      "Unsubscribed",
      "You have been unsubscribed from future newsletter emails.",
    );
  }

  return Response.json(
    { ok: true, unsubscribed: true },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
