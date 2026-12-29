# 2026-12-29T19:41:55Z — Decoupled `/lab/<slug>/*` S3/R2 Static Bundle Proxy & Dynamic `sitemap.xml`

## Context

Interactive `/lab/<slug>/` prototypes (`photo-trips`, `workshop-studio`, etc.) previously required per-app Cloudflare Workers, coupling deployment to Workers routing and leaving `/lab/<slug>/` apps outside the dynamic `sitemap.xml` discovery pipeline. Additionally, `robots.txt` listed two `Sitemap:` entries (`sitemap.xml` and `sitemap-index.xml`), causing strict USC-0028 website audits (`ncrmro/foundry#45`) to flag `sitemapTruncated`.

## Decision

- **Decoupled `/lab/<slug>/*` S3/R2 proxy** (`code/web/src/lib/lab-bundles.ts`, `code/web/src/pages/lab/[slug]/[...path].ts`):
  - Proxies static bundles from either a Cloudflare R2 binding (`LAB_BUNDLES`) or any S3-compatible bucket such as RustFS/MinIO/R2 S3 API (`LAB_BUNDLES_S3_ENDPOINT`, `LAB_BUNDLES_S3_BUCKET`, optional AWS SigV4 credentials). Local development remains decoupled and does not require storage configuration.
  - Handles directory index resolution (`/lab/<slug>` → `301 /lab/<slug>/` preserving query string; `/lab/<slug>/` → `index.html`; extensionless routes → `<path>/index.html` or `<path>.html`), explicit MIME types (`.mjs`, `.wasm`, `.json`, `.webmanifest`, `sw.js`, `.stl`, `.glb`), conditional `If-None-Match` (`304`), `HEAD` support, and cache headers (`sw.js` + `Service-Worker-Allowed` and `index.html` `public, max-age=0, must-revalidate`; `_astro/*` `public, max-age=31536000, immutable`).
  - Scopes `middleware.ts` and `discovery.ts` `private, no-store` / `noindex` rules to `/lab`, `/lab/`, `/lab/aiaa/*`, `/lab/preview/*`, and `/lab/movement/*` so public `/lab/<slug>/*` bundles preserve their cache headers and indexability on `ncrmro.com`.
- **Dynamic on-the-fly `sitemap.xml`** (`code/web/src/lib/discovery.ts`, `code/web/src/writing/discovery.ts`, `code/web/src/pages/sitemap*.ts`, `code/web/public/robots.txt`):
  - Dynamically discovers active public `/lab/<slug>/` bundles from `LAB_BUNDLES` / `LAB_BUNDLES_S3_*` (via `manifest.json` + prefix listing) and optional `LAB_PUBLIC_SLUGS`, merging them with live posts, research papers, projects, and trips into `sitemap.xml`, `sitemap-0.xml`, `sitemap-index.xml`, `llms.txt`, and `index.json`.
  - Enforces strict XML 1.0 character stripping/entity escaping (no bare `&`), same-origin `<loc>` filtering, valid ISO-8601 `<lastmod>` dates, and explicit dynamic `Cache-Control` (`public, max-age=60, s-maxage=300, stale-while-revalidate=60`, or `no-store` when incomplete).
  - Simplifies `public/robots.txt` to declare a single canonical `Sitemap: https://ncrmro.com/sitemap.xml` while retaining `/sitemap-index.xml` and `/sitemap-0.xml` for compatibility with Maia/local blackbox probes.

## Observability

- Verified by the dual-vantage Maia + local Alloy blackbox exporter (`ncrmro-sitemap` target using `http_xml_sitemap`, [`k8s-monitoring.yaml`](https://git.ncrmro.com/ncrmro/ks-config/src/branch/main/k8s-cluster/charts/k8s-monitoring.yaml) via `ncrmro/ks-config#976`) and the Foundry USC-0028 website audit (`web_surface_audit_check_status{check="sitemap_xml"}` and `web_surface_audit_check_status{check="sitemap_lastmod"}` via `ncrmro/foundry#45`), surfaced in [`workerd-web-releases-dashboard.yaml`](https://git.ncrmro.com/ncrmro/ks-config/src/branch/main/k8s-cluster/platform/flux/apps/grafana-dashboards/workerd-web-releases-dashboard.yaml).
- Product metrics: N/A
