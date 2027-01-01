import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  ATTRIBUTION_STORAGE_KEY,
  captureFirstTouchAttribution,
  getCurrentAttribution,
  readStoredAttribution,
} from "../src/lib/attribution.ts";
import {
  createUnsubscribeToken,
  handleSubscribeRequest,
  handleUnsubscribeRequest,
  isValidEmail,
  verifyUnsubscribeToken,
} from "../src/lib/newsletter.ts";

function createTestD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    readFileSync(
      new URL("../migrations/mcp-auth/0002_newsletter_subscribers.sql", import.meta.url),
      "utf8",
    ),
  );
  sqlite.exec(
    readFileSync(
      new URL("../migrations/mcp-auth/0003_newsletter_attribution.sql", import.meta.url),
      "utf8",
    ),
  );

  const d1 = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            async run() {
              const stmt = sqlite.prepare(query);
              stmt.run(...values);
              return { success: true };
            },
            async first() {
              const stmt = sqlite.prepare(query);
              const row = stmt.get(...values);
              return row ? { ...row } : null;
            },
          };
        },
      };
    },
  };

  return { sqlite, d1 };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test("isValidEmail enforces strict email validation", () => {
  assert.equal(isValidEmail("reader@example.com"), true);
  assert.equal(isValidEmail("  Reader+News@Sub.Example.org  "), true);
  assert.equal(isValidEmail(""), false);
  assert.equal(isValidEmail("not-an-email"), false);
  assert.equal(isValidEmail("a@b"), false);
  assert.equal(isValidEmail("a@.example.com"), false);
  assert.equal(isValidEmail(".a@example.com"), false);
  assert.equal(isValidEmail("a..b@example.com"), false);
  assert.equal(isValidEmail("a@example.c"), false);
  assert.equal(isValidEmail("a b@example.com"), false);
  assert.equal(isValidEmail("a@b@example.com"), false);
});

test("POST /api/subscribe persists attribution fields, upserts idempotently, and preserves first-touch UTMs when incoming values are null", async () => {
  const { sqlite, d1 } = createTestD1();
  const timestamps = [
    new Date("2026-06-01T12:00:00.000Z"),
    new Date("2026-06-02T15:30:00.000Z"),
  ];
  let idx = 0;

  const first = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "  Reader@Example.COM ",
        segment: "newsletter",
        surface: "site_newsletter",
        utm_source: "email",
        utm_medium: "broadcast",
        utm_campaign: "MKT-021",
        utm_content: "issue-01",
        release_id: "ks/nas/v1.0.0-rc.1",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => timestamps[idx++], createId: () => "sub-1" },
  );

  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await first.json(), { ok: true, subscribed: true });

  // Simulate an unsubscribe before re-subscribing to verify consent reset
  sqlite.exec("UPDATE newsletter_subscribers SET consent = 0, unsubscribed_at = '2026-06-01T18:00:00.000Z'");

  const second = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "reader@example.com",
        segment: "updates",
        surface: "post_footer",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => timestamps[idx++], createId: () => "sub-2" },
  );

  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, subscribed: true });

  const rows = sqlite.prepare("SELECT * FROM newsletter_subscribers").all();
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0] }, {
    id: "sub-1",
    email: "reader@example.com",
    segment: "updates",
    surface: "post_footer",
    utm_source: "email",
    utm_medium: "broadcast",
    utm_campaign: "MKT-021",
    utm_content: "issue-01",
    release_id: "ks/nas/v1.0.0-rc.1",
    consent: 1,
    unsubscribed_at: null,
    created_at: "2026-06-01T12:00:00.000Z",
    updated_at: "2026-06-02T15:30:00.000Z",
  });

  const indexRow = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_newsletter_subscribers_utm_campaign'",
    )
    .get();
  assert.equal(indexRow?.name, "idx_newsletter_subscribers_utm_campaign");

  sqlite.close();
});

