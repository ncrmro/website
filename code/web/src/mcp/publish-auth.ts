import { ALL_SCOPES } from "../lib/auth.ts";

export interface PublishAuthEnv {
  PUBLISH_API_TOKEN?: string;
  PUBLISH_API_SCOPES?: string;
  PUBLISH_OIDC_ISSUER?: string;
  PUBLISH_OIDC_AUDIENCE?: string;
  PUBLISH_OIDC_ALLOWED_REPOS?: string;
  PUBLISH_OIDC_ALLOWED_REFS?: string;
  PUBLISH_OIDC_DEFAULT_SCOPES?: string;
  PUBLISH_OIDC_JWKS?: string;
  LOCAL_SEED_MODE?: string;
}

export interface PublishPrincipal {
  actor: string;
  method: "api-token" | "oidc" | "oauth";
  scopes: Set<string>;
}

export type PublishAuthResult =
  | { ok: true; principal: PublishPrincipal }
  | { ok: false; response: Response };

export interface AuthorizePublishOptions {
  fetch?: typeof fetch;
  nowSeconds?: number;
  verifyOAuth?: (request: Request) => Promise<Set<string> | null>;
}

const VALID_SCOPES = new Set<string>(ALL_SCOPES);
const RESEARCH_SCOPES = ["research:read", "research:edit", "research:publish"] as const;
const JWKS_TTL_MS = 5 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 60 * 1000;

interface JwksCacheEntry {
  jwksUri: string;
  keys: JsonWebKey[];
  expiresAt: number;
  lastRefreshAt: number;
}

const jwksCache = new Map<string, JwksCacheEntry>();
const jwksInFlight = new Map<string, Promise<JsonWebKey[]>>();

function decodeBase64Url(segment: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error("Invalid base64url segment");
  }
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJwtObject(segment: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(segment)));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JWT segment must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

