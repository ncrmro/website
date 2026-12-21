#!/usr/bin/env python3
"""Trip-post media sync: emit a signed, committed media-manifest.json.

Replaces the planned ``R2_PUBLIC_HOST``/R2 photo-sync path: instead of pushing
originals to R2, curated Immich media is referenced through the media proxy
origin and resolved by opaque IDs.

Manifest (the single trusted source consumed by the Worker route
``/media/[slug]/[opaqueId]/[preset].webp``):

    {
      "version": 1,
      "algorithm": {...},
      "trips": {
        "<slug>": {
          "assets": {
            "<opaque_id>": {
              "immich_asset_id": "v1:<b64 nonce>.<b64 ciphertext>.<b64 tag>",
              "visibility": "published" | "draft",
              "scrub_level": 1..4,
              "sha256": "<hex of the scrubbed derivative bytes>",
              "presets": ["thumb", "card", "hero"],
              "origin": "<media proxy origin path template>"
            }
          }
        }
      },
      "signature": {"keyId": "...", "value": "<hex hmac-sha256>"}
    }

Privacy invariants enforced here (parent issue #18 / #22):
- Raw Immich UUIDs never appear in the committed manifest: each asset id is
  sealed with a stdlib-only HMAC-SHA256-CTR authenticated scheme keyed by
  ``MEDIA_MANIFEST_SECRET``; only the Worker (and this tool) can unseal.
- Opaque IDs are ``HMAC(secret, "opaque:" + slug + ":" + asset_id)`` truncated
  to 32 hex chars: unguessable, unlinkable to the raw UUID without the secret.
- L0 (raw) assets are rejected outright; only L1+ re-encoded, fully
  metadata-scrubbed derivatives (0 EXIF/GPS/XMP/IPTC) may be referenced.
- Original camera filenames are never recorded.

Visibility follows Quiescent draft branches: ``draft`` assets belong to a
trip's draft branch manifest and are excluded from the public manifest the
Worker serves from.

Usage:
    MEDIA_MANIFEST_SECRET=... python3 scripts/sync_trip_posts.py \
        --input scripts/sync/fixtures/test-trip/curated.json \
        --output-dir scripts/sync/fixtures/test-trip

Offline/CI mode uses ``--input curated.json`` describing curated assets (as
produced by the Immich curation step). With ``--immich-url`` and
``IMMICH_API_KEY`` the tool fetches the curated assets from Immich directly
(re-encoded, metadata-scrubbed derivatives only).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import sys
import urllib.request
from pathlib import Path

ALGORITHM = {
    "opaque_id": "hmac-sha256(secret, 'opaque:' + slug + ':' + immich_asset_id)[:32]",
    "asset_id_seal": "hmac-sha256-ctr-keystream + hmac-sha256 tag (v1)",
    "manifest_signature": "hmac-sha256 over canonical JSON (sort_keys, compact)",
}
PUBLIC_MANIFEST_NAME = "media-manifest.public.json"
FULL_MANIFEST_NAME = "media-manifest.json"
MIN_SCRUB_LEVEL = 1  # L0 (raw) assets are never eligible for any manifest entry
ALLOWED_PRESETS = ["thumb", "card", "hero"]
ALLOWED_VISIBILITY = ["published", "draft"]


class SyncError(Exception):
    """Refuse to emit a manifest rather than weaken a privacy invariant."""


def canonical_bytes(payload: dict) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def subkey(secret: bytes, label: str) -> bytes:
    return hmac.new(secret, label.encode(), hashlib.sha256).digest()


def opaque_id(secret: bytes, slug: str, immich_asset_id: str) -> str:
    """Deterministic, unguessable public identifier for an asset."""
    digest = hmac.new(secret, f"opaque:{slug}:{immich_asset_id}".encode(), hashlib.sha256).hexdigest()
    return digest[:32]


def seal_asset_id(secret: bytes, immich_asset_id: str) -> str:
    """Authenticated symmetric seal so raw Immich UUIDs never hit Git."""
    enc_key = subkey(secret, "seal-enc")
    mac_key = subkey(secret, "seal-mac")
    nonce = os.urandom(16)
    plaintext = immich_asset_id.encode()
    keystream = b""
    counter = 0
    while len(keystream) < len(plaintext):
        keystream += hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        counter += 1
    ciphertext = bytes(a ^ b for a, b in zip(plaintext, keystream))
    tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()[:32]
    b64 = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip("=")
    return f"v1:{b64(nonce)}.{b64(ciphertext)}.{b64(tag)}"


def unseal_asset_id(secret: bytes, sealed: str) -> str:
    version, body = sealed.split(":", 1)
    if version != "v1":
        raise SyncError(f"Unsupported seal version: {version}")
    b64decode = lambda text: base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    nonce_b64, ciphertext_b64, tag_b64 = body.split(".")
    nonce, ciphertext, tag = b64decode(nonce_b64), b64decode(ciphertext_b64), b64decode(tag_b64)
    mac_key = subkey(secret, "seal-mac")
    if not hmac.compare_digest(hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()[:32], tag):
        raise SyncError("Asset id seal failed authentication")
    enc_key = subkey(secret, "seal-enc")
    keystream = b""
    counter = 0
    while len(keystream) < len(ciphertext):
        keystream += hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        counter += 1
    return bytes(a ^ b for a, b in zip(ciphertext, keystream)).decode()


def sign_manifest(secret: bytes, manifest: dict) -> str:
    return hmac.new(subkey(secret, "manifest-sign"), canonical_bytes(manifest), hashlib.sha256).hexdigest()


def verify_manifest_signature(secret: bytes, manifest: dict) -> bool:
    signature = manifest.get("signature", {})
    if signature.get("keyId") != "media-manifest-v1":
        return False
    unsigned = {k: v for k, v in manifest.items() if k != "signature"}
    expected = sign_manifest(secret, unsigned)
    return hmac.compare_digest(expected, signature.get("value", ""))


def validate_curated_asset(asset: dict) -> None:
    """Reject anything that would leak identity or bypass the scrub boundary."""
    for field in ("immich_asset_id", "scrub_level", "metadata_scrubbed"):
        if field not in asset:
            raise SyncError(f"Curated asset missing required field: {field}")
    if asset["scrub_level"] == 0:
        raise SyncError("L0 (raw) assets are excluded from every manifest")
    if asset["scrub_level"] < MIN_SCRUB_LEVEL or asset["scrub_level"] > 4:
        raise SyncError(f"scrub_level must be L1-L4, got {asset['scrub_level']}")
    if not asset["metadata_scrubbed"]:
        raise SyncError("Only re-encoded, fully metadata-scrubbed derivatives (0 EXIF/GPS/XMP/IPTC) are eligible")
    if "sha256" not in asset:
        raise SyncError("Curated asset missing sha256 of the scrubbed derivative")
    for preset in asset.get("presets", ALLOWED_PRESETS):
        if preset not in ALLOWED_PRESETS:
            raise SyncError(f"Unknown preset: {preset}; fixed allowlist is {ALLOWED_PRESETS}")


def build_manifest(secret: bytes, media_proxy_origin: str, trips: dict) -> dict:
    """trips: {slug: {"assets": [curated asset dicts], "visibility": ...}}"""
    manifest = {
        "version": 1,
        "algorithm": ALGORITHM,
        "mediaProxyOrigin": media_proxy_origin,
        "trips": {},
    }
    for slug, trip in trips.items():
        entries = {}
        for asset in trip.get("assets", []):
            validate_curated_asset(asset)
            visibility = asset.get("visibility", trip.get("visibility", "published"))
            if visibility not in ALLOWED_VISIBILITY:
                raise SyncError(f"Invalid visibility: {visibility}")
            oid = opaque_id(secret, slug, asset["immich_asset_id"])
            if oid in entries:
                raise SyncError("Opaque ID collision; refusing to emit a lossy manifest")
            entries[oid] = {
                "immich_asset_id": seal_asset_id(secret, asset["immich_asset_id"]),
                "visibility": visibility,
                "scrub_level": asset["scrub_level"],
                "sha256": asset["sha256"],
                "presets": asset.get("presets", ALLOWED_PRESETS),
                "origin": f"{media_proxy_origin}/media/{slug}/{oid}/[preset].webp",
            }
        manifest["trips"][slug] = {"assets": entries}
    unsigned = {k: v for k, v in manifest.items() if k != "signature"}
    manifest["signature"] = {"keyId": "media-manifest-v1", "value": sign_manifest(secret, unsigned)}
    return manifest


def public_view(manifest: dict) -> dict:
    """Draft assets stay on draft branches; the public manifest excludes them."""
    public = json.loads(json.dumps(manifest))
    for slug, trip in public.get("trips", {}).items():
        trip["assets"] = {k: v for k, v in trip["assets"].items() if v["visibility"] == "published"}
    return public


def fetch_immich_assets(immich_url: str, api_key: str, curated: dict) -> dict:
    """Fetch curated assets from Immich; only re-encoded scrubbed derivatives."""
    trips = {}
    for trip in curated["trips"]:
        assets = []
        for ref in trip["assets"]:
            request = urllib.request.Request(
                f"{immich_url}/api/assets/{ref['immich_asset_id']}",
                headers={"x-api-key": api_key, "Accept": "application/json"},
            )
            with urllib.request.urlopen(request, timeout=30) as response:
                metadata = json.load(response)
            if ref.get("checksum") and metadata.get("checksum") != ref["checksum"]:
                raise SyncError(f"Immich checksum mismatch for a curated asset in {trip['slug']}")
            assets.append({**ref, "immich_metadata_checksum": metadata.get("checksum")})
        trips[trip["slug"]] = {"visibility": trip.get("visibility", "published"), "assets": assets}
    return trips


def load_curated(path: Path) -> dict:
    curated = json.loads(path.read_text())
    if "trips" not in curated:
        raise SyncError("Curated input must contain a 'trips' list")
    return curated


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Curated media JSON")
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--media-proxy-origin", default=os.environ.get("MEDIA_PROXY_ORIGIN", ""))
    parser.add_argument("--immich-url", default=os.environ.get("IMMICH_URL", ""))
    parser.add_argument("--verify-only", action="store_true", help="Verify existing manifests and exit")
    args = parser.parse_args(argv)

    secret = os.environ.get("MEDIA_MANIFEST_SECRET", "").encode()
    if not secret:
        print("MEDIA_MANIFEST_SECRET is required", file=sys.stderr)
        return 2

    if args.verify_only:
        for name in (FULL_MANIFEST_NAME, PUBLIC_MANIFEST_NAME):
            path = args.output_dir / name
            if not path.exists():
                continue
            manifest = json.loads(path.read_text())
            if not verify_manifest_signature(secret, manifest):
                print(f"Signature verification FAILED: {path}", file=sys.stderr)
                return 1
            print(f"verified {path}")
        return 0

    if not args.media_proxy_origin:
        print("Pass --media-proxy-origin (or MEDIA_PROXY_ORIGIN); R2 is no longer the media path", file=sys.stderr)
        return 2

    curated = load_curated(args.input)
    if args.immich_url:
        api_key = os.environ.get("IMMICH_API_KEY", "")
        if not api_key:
            print("IMMICH_API_KEY is required with --immich-url", file=sys.stderr)
            return 2
        trips = fetch_immich_assets(args.immich_url, api_key, curated)
    else:
        trips = {t["slug"]: {"visibility": t.get("visibility", "published"), "assets": t["assets"]} for t in curated["trips"]}

    manifest = build_manifest(secret, args.media_proxy_origin, trips)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    full = args.output_dir / FULL_MANIFEST_NAME
    public = args.output_dir / PUBLIC_MANIFEST_NAME
    full.write_text(json.dumps(manifest, indent=2) + "\n")
    public.write_text(json.dumps(public_view(manifest), indent=2) + "\n")
    if not verify_manifest_signature(secret, json.loads(full.read_text())):
        print("Refusing to keep an unsigned manifest", file=sys.stderr)
        return 1
    print(f"wrote {full}")
    print(f"wrote {public}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
