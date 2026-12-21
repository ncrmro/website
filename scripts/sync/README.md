# Trip media sync (issue #22)

`scripts/sync_trip_posts.py` emits the committed, signed media manifest consumed by
the `/media/[slug]/[opaqueId]/[preset].webp` Worker route (issue #21). It replaces the
planned `R2_PUBLIC_HOST`/R2 photo-sync path: media is served through the media proxy
origin, not R2.

## Privacy invariants (enforced, tested in `scripts/tests/`)

- No raw Immich UUIDs in any committed manifest: asset ids are sealed with a
  stdlib-only HMAC-SHA256-CTR scheme keyed by `MEDIA_MANIFEST_SECRET`.
- Opaque IDs: `HMAC(secret, "opaque:" + slug + ":" + asset_id)` truncated to 32 hex
  chars; unguessable and unlinkable without the secret.
- L0 (raw) assets are rejected; only L1+ re-encoded derivatives with
  `metadata_scrubbed: true` (0 EXIF/GPS/XMP/IPTC) are eligible.
- Original camera filenames are never recorded.
- Visibility follows Quiescent draft branches: `draft` assets exist only in the full
  `media-manifest.json` (draft branch); `media-manifest.public.json` contains
  `published` assets only and is what the Worker consumes.

## Verification step

```sh
MEDIA_MANIFEST_SECRET=... python3 scripts/verify_media_manifest.py \
  scripts/sync/fixtures/test-trip/media-manifest.json \
  scripts/sync/fixtures/test-trip/media-manifest.public.json
```

The committed fixture manifests are generated from `fixtures/test-trip/curated.json`
with `MEDIA_MANIFEST_SECRET=test-trip-fixture-secret` (synthetic, non-production
secret and derivative checksums — no real Immich data is committed). Production
emission runs with `--immich-url` + `IMMICH_API_KEY` against real curated trips.

## Tests

```sh
python3 -m unittest discover -s scripts/tests
```
