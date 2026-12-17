# Add Forgejo OIDC Cloudflare deploy workflow via Ocean Envoy proxy

- **Date:** 2026-12-17T15:05:00Z
- **Scope:** `.forgejo/workflows/deploy.yml`
- **Infrastructure prerequisite:** `ncrmro/ks-config#478` (`cloudflare-api-proxy.kube-system.svc.cluster.local:8080`)

## Summary

- Added `.forgejo/workflows/deploy.yml` to deploy `main` to Cloudflare from Forgejo Actions using a short-lived Forgejo OIDC JWT (`audience: cloudflare-api-proxy`) routed through Ocean's internal Envoy proxy (`CLOUDFLARE_API_BASE_URL=http://cloudflare-api-proxy.kube-system.svc.cluster.local:8080/client/v4`).
- Guarded `bun run db:migrate` with `if: ${{ secrets.TURSO_DATABASE_URL != '' }}` and removed `continue-on-error: true` so production migration failures block deployment instead of failing silently.
- Eliminates storing any long-lived `CLOUDFLARE_API_TOKEN` in Forgejo Actions or GitHub Actions.
