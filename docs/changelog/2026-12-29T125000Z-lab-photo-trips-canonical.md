# Point Trip Explorer links to `/lab/photo-trips/` and remove stale v86 demo

- Updated Trip Explorer links in `code/web/src/pages/lab/index.astro`, `code/web/src/pages/projects/chronograph.astro`, `code/web/src/data/projects.ts`, and `code/web/src/content/research/offline-semantic-photo-indexes.md` to point to `/lab/photo-trips/` (served by the standalone `photo-trips-lab` Worker).
- Removed the stale vendored v86 static copy under `code/web/public/projects/chronograph/demo/` so `ncrmro/website` cannot drift behind the standalone deployment.
- Added a redirect from `/projects/chronograph/demo/` to `/lab/photo-trips/` in `code/web/astro.config.mjs`.
- Added regression test `code/web/tests/lab-photo-trips.test.mjs` verifying no vendored demo directory exists and all Trip Explorer links target `/lab/photo-trips/`.
- Observability: N/A
- Product metrics: N/A