test("POST /api/subscribe preserves existing first-touch UTMs when re-subscribing with different non-null UTMs and backfills NULL fields", async () => {
  const { sqlite, d1 } = createTestD1();
  const timestamps = [
    new Date("2026-06-01T12:00:00.000Z"),
    new Date("2026-06-05T16:45:00.000Z"),
  ];
  let idx = 0;

  const first = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "first-touch@example.com",
        segment: "newsletter",
        surface: "site_newsletter",
        utm_source: "email",
        utm_medium: "broadcast",
        utm_campaign: "MKT-021",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => timestamps[idx++], createId: () => "sub-ft-1" },
  );
  assert.equal(first.status, 200);

  const second = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "first-touch@example.com",
        segment: "updates",
        surface: "post_footer",
        utm_source: "x",
        utm_medium: "social",
        utm_campaign: "MKT-099",
        utm_content: "hero-cta",
        release_id: "ks/nas/v1.0.0-rc.2",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => timestamps[idx++], createId: () => "sub-ft-2" },
  );
  assert.equal(second.status, 200);

  const row = sqlite.prepare("SELECT * FROM newsletter_subscribers WHERE id = 'sub-ft-1'").get();
  assert.deepEqual({ ...row }, {
    id: "sub-ft-1",
    email: "first-touch@example.com",
    segment: "updates",
    surface: "post_footer",
    utm_source: "email",
    utm_medium: "broadcast",
    utm_campaign: "MKT-021",
    utm_content: "hero-cta",
    release_id: "ks/nas/v1.0.0-rc.2",
    consent: 1,
    unsubscribed_at: null,
    created_at: "2026-06-01T12:00:00.000Z",
    updated_at: "2026-06-05T16:45:00.000Z",
  });

  sqlite.close();
});

test("POST /api/subscribe accepts form-encoded body", async () => {
  const { sqlite, d1 } = createTestD1();
  const body = new URLSearchParams({
    email: "form.reader@example.com",
    surface: "site_newsletter",
    utm_source: "github",
    utm_medium: "referral",
    utm_campaign: "MKT-022",
  });

  const res = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    }),
    d1,
    { allowBypassTurnstile: true },
  );

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, subscribed: true });

  const row = sqlite
    .prepare(
      "SELECT email, segment, surface, utm_source, utm_medium, utm_campaign, consent FROM newsletter_subscribers",
    )
    .get();
  assert.deepEqual({ ...row }, {
    email: "form.reader@example.com",
    segment: "newsletter",
    surface: "site_newsletter",
    utm_source: "github",
    utm_medium: "referral",
    utm_campaign: "MKT-022",
    consent: 1,
  });

  sqlite.close();
});

test("POST /api/subscribe silently accepts honeypot without writing to D1", async () => {
  const { sqlite, d1 } = createTestD1();

  const res = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bot@example.com",
        website: "https://spam.example",
      }),
    }),
    d1,
    { allowBypassTurnstile: true },
  );

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });

  const count = sqlite.prepare("SELECT COUNT(*) as n FROM newsletter_subscribers").get();
  assert.equal(count.n, 0);

  sqlite.close();
});

test("POST /api/subscribe rejects invalid email and malformed body with 400", async () => {
  const { sqlite, d1 } = createTestD1();

  const badEmail = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-valid" }),
    }),
    d1,
    { allowBypassTurnstile: true },
  );
  assert.equal(badEmail.status, 400);
  assert.equal((await badEmail.json()).ok, false);

  const badJson = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    }),
    d1,
    { allowBypassTurnstile: true },
  );
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).ok, false);

  const count = sqlite.prepare("SELECT COUNT(*) as n FROM newsletter_subscribers").get();
  assert.equal(count.n, 0);

  sqlite.close();
});