function parseCsv(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseScopeList(raw: string | undefined, fallback: readonly string[]): Set<string> {
  if (raw === undefined) {
    return new Set(fallback);
  }
  const tokens = raw
    .split(/[\s,+]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  // Fail closed when an explicit scope configuration is blank or contains unknown scopes.
  if (tokens.length === 0 || tokens.some((item) => !VALID_SCOPES.has(item))) {
    return new Set();
  }
  return new Set(tokens);
}

/**
 * Parse PUBLISH_OIDC_ALLOWED_REPOS entries.
 * Supports either `owner/repo` (uses least-privilege default scopes) or
 * explicit per-repo scopes: `ncrmro/research=research:read+research:edit+research:publish`.
 */
function parseAllowedRepos(
  raw: string | undefined,
  defaultScopesRaw: string | undefined,
): Map<string, Set<string>> {
  const defaultScopes = parseScopeList(defaultScopesRaw, RESEARCH_SCOPES);
  const allowed = new Map<string, Set<string>>();
  for (const entry of parseCsv(raw)) {
    const eqIndex = entry.indexOf("=");
    if (eqIndex > 0) {
      const repo = entry.slice(0, eqIndex).trim().toLowerCase();
      const repoScopes = parseScopeList(entry.slice(eqIndex + 1), []);
      if (repo && repoScopes.size > 0) {
        allowed.set(repo, repoScopes);
      }
    } else {
      const repo = entry.toLowerCase();
      if (repo && defaultScopes.size > 0) {
        allowed.set(repo, new Set(defaultScopes));
      }
    }
  }
  return allowed;
}

function normalizeHttpsIssuer(issuer: string): URL | null {
  try {
    const url = new URL(issuer.trim());
    if (url.protocol !== "https:") return null;
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

async function fetchJwks(
  issuerUrl: URL,
  fetchFn: typeof fetch,
  nowMs: number,
  forceRefresh = false,
): Promise<JsonWebKey[]> {
  const cacheKey = issuerUrl.toString().replace(/\/+$/, "");
  const cached = jwksCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > nowMs) {
    return cached.keys;
  }
  if (forceRefresh && cached && nowMs - cached.lastRefreshAt < JWKS_REFRESH_COOLDOWN_MS) {
    return cached.keys;
  }

  const pending = jwksInFlight.get(cacheKey);
  if (pending) return pending;

  const requestPromise = (async () => {
    const discoveryRes = await fetchFn(`${cacheKey}/.well-known/openid-configuration`, {
      redirect: "error",
    });
    if (!discoveryRes.ok) {
      throw new Error(`OIDC discovery failed (${discoveryRes.status})`);
    }
    const discovery = (await discoveryRes.json()) as { jwks_uri?: unknown };
    if (typeof discovery.jwks_uri !== "string") {
      throw new Error("OIDC discovery missing jwks_uri");
    }
    let jwksUrl: URL;
    try {
      jwksUrl = new URL(discovery.jwks_uri);
    } catch {
      throw new Error("OIDC discovery returned invalid jwks_uri");
    }
    // Enforce HTTPS and same-origin trust policy to prevent SSRF / untrusted key redirects.
    if (jwksUrl.protocol !== "https:" || jwksUrl.origin !== issuerUrl.origin) {
      throw new Error("OIDC jwks_uri must use HTTPS on the issuer origin");
    }
    const jwksRes = await fetchFn(jwksUrl.toString(), { redirect: "error" });
    if (!jwksRes.ok) {
      throw new Error(`OIDC JWKS fetch failed (${jwksRes.status})`);
    }
    const jwks = (await jwksRes.json()) as { keys?: unknown };
    const keys = Array.isArray(jwks.keys) ? (jwks.keys as JsonWebKey[]) : [];
    jwksCache.set(cacheKey, {
      jwksUri: jwksUrl.toString(),
      keys,
      expiresAt: nowMs + JWKS_TTL_MS,
      lastRefreshAt: nowMs,
    });
    return keys;
  })();

  jwksInFlight.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    jwksInFlight.delete(cacheKey);
  }
}

function jwtImportAlgorithm(
  alg: string,
  jwk: JsonWebKey,
): RsaHashedImportParams | EcKeyImportParams | null {
  if (alg === "RS256" && jwk.kty === "RSA") {
    return { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  }
  if (alg === "ES256" && jwk.kty === "EC") {
    return { name: "ECDSA", namedCurve: "P-256" };
  }
  return null;
}

function jwtVerifyAlgorithm(alg: string): AlgorithmIdentifier | EcdsaParams {
  if (alg === "ES256") {
    return { name: "ECDSA", hash: "SHA-256" };
  }
  return "RSASSA-PKCS1-v1_5";
}

function parseStaticJwks(raw: string | undefined): JsonWebKey[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as { keys?: unknown };
    return Array.isArray(parsed?.keys) ? (parsed.keys as JsonWebKey[]) : [];
  } catch {
    return [];
  }
}

export async function verifyForgejoOidcToken(
  token: string,
  env: PublishAuthEnv,
  origin: string,
  options: { fetch?: typeof fetch; nowSeconds?: number } = {},
): Promise<PublishPrincipal | null> {
  const configuredIssuer = env.PUBLISH_OIDC_ISSUER?.trim();
  if (!configuredIssuer) return null;

  const issuerUrl = normalizeHttpsIssuer(configuredIssuer);
  if (!issuerUrl) return null;

  const allowedRepos = parseAllowedRepos(
    env.PUBLISH_OIDC_ALLOWED_REPOS,
    env.PUBLISH_OIDC_DEFAULT_SCOPES,
  );
  if (allowedRepos.size === 0) return null;

  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;

  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  let signature: Uint8Array;
  try {
    header = decodeJwtObject(parts[0]);
    claims = decodeJwtObject(parts[1]);
    signature = decodeBase64Url(parts[2]);
  } catch {
    return null;
  }

  const alg = header.alg;
  if (alg !== "RS256" && alg !== "ES256") return null;
  const kid = typeof header.kid === "string" && header.kid.length > 0 ? header.kid : undefined;

  if (typeof claims.iss !== "string") return null;
  const claimIssuer = normalizeHttpsIssuer(claims.iss);
  if (!claimIssuer || claimIssuer.toString() !== issuerUrl.toString()) return null;

  const expectedAud = env.PUBLISH_OIDC_AUDIENCE?.trim() || origin;
  const audList = Array.isArray(claims.aud)
    ? claims.aud.filter((a): a is string => typeof a === "string")
    : typeof claims.aud === "string"
      ? [claims.aud]
      : [];
  if (!audList.includes(expectedAud)) return null;

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || now >= claims.exp) {
    return null;
  }
  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf) || now < claims.nbf - 30) {
      return null;
    }
  }

  if (typeof claims.repository !== "string") return null;
  const repoKey = claims.repository.toLowerCase();
  const repoScopes = allowedRepos.get(repoKey);
  if (!repoScopes || repoScopes.size === 0) return null;

  const allowedRefs = parseCsv(env.PUBLISH_OIDC_ALLOWED_REFS);
  const refs = allowedRefs.length > 0 ? allowedRefs : ["refs/heads/main"];
  if (typeof claims.ref !== "string" || !refs.includes(claims.ref)) return null;

  const fetchFn = options.fetch ?? fetch;
  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);

  const selectCandidates = (keys: JsonWebKey[]) =>
    kid ? keys.filter((k) => (k as { kid?: unknown }).kid === kid) : keys;

  const tryVerify = async (candidates: JsonWebKey[]): Promise<boolean> => {
    for (const jwk of candidates) {
      const importAlg = jwtImportAlgorithm(alg, jwk);
      if (!importAlg) continue;
      try {
        const key = await crypto.subtle.importKey("jwk", jwk, importAlg, false, ["verify"]);
        const valid = await crypto.subtle.verify(
          jwtVerifyAlgorithm(alg),
          key,
          signature as BufferSource,
          signingInput,
        );
        if (valid) return true;
      } catch {
        continue;
      }
    }
    return false;
  };

  const staticKeys = parseStaticJwks(env.PUBLISH_OIDC_JWKS);
  let keys: JsonWebKey[] = [];
  let fetchedLive = false;
  try {
    keys = await fetchJwks(issuerUrl, fetchFn, now * 1000);
    fetchedLive = true;
  } catch (err) {
    if (staticKeys.length > 0) {
      console.warn(
        `[publish-auth] Live JWKS fetch failed (${err instanceof Error ? err.message : "unknown"}); falling back to PUBLISH_OIDC_JWKS`,
      );
      keys = staticKeys;
    } else {
      console.warn(
        `[publish-auth] Live JWKS fetch failed (${err instanceof Error ? err.message : "unknown"}) and no PUBLISH_OIDC_JWKS configured`,
      );
      return null;
    }
  }

  let candidates = selectCandidates(keys);
  // Only refresh JWKS on an unknown `kid` (with cooldown), never on invalid signature for a known key.
  if (fetchedLive && kid && candidates.length === 0) {
    try {
      keys = await fetchJwks(issuerUrl, fetchFn, now * 1000, true);
      candidates = selectCandidates(keys);
    } catch {
      if (staticKeys.length > 0) {
        candidates = selectCandidates(staticKeys);
      } else {
        return null;
      }
    }
  }
  if (candidates.length === 0 && staticKeys.length > 0) {
    candidates = selectCandidates(staticKeys);
  }

  if (candidates.length === 0 || !(await tryVerify(candidates))) {
    console.warn(`[publish-auth] OIDC signature verification failed (kid=${kid ?? "none"}, candidates=${candidates.length})`);
    return null;
  }

  return {
    actor: `oidc:${claims.repository}@${claims.ref}`,
    method: "oidc",
    scopes: new Set(repoScopes),
  };
}

