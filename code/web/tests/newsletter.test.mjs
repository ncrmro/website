import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleSubscribeRequest, isValidEmail } from "../src/lib/newsletter.ts";

function createTestD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    readFileSync(
      new URL("../migrations/mcp-auth/0002_newsletter_subscribers.sql", import.meta.url),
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
          };
        },
      };
    },
  };

  return { sqlite, d1 };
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

test("POST /api/subscribe accepts JSON, upserts idempotently, and preserves created_at", async () => {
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
        utm_source: "rss",
      }),
    }),
    d1,
    { now: () => timestamps[idx++], createId: () => "sub-1" },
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
    { now: () => timestamps[idx++], createId: () => "sub-2" },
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
    utm_source: "rss",
    consent: 1,
    unsubscribed_at: null,
    created_at: "2026-06-01T12:00:00.000Z",
    updated_at: "2026-06-02T15:30:00.000Z",
  });

  sqlite.close();
});

test("POST /api/subscribe accepts form-encoded body", async () => {
  const { sqlite, d1 } = createTestD1();
  const body = new URLSearchParams({
    email: "form.reader@example.com",
    surface: "site_newsletter",
  });

  const res = await handleSubscribeRequest(
    new Request("https://ncrmro.com/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    }),
    d1,
  );

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, subscribed: true });

  const row = sqlite.prepare("SELECT email, segment, surface, consent FROM newsletter_subscribers").get();
  assert.deepEqual({ ...row }, {
    email: "form.reader@example.com",
    segment: "newsletter",
    surface: "site_newsletter",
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
  );
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).ok, false);

  const count = sqlite.prepare("SELECT COUNT(*) as n FROM newsletter_subscribers").get();
  assert.equal(count.n, 0);

  sqlite.close();
});
