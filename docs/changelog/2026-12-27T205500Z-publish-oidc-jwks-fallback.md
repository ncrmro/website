# 2026-12-27 — Add PUBLISH_OIDC_JWKS fallback for same-zone Cloudflare Workers OIDC verification

- Added optional `PUBLISH_OIDC_JWKS` fallback in `code/web/src/mcp/publish-auth.ts` so `verifyForgejoOidcToken` still tries live JWKS discovery first, and falls back to pinned public RSA/EC verification keys when Cloudflare Workers same-zone `fetch()` cannot reach `git.ncrmro.com`.
- Configured Forgejo's public RS256 verification key (`kid: 0J1w-hi4MEG1Zce2cRVHX6uoGLgH0qcm9Qrobb_lpCE`) in `code/web/wrangler.jsonc` `vars.PUBLISH_OIDC_JWKS`.
- Added unit test coverage in `code/web/tests/publish-api.test.mjs`.
