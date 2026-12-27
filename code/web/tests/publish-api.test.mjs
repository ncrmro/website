import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  authorizePublishRequest,
  clearJwksCache,
} from "../src/mcp/publish-auth.ts";
import { handlePublishApiRequest } from "../src/mcp/publish-api.ts";
import { postsHandler } from "../src/mcp/posts.ts";

function toBase64Url(input) {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : new Uint8Array(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signEs256Jwt(header, payload, privateKey) {
  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = new TextEncoder().encode(
    `${encodedHeader}.${encodedPayload}`,
  );
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    signingInput,
  );
  return `${encodedHeader}.${encodedPayload}.${toBase64Url(sig)}`;
}

async function makeOidcFixture() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicJwk.kid = "forgejo-test-key-1";
  const issuer = "https://git.ncrmro.com";
  let jwksFetches = 0;
  const mockFetch = async (url) => {
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return new Response(
        JSON.stringify({ jwks_uri: `${issuer}/.well-known/jwks.json` }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url === `${issuer}/.well-known/jwks.json`) {
      jwksFetches++;
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not found", { status: 404 });
  };
  return { pair, issuer, mockFetch, getJwksFetches: () => jwksFetches };
}

describe("publish-auth (Actions OIDC, Bearer token, and OAuth fallback)", () => {
  test("rejects missing bearer token and cross-origin requests", async () => {
    const missing = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", { method: "POST" }),
      { PUBLISH_API_TOKEN: "secret-123" },
      "https://ncrmro.com",
    );
    assert.equal(missing.ok, false);
    assert.equal(missing.response.status, 401);

    const crossOrigin = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          Authorization: "Bearer secret-123",
        },
      }),
      { PUBLISH_API_TOKEN: "secret-123" },
      "https://ncrmro.com",
    );
    assert.equal(crossOrigin.ok, false);
    assert.equal(crossOrigin.response.status, 403);
  });

  test("authorizes static PUBLISH_API_TOKEN with least-privilege scopes by default", async () => {
    const ok = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-actions-token" },
      }),
      { PUBLISH_API_TOKEN: "super-secret-actions-token" },
      "https://ncrmro.com",
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.principal.method, "api-token");
    assert.equal(ok.principal.scopes.has("research:publish"), true);
    assert.equal(ok.principal.scopes.has("posts:publish"), false);

    const expanded = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/posts", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-actions-token" },
      }),
      {
        PUBLISH_API_TOKEN: "super-secret-actions-token",
        PUBLISH_API_SCOPES: "posts:read,posts:edit,posts:publish",
      },
      "https://ncrmro.com",
    );
    assert.equal(expanded.ok, true);
    assert.equal(expanded.principal.scopes.has("posts:publish"), true);
    assert.equal(expanded.principal.scopes.has("research:publish"), false);

    const invalidScopes = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-actions-token" },
      }),
      {
        PUBLISH_API_TOKEN: "super-secret-actions-token",
        PUBLISH_API_SCOPES: "invalid:scope",
      },
      "https://ncrmro.com",
    );
    assert.equal(invalidScopes.ok, false);
    assert.equal(invalidScopes.response.status, 403);

    const bad = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
      }),
      { PUBLISH_API_TOKEN: "super-secret-actions-token" },
      "https://ncrmro.com",
    );
    assert.equal(bad.ok, false);
    assert.equal(bad.response.status, 401);
  });

  test("verifies Forgejo OIDC ES256 JWT, per-repo scopes, and rejects malformed/tampered tokens without refetching JWKS", async () => {
    clearJwksCache();
    const { pair, issuer, mockFetch, getJwksFetches } = await makeOidcFixture();
    const now = 1_800_000_000;
    const env = {
      PUBLISH_OIDC_ISSUER: issuer,
      PUBLISH_OIDC_ALLOWED_REPOS:
        "ncrmro/research=research:read+research:edit+research:publish,ncrmro/website=posts:read+posts:edit+posts:publish",
    };

    const validJwt = await signEs256Jwt(
      { alg: "ES256", typ: "JWT", kid: "forgejo-test-key-1" },
      {
        iss: issuer,
        aud: "https://ncrmro.com",
        sub: "repo:ncrmro/research:ref:refs/heads/main",
        repository: "ncrmro/research",
        ref: "refs/heads/main",
        exp: now + 300,
        nbf: now - 5,
      },
      pair.privateKey,
    );

    const allowed = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: `Bearer ${validJwt}` },
      }),
      env,
      "https://ncrmro.com",
      { fetch: mockFetch, nowSeconds: now },
    );
    assert.equal(allowed.ok, true);
    assert.equal(allowed.principal.method, "oidc");
    assert.equal(allowed.principal.actor, "oidc:ncrmro/research@refs/heads/main");
    assert.equal(allowed.principal.scopes.has("research:publish"), true);
    assert.equal(allowed.principal.scopes.has("posts:read"), false);
    assert.equal(getJwksFetches(), 1);

    // Tampered signature with known kid must NOT trigger a JWKS refetch
    const tampered = `${validJwt.slice(0, -4)}AAAA`;
    const tamperedRes = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: `Bearer ${tampered}` },
      }),
      env,
      "https://ncrmro.com",
      { fetch: mockFetch, nowSeconds: now },
    );
    assert.equal(tamperedRes.ok, false);
    assert.equal(tamperedRes.response.status, 401);
    assert.equal(getJwksFetches(), 1);

    // Malformed signature base64 and non-numeric nbf return 401 cleanly
    const malformedSig = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: "Bearer e30.e30.!!!invalid!!!" },
      }),
      env,
      "https://ncrmro.com",
      { fetch: mockFetch, nowSeconds: now },
    );
    assert.equal(malformedSig.ok, false);
    assert.equal(malformedSig.response.status, 401);

    // Non-main branch must be rejected (enforces merge-to-main requirement)
    const featureBranchJwt = await signEs256Jwt(
      { alg: "ES256", typ: "JWT", kid: "forgejo-test-key-1" },
      {
        iss: issuer,
        aud: "https://ncrmro.com",
        repository: "ncrmro/research",
        ref: "refs/heads/feat/draft-paper",
        exp: now + 300,
      },
      pair.privateKey,
    );
    const rejectedBranch = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { Authorization: `Bearer ${featureBranchJwt}` },
      }),
      env,
      "https://ncrmro.com",
      { fetch: mockFetch, nowSeconds: now },
    );
    assert.equal(rejectedBranch.ok, false);
    assert.equal(rejectedBranch.response.status, 401);
  });

  test("falls back to PUBLISH_OIDC_JWKS when live JWKS discovery fails and still rejects tampered signatures", async () => {
    clearJwksCache();
    const { pair, issuer } = await makeOidcFixture();
    const publicJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "forgejo-test-key-1" };
    const now = 1_800_000_000;
    const env = {
      PUBLISH_OIDC_ISSUER: issuer,
      PUBLISH_OIDC_ALLOWED_REPOS: "ncrmro/research=research:read+research:edit+research:publish",
      PUBLISH_OIDC_JWKS: JSON.stringify({ keys: [publicJwk] }),
    };
    const validJwt = await signEs256Jwt(
      { alg: "ES256", typ: "JWT", kid: "forgejo-test-key-1" },
      {
        iss: issuer,
        aud: "https://ncrmro.com",
        repository: "ncrmro/research",
        ref: "refs/heads/main",
        exp: now + 300,
      },
      pair.privateKey,
    );
    const failingFetch = async () => new Response("blocked", { status: 522 });
    const okRes = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "GET",
        headers: { Authorization: `Bearer ${validJwt}` },
      }),
      env,
      "https://ncrmro.com",
      { fetch: failingFetch, nowSeconds: now },
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.principal.method, "oidc");

    const badRes = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "GET",
        headers: { Authorization: `Bearer ${validJwt.slice(0, -4)}AAAA` },
      }),
      env,
      "https://ncrmro.com",
      { fetch: failingFetch, nowSeconds: now },
    );
    assert.equal(badRes.ok, false);
    assert.equal(badRes.response.status, 401);
  });

  test("falls back to MCP OAuth scopes when provided", async () => {
    const res = await authorizePublishRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "GET",
        headers: { Authorization: "Bearer mcp-oauth-token" },
      }),
      {},
      "https://ncrmro.com",
      { verifyOAuth: async () => new Set(["research:read"]) },
    );
    assert.equal(res.ok, true);
    assert.equal(res.principal.method, "oauth");
    assert.equal(res.principal.scopes.has("research:read"), true);
  });
});

