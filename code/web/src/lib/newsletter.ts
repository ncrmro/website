export interface NewsletterPreparedStatement {
  bind(...values: unknown[]): {
    run(): Promise<unknown>;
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
  website: string;
}

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^[a-z]{2,63}$/;

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_FIELD_LENGTH = 64;
const MAX_UTM_LENGTH = 128;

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

async function parseSubscribeBody(request: Request): Promise<Record<string, unknown> | null> {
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

export async function handleSubscribeRequest(
  request: Request,
  db: NewsletterDatabase | undefined,
  options?: { now?: () => Date; createId?: () => string },
): Promise<Response> {
  const rawBody = await parseSubscribeBody(request);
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

  if (!db) {
    return Response.json(
      { ok: false, error: "Subscription storage is unavailable." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const segment = sanitizeOptionalTag(rawBody.segment, "newsletter", MAX_FIELD_LENGTH);
  const surface = sanitizeOptionalTag(rawBody.surface, "unknown", MAX_FIELD_LENGTH);
  const utmSource = sanitizeNullableTag(rawBody.utm_source, MAX_UTM_LENGTH);
  const now = (options?.now ?? (() => new Date()))().toISOString();
  const id = (options?.createId ?? (() => crypto.randomUUID()))();

  try {
    await db
      .prepare(
        `INSERT INTO newsletter_subscribers (
          id, email, segment, surface, utm_source, consent, unsubscribed_at, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 1, NULL, ?6, ?6)
        ON CONFLICT(email) DO UPDATE SET
          segment = excluded.segment,
          surface = excluded.surface,
          utm_source = COALESCE(excluded.utm_source, newsletter_subscribers.utm_source),
          consent = 1,
          unsubscribed_at = NULL,
          updated_at = excluded.updated_at`,
      )
      .bind(id, email, segment, surface, utmSource, now)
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
