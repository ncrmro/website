# Inject Tailscale Resident Overlay for authenticated admins on `/lab/*` and expose `/api/admin/overlay-config`

- Added `renderAdminOverlayScript` and `injectAdminOverlayHtml` in `code/web/src/lib/resident-overlay.ts`.
- Added admin-gated `GET /api/admin/overlay-config` (`code/web/src/pages/api/admin/overlay-config.ts`) returning `204 No Content` for public/non-admin visitors and `{ loaderUrl, apiBase, mode }` (`Cache-Control: private, no-store`, `Vary: Cookie`) exclusively for authenticated site admins so standalone same-origin `/lab/*` Workers (such as `/lab/trip-fotos/`) can load the Resident Overlay without leaking overlay URLs publicly.
- Updated `code/web/src/lib/lab-bundles.ts` and `code/web/src/pages/lab/[slug]/[...path].ts` to inject the Resident Overlay script into proxied HTML responses only for authenticated admins (forcing `Cache-Control: private, no-store` and `Vary: Cookie`).
- Extended `code/web/tests/resident-overlay.test.mjs` covering HTML injection and public vs. admin `/lab/` proxy behavior.
- Observability: N/A
- Product metrics: N/A