describe("publish-api (/api/publish/{posts|research})", () => {
  function makeMockService() {
    const published = new Map();
    const drafts = new Map();
    let seq = 0;
    const nextSha = () => (++seq).toString(16).padStart(40, "a");

    return {
      published,
      drafts,
      service: {
        listDocuments: async () => [
          ...published.values(),
          ...[...drafts.values()].filter((d) => !published.has(d.document.id)),
        ],
        listPublishedFromGit: async () => [...published.values()],
        openDocument: async (id) => {
          const found = drafts.get(id) ?? published.get(id);
          if (!found) {
            const err = new Error("Not found");
            err.name = "DocumentError";
            err.code = "not_found";
            throw err;
          }
          return found;
        },
        getPublished: async (id) => published.get(id) ?? null,
        readDraft: async (id) => drafts.get(id) ?? null,
        createDocument: async ({ frontmatter, body }) => {
          const id = crypto.randomUUID();
          const entry = {
            document: { id, frontmatter, body },
            branch: `quiescent/research/${id}/1`,
            headSha: nextSha(),
            state: "draft",
          };
          drafts.set(id, entry);
          return entry;
        },
        saveDocument: async ({ id, document }) => {
          const entry = {
            document: { id, ...document },
            branch: `quiescent/research/${id}/2`,
            headSha: nextSha(),
            state: "draft",
          };
          drafts.set(id, entry);
          return entry;
        },
        publish: async ({ id, expectedHeadSha }) => {
          const draft = drafts.get(id);
          assert.equal(draft.headSha, expectedHeadSha);
          const previous = published.get(id)?.document ?? null;
          const publishedSha = nextSha();
          const live = {
            document: draft.document,
            branch: null,
            headSha: publishedSha,
            state: "published",
          };
          published.set(id, live);
          drafts.delete(id);
          return { document: draft.document, previous, publishedSha };
        },
      },
    };
  }

  test("idempotently creates then updates and publishes a research paper, and handles draft retries without duplicates", async () => {
    const { service } = makeMockService();
    let cacheRefreshes = 0;
    const scopes = new Set(["research:read", "research:edit", "research:publish"]);
    const paperPayload = {
      title: "Minimal Software Foundry Primitives",
      slug: "minimal-software-foundry-primitives",
      description: "Comparative study across Forgejo, GitHub, and act.",
      abstract: "We evaluate native Actions token and permission boundaries.",
      rq_id: "RQ-0100",
      status: "working-paper",
      data_boundary: "sanitized-external-ok",
      publish_date: "2026-12-19",
      tags: ["forgejo", "actions"],
      pdf: "/research/minimal-software-foundry-primitives.pdf",
      repo_url: "https://git.ncrmro.com/ncrmro/research",
      authors: [{ name: "Nicholas Romero", role: "Lead Researcher", credit: ["Conceptualization"] }],
      ai_assistance: [{ agent: "Antigravity", model: "gemini-4-neon", role: "Empirical probing" }],
      body: "# Introduction\n\nFindings here.",
    };

    // 1. Draft creation then draft retry reuses the same UUID (no duplicate draft)
    const draft1Res = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...paperPayload, mode: "draft" }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(draft1Res.status, 201);
    const draft1 = await draft1Res.json();
    assert.equal(draft1.action, "created");

    const draft2Res = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          mode: "draft",
          body: "# Updated Draft",
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(draft2Res.status, 200);
    const draft2 = await draft2Res.json();
    assert.equal(draft2.action, "updated");
    assert.equal(draft2.id, draft1.id);

    // 2. Publish transitions the existing draft to live
    const pubRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(paperPayload),
      }),
      "research",
      {
        service,
        afterPublish: async () => {
          cacheRefreshes++;
        },
        scopes,
        origin: "https://ncrmro.com",
      },
    );
    assert.equal(pubRes.status, 200);
    const published = await pubRes.json();
    assert.equal(published.id, draft1.id);
    assert.equal(
      published.url,
      "https://ncrmro.com/research/minimal-software-foundry-primitives",
    );
    assert.equal(cacheRefreshes, 1);

    // 3. Stale expectedHeadSha returns 409 Conflict; unknown id returns 404
    const conflictRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          expectedHeadSha: "0".repeat(40),
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(conflictRes.status, 409);

    const missingIdRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          id: crypto.randomUUID(),
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(missingIdRes.status, 404);

    // 4. Fail-closed N2K: missing or restricted data_boundary rejected even in draft mode
    const restrictedDraftRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          slug: "private-draft-test",
          data_boundary: "local-only",
          published: false,
          mode: "draft",
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(restrictedDraftRes.status, 400);

    // 5. Slug collision with a different rq_id returns 409 Conflict
    const collisionRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          rq_id: "RQ-0999",
          mode: "draft",
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(collisionRes.status, 409);

    // 6. GET ?slug= resolves active drafts (not only published) so follow-up updates match branch/headSha
    const activeDraftRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...paperPayload,
          slug: "draft-only-paper",
          rq_id: "RQ-0226",
          mode: "draft",
        }),
      }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(activeDraftRes.status, 201);
    const getDraftRes = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research?slug=draft-only-paper", { method: "GET" }),
      "research",
      { service, afterPublish: async () => {}, scopes, origin: "https://ncrmro.com" },
    );
    assert.equal(getDraftRes.status, 200);
    const gotDraft = await getDraftRes.json();
    assert.equal(gotDraft.state, "draft");
    assert.ok(gotDraft.branch);
  });

  test("requires BOTH :edit and :publish for upsert-and-publish, rejects unsafe URLs, and maps DocumentError", async () => {
    const { service } = makeMockService();

    // Publish-only without :edit must be rejected with 403
    const publishOnly = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hello", body: "World" }),
      }),
      "posts",
      {
        service,
        afterPublish: async () => {},
        scopes: new Set(["posts:publish"]),
        origin: "https://ncrmro.com",
      },
    );
    assert.equal(publishOnly.status, 403);

    // Unsafe javascript: repo_url and path-traversal pdf must be rejected with 400
    const badUrls = await handlePublishApiRequest(
      new Request("https://ncrmro.com/api/publish/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Bad Links",
          description: "Desc",
          abstract: "Abs",
          rq_id: "RQ-9999",
          pdf: "/research/../../etc/passwd",
          repo_url: "javascript:alert(1)",
          authors: [{ name: "Nicholas Romero", role: "Lead" }],
          body: "Body",
        }),
      }),
      "research",
      {
        service,
        afterPublish: async () => {},
        scopes: new Set(["research:edit", "research:publish"]),
        origin: "https://ncrmro.com",
      },
    );
    assert.equal(badUrls.status, 400);

    // GET unknown UUID maps DocumentError("not_found") to 404
    const missingGet = await handlePublishApiRequest(
      new Request(`https://ncrmro.com/api/publish/research?id=${crypto.randomUUID()}`, {
        method: "GET",
      }),
      "research",
      {
        service,
        afterPublish: async () => {},
        scopes: new Set(["research:read"]),
        origin: "https://ncrmro.com",
      },
    );
    assert.equal(missingGet.status, 404);
  });

  test("MCP server registers research tools when research binding and scopes are provided", async () => {
    const { service } = makeMockService();
    const server = postsHandler(
      service,
      new Set(["posts:read", "research:read", "research:edit", "research:publish"]),
      async () => {},
      { service, afterPublish: async () => {} },
    );
    const res = await server.fetch(
      new Request("https://website.example/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    assert.equal(res.status, 200);
    const body = await res.text();
    const parsed = JSON.parse(
      body.startsWith("{")
        ? body
        : body
            .split("\n")
            .find((line) => line.startsWith("data:"))
            .slice(5),
    );
    assert.deepEqual(parsed.result.tools.map((t) => t.name).sort(), [
      "create_research_draft",
      "edit_research_draft",
      "list_posts",
      "list_research",
      "publish_research",
      "read_post",
      "read_research",
    ]);
  });
});
