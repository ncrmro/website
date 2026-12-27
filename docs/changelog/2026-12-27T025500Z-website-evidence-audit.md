# 2026-12-27T02:55:00Z — Single-Source Discovery Artifacts & Foundry USC-0028 Website Audit

## Context

`ncrmro.com` previously served `/sitemap-0.xml` without `<lastmod>` dates, lacked `/sitemap.xml`, `/llms.txt`, `/index.json`, `/version.json`, and JSON-LD, had inconsistent `noindex`/`X-Robots-Tag` headers on `/admin/*` and `/lab/*`, and did not run `pnpm test`, `pnpm check`, or a standardized discovery audit in Forgejo validation.

## Decision

- Added a single-source discovery registry (`code/web/src/lib/discovery.ts`, `code/web/src/writing/discovery.ts`) driving `/sitemap.xml`, `/sitemap-0.xml`, `/sitemap-index.xml` (100% ISO-8601 `<lastmod>`), `/rss.xml`, `/llms.txt`, and `/index.json` alongside `/onto.json` and `/version.json`.
- Updated `BaseHead.astro`, `AdminLayout.astro`, `lab/index.astro`, `public/robots.txt`, and `middleware.ts` for valid JSON-LD, canonical `og:url`, `name="twitter:*"`, and `noindex`/`X-Robots-Tag` across admin/connect/lab/drafts/API/preview hosts.
- Wired `pnpm test`, `pnpm cf-typegen`, `pnpm check`, `pnpm run build`, and SHA-pinned `ncrmro/foundry/actions/website-audit@86b60fa` into `.forgejo/workflows/validate.yaml`.

## Trade-offs

- Pinning `website-audit` to a 40-char commit SHA guarantees deterministic CI validation without silent drift as Foundry evolves.
