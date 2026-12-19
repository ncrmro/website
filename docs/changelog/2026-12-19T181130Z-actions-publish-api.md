# Actions HTTP publishing API and shared research/posts MCP core

- Added `/api/publish/{posts|research}` (`code/web/src/pages/api/publish/[collection].ts`, `code/web/src/mcp/publish-api.ts`) so Forgejo Actions workflows (such as `ncrmro/research` on merge to `main`) and local scripts can idempotently publish or draft content non-interactively.
- Added machine/CI auth (`code/web/src/mcp/publish-auth.ts`) supporting Forgejo Actions OIDC JWT verification (RS256/ES256 via JWKS with repository and `refs/heads/main` allowlists), constant-time `PUBLISH_API_TOKEN` bearer auth, and MCP OAuth fallback.
- Extracted the shared publishing core (`code/web/src/mcp/publish-core.ts`) reused by both `/api/publish/*` and `/mcp`, added `research` collection to `quiescent.config.json` and `research:{read,edit,publish}` scopes/tools, and overlaid published `quiescent` research papers onto `/research`, `/research/[slug]`, and `/sitemap-0.xml`.
- Added unit tests (`code/web/tests/publish-api.test.mjs`) and updated `docs/posts-mcp.md`.
- Fixes #15.
