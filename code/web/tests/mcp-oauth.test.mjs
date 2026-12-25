import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { protectPosts } from "../src/mcp/auth.ts";
import { websiteAuth, hasOwnerSession, hasAuthenticatedSession, issuerPath, ALLOWED_EMAIL } from "../src/lib/auth.ts";

test("a registered client needs owner consent and PKCE for a scoped posts token", async () => {
  const origin = "https://website.example";
  const resource = origin + "/mcp";
  const issuer = origin + issuerPath;
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../migrations/mcp-auth/0001_mcp_oauth.sql", import.meta.url),
      "utf8",
    ),
  );
  const options = websiteAuth(origin, db, randomBytes(32).toString("hex"), {
    clientId: "test",
    clientSecret: "test",
  }).options;
  const auth = betterAuth({
    ...options,
    plugins: [...options.plugins, testUtils()],
  });
  const call = (url, init) => auth.handler(new Request(url, init));
  const metadata = await (
    await call(origin + "/.well-known/oauth-protected-resource/mcp")
  ).json();
  assert.equal(metadata.resource, resource);
  const discovery = await (
    await call(origin + "/.well-known/oauth-authorization-server" + issuerPath)
  ).json();
  assert.equal(discovery.issuer, issuer);
  const redirect = "http://127.0.0.1:5555/callback";
  const json = { "Content-Type": "application/json" };
  assert.equal(issuerPath, "/api/auth");
  const signIn = await call(issuer + "/sign-in/social", {
    method: "POST", headers: { ...json, origin },
    body: JSON.stringify({ provider: "google", callbackURL: "/admin/posts/new" }),
  });
  assert.equal(signIn.status, 200);
  const google = new URL((await signIn.json()).url);
  assert.equal(google.hostname, "accounts.google.com");
  assert.equal(google.searchParams.get("redirect_uri"), origin + "/api/auth/callback/google");
  const client = await (
    await call(discovery.registration_endpoint, {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        client_name: "Test writer",
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    })
  ).json();
  assert.ok(client.client_id, JSON.stringify(client));
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(discovery.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirect,
    scope: "posts:read posts:edit posts:publish offline_access",
    resource,
    state: "test-state",
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const redirectFrom = async (response) => {
    const location = response.headers.get("location");
    if (location) return new URL(location, origin);
    const data = await response.json();
    assert.ok(data.url || data.redirect_uri, JSON.stringify(data));
    return new URL(data.url || data.redirect_uri, origin);
  };
  assert.equal(
    (await redirectFrom(await call(url))).pathname,
    "/connect/login",
  );
  const ctx = await auth.$context;
  const user = await ctx.test.saveUser(
    ctx.test.createUser({ email: ALLOWED_EMAIL, emailVerified: true }),
  );
  const headers = await ctx.test.getAuthHeaders({ userId: user.id });
  assert.equal(await hasOwnerSession(auth, new Headers()), false);
  assert.equal(await hasOwnerSession(auth, headers), true);
  async function decision(accept) {
    const consent = await redirectFrom(await call(url, { headers }));
    assert.equal(consent.pathname, "/connect/consent");
    return redirectFrom(
      await call(issuer + "/oauth2/consent", {
        method: "POST",
        headers: { ...json, cookie: headers.get("cookie"), origin },
        body: JSON.stringify({
          accept,
          ...(accept && { scope: "posts:read offline_access" }),
          oauth_query: consent.search.slice(1),
        }),
      }),
    );
  }
  assert.equal(
    (await decision(false)).searchParams.get("error"),
    "access_denied",
  );
  const approved = await decision(true);
  assert.equal(approved.searchParams.get("state"), "test-state");
  const token = async (fields) =>
    (
      await call(discovery.token_endpoint, {
        method: "POST",
        body: new URLSearchParams({
          client_id: client.client_id,
          resource,
          ...fields,
        }),
      })
    ).json();
  const issued = await token({
    grant_type: "authorization_code",
    code_verifier: verifier,
    redirect_uri: redirect,
    code: approved.searchParams.get("code"),
  });
  assert.ok(issued.refresh_token, JSON.stringify(issued));
  const check = async (token, audienceOrigin = origin) => {
    const response = await protectPosts(
      auth,
      audienceOrigin,
      async (_, grants) => Response.json([...grants]),
    )(new Request(resource, { headers: { authorization: "Bearer " + token } }));
    return response.ok ? new Set(await response.json()) : null;
  };
  assert.deepEqual(
    await check(issued.access_token),
    new Set(["posts:read", "offline_access"]),
  );
  assert.equal(await check(issued.access_token, "https://other.example"), null);
  const refreshed = await token({
    grant_type: "refresh_token",
    refresh_token: issued.refresh_token,
  });
  assert.ok((await check(refreshed.access_token)).has("posts:read"));
  db.exec('delete from "oauthConsent"');
  assert.equal(await check(refreshed.access_token), null);
  await call(issuer + "/sign-out", {
    method: "POST", headers: { ...json, cookie: headers.get("cookie"), origin }, body: "{}",
  });
  assert.equal(await hasOwnerSession(auth, headers), false);
  db.exec("UPDATE user SET email = 'other@example.invalid'");
  const other = await ctx.test.getAuthHeaders({ userId: user.id });
  assert.equal(await hasOwnerSession(auth, other), false);
  assert.equal(await hasAuthenticatedSession(auth, other), true);
  const guest = await ctx.test.saveUser(
    ctx.test.createUser({ email: "guest@gmail.com", emailVerified: true }),
  );
  assert.ok(guest?.id);
  const guestHeaders = await ctx.test.getAuthHeaders({ userId: guest.id });
  assert.equal(await hasAuthenticatedSession(auth, guestHeaders), true);
  assert.equal(await hasOwnerSession(auth, guestHeaders), false);
  const unverified = await ctx.test.saveUser(
    ctx.test.createUser({ email: "unverified@gmail.com", emailVerified: false }),
  );
  assert.equal(unverified, null);
  db.close();
});
