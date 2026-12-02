// Run after astro build so the request traverses the deployed Worker entrypoint.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { createTestHarness } from "wrangler";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { websiteAuth, ALLOWED_EMAIL } from "../src/lib/auth.ts";

const origin = "https://ncrmro.com";
const secret = randomBytes(32).toString("hex");
const harness = createTestHarness({ workers: [{
  configPath: "dist/server/wrangler.json",
  secrets: { AUTH_SECRET: secret, AUTH_GOOGLE_ID: "test", AUTH_GOOGLE_SECRET: "test" },
}] });
try {
  await harness.listen();
  const worker = harness.getWorker();
  const { MCP_AUTH: db } = await worker.getEnv();
  await db.exec(readFileSync(new URL("../migrations/mcp-auth/0001_mcp_oauth.sql", import.meta.url), "utf8"));
  const options = websiteAuth(origin, db, secret, { clientId: "test", clientSecret: "test" }).options;
  const auth = betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
  const { test } = await auth.$context;
  const owner = await test.saveUser(test.createUser({ email: ALLOWED_EMAIL, emailVerified: true }));
  const headers = await test.getAuthHeaders({ userId: owner.id });
  const base = origin + "/api/auth/oauth2/";
  const callback = "https://client.example/callback";
  const json = { "content-type": "application/json" };
  const registered = await worker.fetch(base + "register", {
    method: "POST", headers: json,
    body: JSON.stringify({ redirect_uris: [callback], token_endpoint_auth_method: "client_secret_post",
      grant_types: ["authorization_code", "refresh_token"] }),
  });
  const client = await registered.json();
  assert.ok(client.client_secret);
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: callback,
    response_type: "code", resource: origin + "/mcp", scope: "posts:read offline_access",
    state: "test", code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  const authorize = await worker.fetch(base + "authorize?" + query, { headers, redirect: "manual" });
  const consentURL = authorize.headers.get("location") ?? (await authorize.json()).url;
  const consent = new URL(consentURL, origin);
  assert.equal(consent.pathname, "/connect/consent");
  const approved = await worker.fetch(base + "consent", { method: "POST",
    headers: { ...json, origin, cookie: headers.get("cookie") },
    body: JSON.stringify({ accept: true, oauth_query: consent.search.slice(1) }) });
  const decision = await approved.json();
  const code = new URL(decision.redirect_uri ?? decision.url).searchParams.get("code");
  assert.ok(code);
  const form = new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret,
    grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback, resource: origin + "/mcp" });
  for (const browserHeaders of [{ origin: "https://other.example" }, { cookie: "session=test" }]) {
    const blocked = await worker.fetch(base + "token", { method: "POST", headers: browserHeaders, body: form });
    assert.equal(blocked.status, 403);
  }
  const exchange = await worker.fetch(base + "token", { method: "POST", body: form });
  assert.equal(exchange.status, 200);
  const issued = await exchange.json();
  assert.ok(issued.access_token && issued.refresh_token);
  console.log("Worker accepted the confidential client's PKCE exchange without an Origin header.");
} finally {
  await harness.close();
}