test("GET /api/unsubscribe verifies signed token, updates consent/unsubscribed_at, and emits zero-PII lead_unsubscribed", async () => {
  const { sqlite, d1 } = createTestD1();
  const secret = "test-unsubscribe-secret-32-bytes-minimum";

  await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "unsub.reader@example.com",
        segment: "newsletter",
        surface: "site_newsletter",
        utm_source: "email",
        utm_campaign: "MKT-021",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => new Date("2026-06-01T12:00:00.000Z"), createId: () => "sub-unsub-1" },
  );

  const token = await createUnsubscribeToken({ id: "sub-unsub-1" }, secret);
  assert.deepEqual(await verifyUnsubscribeToken(token, secret), { id: "sub-unsub-1" });

  const capturedPayloads = [];
  const fetchImpl = async (url, init) => {
    capturedPayloads.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response("ok", { status: 200 });
  };

  const events = [];
  const res = await handleUnsubscribeRequest(
    new Request(`https://ncrmro.com/api/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    }),
    d1,
    { allowBypassTurnstile: true,
      secret,
      now: () => new Date("2026-06-03T09:15:00.000Z"),
      posthogKey: "phc_test_key",
      posthogHost: "https://us.i.posthog.com",
      fetchImpl,
      onEvent: (ev) => events.push(ev),
    },
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await res.json(), { ok: true, unsubscribed: true });

  const row = sqlite
    .prepare("SELECT consent, unsubscribed_at, updated_at FROM newsletter_subscribers WHERE id = 'sub-unsub-1'")
    .get();
  assert.deepEqual({ ...row }, {
    consent: 0,
    unsubscribed_at: "2026-06-03T09:15:00.000Z",
    updated_at: "2026-06-03T09:15:00.000Z",
  });

  assert.deepEqual(events, [
    {
      event: "lead_unsubscribed",
      properties: {
        segment: "newsletter",
        surface: "site_newsletter",
        utm_campaign: "MKT-021",
      },
    },
  ]);

  assert.equal(capturedPayloads.length, 1);
  assert.equal(capturedPayloads[0].url, "https://us.i.posthog.com/capture/");
  assert.equal(capturedPayloads[0].body.event, "lead_unsubscribed");
  assert.equal(capturedPayloads[0].body.properties.segment, "newsletter");
  assert.equal(capturedPayloads[0].body.properties.surface, "site_newsletter");
  assert.equal(capturedPayloads[0].body.properties.utm_campaign, "MKT-021");
  assert.equal(capturedPayloads[0].body.properties.$process_person_profile, false);
  // Zero PII check: no email or subscriber id anywhere in analytics payload
  const serialized = JSON.stringify(capturedPayloads[0].body);
  assert.equal(serialized.includes("unsub.reader@example.com"), false);
  assert.equal(serialized.includes("sub-unsub-1"), false);

  sqlite.close();
});

test("POST /api/unsubscribe supports RFC 8058 one-click List-Unsubscribe-Post", async () => {
  const { sqlite, d1 } = createTestD1();
  const secret = "test-unsubscribe-secret-32-bytes-minimum";

  await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "oneclick@example.com",
        segment: "newsletter",
        surface: "site_newsletter",
        utm_campaign: "MKT-030",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => new Date("2026-06-01T12:00:00.000Z"), createId: () => "sub-8058" },
  );

  // Token bound to normalized email
  const token = await createUnsubscribeToken({ email: "ONECLICK@Example.com" }, secret);

  const events = [];
  const res = await handleUnsubscribeRequest(
    new Request(`https://ncrmro.com/api/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }),
    }),
    d1,
    { allowBypassTurnstile: true,
      secret,
      now: () => new Date("2026-06-04T10:00:00.000Z"),
      onEvent: (ev) => events.push(ev),
    },
  );

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, unsubscribed: true });

  const row = sqlite
    .prepare("SELECT consent, unsubscribed_at, updated_at FROM newsletter_subscribers WHERE id = 'sub-8058'")
    .get();
  assert.deepEqual({ ...row }, {
    consent: 0,
    unsubscribed_at: "2026-06-04T10:00:00.000Z",
    updated_at: "2026-06-04T10:00:00.000Z",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "lead_unsubscribed");
  assert.equal(events[0].properties.utm_campaign, "MKT-030");

  sqlite.close();
});

test("unsubscribe rejects tampered, wrong-secret, and missing tokens with 400 without mutating DB", async () => {
  const { sqlite, d1 } = createTestD1();
  const secret = "test-unsubscribe-secret-32-bytes-minimum";

  await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "protected@example.com",
        segment: "newsletter",
        surface: "site_newsletter",
      }),
    }),
    d1,
    { allowBypassTurnstile: true, now: () => new Date("2026-06-01T12:00:00.000Z"), createId: () => "sub-protected" },
  );

  const validToken = await createUnsubscribeToken({ id: "sub-protected" }, secret);
  const [payloadPart, sigPart] = validToken.split(".");
  const tamperedToken = `${payloadPart}.${sigPart.slice(0, -1)}${sigPart.endsWith("A") ? "B" : "A"}`;
  const wrongSecretToken = await createUnsubscribeToken({ id: "sub-protected" }, "wrong-secret");

  const events = [];
  for (const badToken of [tamperedToken, wrongSecretToken, "not-a-token", ""]) {
    const url = badToken
      ? `https://ncrmro.com/api/unsubscribe?token=${encodeURIComponent(badToken)}`
      : "https://ncrmro.com/api/unsubscribe";
    const res = await handleUnsubscribeRequest(
      new Request(url, { method: "GET", headers: { Accept: "application/json" } }),
      d1,
      { secret, onEvent: (ev) => events.push(ev) },
    );
    assert.equal(res.status, 400);
    assert.equal((await res.json()).ok, false);
  }

  const row = sqlite
    .prepare("SELECT consent, unsubscribed_at FROM newsletter_subscribers WHERE id = 'sub-protected'")
    .get();
  assert.deepEqual({ ...row }, { consent: 1, unsubscribed_at: null });
  assert.equal(events.length, 0);

  sqlite.close();
});

