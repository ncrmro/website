# 2026-12-27 — Enable Forgejo Actions OIDC vars for research publishing

- Configured declarative non-secret Worker vars in `code/web/wrangler.jsonc`:
  - `PUBLISH_OIDC_ISSUER: "https://git.ncrmro.com/api/actions"` (matches Forgejo Actions OIDC discovery at `https://git.ncrmro.com/api/actions/.well-known/openid-configuration` and JWKS at `/.well-known/keys`).
  - `PUBLISH_OIDC_ALLOWED_REPOS: "ncrmro/research=research:read+research:edit+research:publish"` (least-privilege research-only scopes; `refs/heads/main` default).
