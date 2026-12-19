# Connect an MCP client to posts

Use the remote Streamable HTTP endpoint `https://ncrmro.com/mcp` in a client
that supports OAuth discovery, dynamic registration and authorization code
with S256 PKCE. For Claude Code:

```sh
claude mcp add --transport http website https://ncrmro.com/mcp
```

Use the same URL in a ChatGPT custom connector or an OAuth-capable Pi MCP
extension. A client that accepts only a bearer token needs an OAuth client or
bridge to obtain and refresh it. Sign in with the website owner's verified
Google account. Check the client name, return destination and permissions on
the consent screen before approving.

| Permission | Tools / Endpoints |
| --- | --- |
| `posts:read` | `list_posts`, `read_post`, `GET /api/publish/posts` (includes private drafts) |
| `posts:edit` | `create_draft`, `edit_draft`, `POST /api/publish/posts` (`mode: "draft"`) |
| `posts:publish` | `publish_post`, `POST /api/publish/posts` (`mode: "publish"`) |
| `research:read` | `list_research`, `read_research`, `GET /api/publish/research` |
| `research:edit` | `create_research_draft`, `edit_research_draft`, `POST /api/publish/research` (`mode: "draft"`) |
| `research:publish` | `publish_research`, `POST /api/publish/research` (`mode: "publish"`) |
| `offline_access` | Allows refresh between sessions |

For an existing post, keep the ID, branch and head SHA from the read response.
Pass that SHA as `expectedHeadSha` when editing. Publish with the branch and
new SHA from the save response. A concurrent edit requires reading the post
again before continuing.

## Operator setup

1. The admin and MCP use the same Better Auth session and the existing Google
   redirect URI `https://ncrmro.com/api/auth/callback/google`. Both use
   the Worker's `AUTH_SECRET`, `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.
2. Give the production deploy token D1 edit permission. On upload, Wrangler
   creates or reuses the named `MCP_AUTH` database declared in `wrangler.jsonc`.
   The deploy applies its migrations before routing traffic to the new version.
   This database holds live grants, sessions and signing keys. Only
   `WRITING_CACHE` is a disposable seed.
3. After deploy, an unauthenticated request to `/mcp` returns a 401 challenge
   pointing to `/.well-known/oauth-protected-resource/mcp`. Follow its
   authorization server to discover registration, authorization and token
   endpoints. Access tokens expire after 15 minutes. Disconnect in the
   client using the advertised OAuth revocation endpoint to revoke refresh.

For local development use a loopback origin, a separate Google callback on that
origin, and `wrangler d1 migrations apply MCP_AUTH --local`. The editor's
automatic local login does not authorize MCP. Local seed mode hides mutation
tools even when the token includes write scopes. Hosted version previews do
not serve the connector.

## Actions HTTP Publish API (`/api/publish/{posts|research}`)

Forgejo Actions workflows (such as `ncrmro/research` on merge to `main`) and
local scripts can publish or update `posts` and `research` non-interactively
over the shared HTTP publishing API:

- `GET /api/publish/research` (or `?slug=<slug>` / `?id=<uuid>`) — list or read documents
- `POST /api/publish/research` — idempotently create or update and publish a paper (`mode: "publish"` default, or `mode: "draft"`)
- `GET` / `POST /api/publish/posts` — same contract for blog posts

Both `/api/publish/*` and `/mcp` share the same underlying publishing core
(`code/web/src/mcp/publish-core.ts`), `quiescent` git storage, `expectedHeadSha`
conflict checks, and Cloudflare cache invalidation.

### Machine / Actions authentication

Configure one or both of the following Worker secrets/variables on `ncrmro-website`:

1. **Forgejo Actions OIDC (recommended):**
   - `PUBLISH_OIDC_ISSUER` — HTTPS issuer URL, e.g. `https://git.ncrmro.com` (JWKS discovery is pinned to HTTPS on the same origin)
   - `PUBLISH_OIDC_ALLOWED_REPOS` — comma-separated allowlist with optional per-repo scopes, e.g. `ncrmro/research=research:read+research:edit+research:publish,ncrmro/website=posts:read+posts:edit+posts:publish+research:read+research:edit+research:publish` (bare repo entries default to least-privilege `research:read,research:edit,research:publish` or `PUBLISH_OIDC_DEFAULT_SCOPES`)
   - `PUBLISH_OIDC_ALLOWED_REFS` — optional, defaults to `refs/heads/main` (enforces merge-to-`main` publishing)
   - `PUBLISH_OIDC_AUDIENCE` — optional, defaults to `https://ncrmro.com`
2. **Scoped Bearer token (fallback / local scripts):**
   - `PUBLISH_API_TOKEN` — high-entropy secret checked in constant time.
   - `PUBLISH_API_SCOPES` — optional comma/space-separated scope list (defaults to `research:read,research:edit,research:publish`).
3. **MCP OAuth Bearer token:** Any active owner-granted MCP access token is accepted; `POST` with `mode: "publish"` requires both `<collection>:edit` and `<collection>:publish`.

### Research PDF & asset URLs

- `pdf` accepts either an `https://` URL (e.g. a Forgejo release/raw asset or R2 public URL) or a safe same-origin root-relative path (e.g. `/research/<slug>.pdf` committed under `code/web/public/research/`).
- `repo_url` requires an `https://` URL. Binary PDF upload over `/api/publish/research` is not included in this endpoint; host generated PDFs via `public/research/` or an HTTPS artifact URL and pass the URL in `pdf`.

### Example Forgejo Actions step (`on: push: branches: [main]`)

```yaml
- name: Publish research paper to ncrmro.com
  run: |
    OIDC_TOKEN=$(curl -fsSL \
      -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
      "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=https://ncrmro.com" | jq -r .value)
    curl -fsS -X POST https://ncrmro.com/api/publish/research \
      -H "Authorization: Bearer ${OIDC_TOKEN}" \
      -H "Content-Type: application/json" \
      -d @paper-payload.json
```