test("sessionStorage attribution helper persists first-touch UTMs with zero PII and applies URL precedence", () => {
  const storage = createMemoryStorage();

  // First landing with UTMs + external referrer containing query string
  const first = captureFirstTouchAttribution({
    storage,
    search: "?utm_source=email&utm_medium=broadcast&utm_campaign=MKT-021&utm_content=issue-01&email=secret@example.com",
    pathname: "/posts/keystone",
    referrer: "https://newsletter.example/issues/1?subscriber=secret@example.com",
    origin: "https://ncrmro.com",
    now: () => new Date("2026-12-21T00:00:00.000Z"),
  });

  assert.deepEqual(first, {
    utm_source: "email",
    utm_medium: "broadcast",
    utm_campaign: "MKT-021",
    utm_content: "issue-01",
    initial_referrer: "https://newsletter.example/issues/1",
    landing_path: "/posts/keystone",
    captured_at: "2026-12-21T00:00:00Z",
  });

  const rawStored = storage.getItem(ATTRIBUTION_STORAGE_KEY);
  assert.ok(rawStored);
  assert.equal(rawStored.includes("secret@example.com"), false);
  assert.deepEqual(readStoredAttribution(storage), first);

  // Intra-site navigation without query params preserves stored UTMs
  captureFirstTouchAttribution({
    storage,
    search: "",
    pathname: "/about",
    referrer: "https://ncrmro.com/posts/keystone",
    origin: "https://ncrmro.com",
    now: () => new Date("2026-12-21T00:05:00.000Z"),
  });
  assert.deepEqual(getCurrentAttribution({ storage, search: "" }), {
    utm_source: "email",
    utm_medium: "broadcast",
    utm_campaign: "MKT-021",
    utm_content: "issue-01",
  });

  // Current URL query params override stored values when present
  assert.deepEqual(
    getCurrentAttribution({
      storage,
      search: "?utm_campaign=MKT-099&release_id=ks/nas/v1.0.0-rc.1",
    }),
    {
      utm_source: "email",
      utm_medium: "broadcast",
      utm_campaign: "MKT-099",
      utm_content: "issue-01",
      release_id: "ks/nas/v1.0.0-rc.1",
    },
  );
});

test("POST /api/subscribe fails closed on missing secret (503) and invalid Turnstile token (403)", async () => {
  const { d1: db, sqlite } = createTestD1();

  // Fail closed when Turnstile secret is missing in production (allowBypassTurnstile not set)
  const unconfiguredResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "human@example.com", "cf-turnstile-response": "tok" }),
    }),
    db,
  );
  assert.equal(unconfiguredResp.status, 503);

  // Missing token -> 403
  const missingResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bot@example.com" }),
    }),
    db,
    { turnstileSecret: "test-secret" },
  );
  assert.equal(missingResp.status, 403);

  // Invalid token -> 403 and no DB write
  const invalidResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
      body: JSON.stringify({ email: "bot@example.com", "cf-turnstile-response": "bad-token" }),
    }),
    db,
    {
      turnstileSecret: "test-secret",
      fetchImpl: async () => Response.json({ success: false }),
    },
  );
  assert.equal(invalidResp.status, 403);
  assert.equal(sqlite.prepare("SELECT COUNT(*) as n FROM newsletter_subscribers").get().n, 0);

  // Hostname mismatch -> 403
  const mismatchResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bot@example.com", "cf-turnstile-response": "other-host" }),
    }),
    db,
    {
      turnstileSecret: "test-secret",
      expectedHostname: "ncrmro.com",
      fetchImpl: async () => Response.json({ success: true, hostname: "evil.example" }),
    },
  );
  assert.equal(mismatchResp.status, 403);

  // Upstream failure -> 503
  const downResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "human@example.com", "cf-turnstile-response": "ok-token" }),
    }),
    db,
    {
      turnstileSecret: "test-secret",
      fetchImpl: async () => new Response("error", { status: 502 }),
    },
  );
  assert.equal(downResp.status, 503);

  // Valid token + matching hostname -> 200 and writes to D1
  let seenBody = "";
  const okResp = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
      body: JSON.stringify({ email: "human@example.com", "cf-turnstile-response": "valid-token" }),
    }),
    db,
    {
      turnstileSecret: "test-secret",
      expectedHostname: "ncrmro.com",
      fetchImpl: async (_url, init) => {
        seenBody = String(init?.body ?? "");
        return Response.json({ success: true, hostname: "ncrmro.com" });
      },
    },
  );
  assert.equal(okResp.status, 200);
  assert.ok(seenBody.includes("secret=test-secret"));
  assert.ok(seenBody.includes("response=valid-token"));
  assert.ok(seenBody.includes("remoteip=203.0.113.10"));
  assert.equal(sqlite.prepare("SELECT COUNT(*) as n FROM newsletter_subscribers").get().n, 1);
});

test("vendored Drizzle D1 newsletter schema matches canonical foundry contract digest", () => {
  const bytes = readFileSync(new URL("../src/db/newsletter-schema.ts", import.meta.url));
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha, "8044b6678a719b7004a7412a5b175736e6c0bda451464faab9bcce30b5a72484");
});
