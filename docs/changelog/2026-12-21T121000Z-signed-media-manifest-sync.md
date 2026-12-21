# Signed media-manifest.json emission in trip sync tooling

- **Date:** 2026-12-21T12:10:00Z
- **Scope:** `scripts/sync_trip_posts.py`, `scripts/verify_media_manifest.py`, `scripts/tests/test_sync_trip_posts.py`, `scripts/sync/`
- **Issue:** ncrmro/website#22 (parent ncrmro/website#18)

## Summary

- Added `scripts/sync_trip_posts.py`: emits a committed, signed `media-manifest.json` (plus `media-manifest.public.json`) mapping `opaque_id -> { immich_asset_id, visibility, scrub_level, sha256, presets, origin }`. Replaces the planned `R2_PUBLIC_HOST`/R2 photo-sync path with the media proxy origin.
- Raw Immich UUIDs never reach Git: asset ids are sealed with a stdlib-only HMAC-SHA256-CTR authenticated scheme keyed by `MEDIA_MANIFEST_SECRET`; opaque IDs are keyed HMACs truncated to 32 hex chars.
- L0 (raw) assets and non-metadata-scrubbed derivatives are rejected at the sync boundary; only L1+ scrubbed derivatives (0 EXIF/GPS/XMP/IPTC) are referenced. Original filenames are never recorded.
- Visibility follows Quiescent draft branches: `draft` assets appear only in the full manifest (draft branch); the public manifest projection contains `published` assets only.
- Added `scripts/verify_media_manifest.py` (signature + privacy audit) and 16 unit tests covering opaque-ID mapping, seal tamper rejection, signature verification, L0 exclusion, and draft/public partitioning (`python3 -m unittest discover -s scripts/tests` — all pass).
- Committed a signed test-trip fixture manifest under `scripts/sync/fixtures/test-trip/` (synthetic secret and derivative checksums; no real Immich data) and documented the verification step in `scripts/sync/README.md`.
- No changes to `code/web` content, document identities, slugs, dates, or Git LFS media.
