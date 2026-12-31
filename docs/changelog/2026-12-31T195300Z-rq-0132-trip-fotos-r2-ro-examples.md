# Publish R2-backed `trip-fotos-semantic-index` RO-Crate examples for RQ-0132

- Added static R2-backed Research Object bundle `code/web/research-release-inputs/trip-fotos-semantic-index/` (`ro-crate-metadata.json`, `bundle-manifest.json`, `SHA256SUMS`, `data/tier_benchmark.{json,parquet}`, `data/trip_examples.json`, `charts/tier-benchmark.vl.json`, `index.html`, `viewer.js`, and four synthetic `sanitized-external-ok` travel JPEGs with embedded EXIF GPS + `DateTimeOriginal` headers).
- Pinned `trip-fotos-semantic-index` in `code/web/research-release-pins.json` so the `Release` workflow stages the bundle to R2 (`ncrmro-website-quiescent-media`) and verifies every member live under `/research/bundles/trip-fotos-semantic-index/`.
- Wired `ro_bundle: "trip-fotos-semantic-index"` and embedded the R2-backed example trip photos in `code/web/src/content/research/offline-semantic-photo-indexes.md`.
- Linked `/lab` `trip-fotos` card directly to `/research/bundles/trip-fotos-semantic-index/` and `/research/offline-semantic-photo-indexes/`, with regression assertions in `code/web/tests/lab-photo-trips.test.mjs`.
- Observability: Verified via `scripts/verify-research-releases.mjs` post-deploy audit on `ncrmro.com/research/bundles/trip-fotos-semantic-index/`.
- Product metrics: N/A