export function clearJwksCache(): void {
  jwksCache.clear();
  jwksInFlight.clear();
}

export async function authorizePublishRequest(
  request: Request,
  env: PublishAuthEnv,
  origin: string,
  options: AuthorizePublishOptions = {},
): Promise<PublishAuthResult> {
  const callerOrigin = request.headers.get("origin");
  if (callerOrigin && callerOrigin !== origin) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Invalid Origin" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Missing Bearer token" }), {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": 'Bearer realm="ncrmro-publish"',
        },
      }),
    };
  }

  const token = match[1]!.trim();
  if (!token) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Empty Bearer token" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  // 1. Static Actions / CI bearer token (constant-time SHA-256 comparison, least-privilege scopes)
  if (env.PUBLISH_API_TOKEN && (await constantTimeEqual(token, env.PUBLISH_API_TOKEN))) {
    const tokenScopes = parseScopeList(env.PUBLISH_API_SCOPES, RESEARCH_SCOPES);
    if (tokenScopes.size === 0) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ error: "Invalid PUBLISH_API_SCOPES configuration" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      };
    }
    return {
      ok: true,
      principal: {
        actor: "api-token",
        method: "api-token",
        scopes: tokenScopes,
      },
    };
  }

  // 2. Forgejo Actions OIDC ID token (verified against JWKS + allowed repo & main ref)
  if (token.split(".").length === 3 && env.PUBLISH_OIDC_ISSUER) {
    const oidcPrincipal = await verifyForgejoOidcToken(token, env, origin, options);
    if (oidcPrincipal) {
      return { ok: true, principal: oidcPrincipal };
    }
  }

  // 3. Existing MCP OAuth access token fallback (reuses Better Auth / MCP owner grants)
  if (options.verifyOAuth) {
    const oauthScopes = await options.verifyOAuth(request);
    if (oauthScopes && oauthScopes.size > 0) {
      return {
        ok: true,
        principal: {
          actor: "mcp-oauth",
          method: "oauth",
          scopes: oauthScopes,
        },
      };
    }
  }

  return {
    ok: false,
    response: new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="ncrmro-publish", error="invalid_token"',
      },
    }),
  };
}
