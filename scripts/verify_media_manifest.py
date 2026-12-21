#!/usr/bin/env python3
"""Standalone verification step for a committed, signed media-manifest.json.

Exit 0 only when every manifest present at the given path(s) has a valid
HMAC-SHA256 signature (keyed by MEDIA_MANIFEST_SECRET) and contains no
disallowed entries (L0 scrub level, raw UUID shapes, draft leakage in the
public manifest).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_trip_posts import PUBLIC_MANIFEST_NAME, FULL_MANIFEST_NAME, public_view, verify_manifest_signature

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
OID_RE = re.compile(r"^[0-9a-f]{32}$")
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def audit(manifest: dict, public: bool) -> list[str]:
    problems = []
    for slug, trip in manifest.get("trips", {}).items():
        for oid, asset in trip.get("assets", {}).items():
            if not OID_RE.match(oid):
                problems.append(f"{slug}: opaque_id is not 32-byte hex: {oid}")
            sealed = asset.get("immich_asset_id", "")
            if not sealed.startswith("v1:"):
                problems.append(f"{slug}/{oid}: immich_asset_id is not sealed")
            elif UUID_RE.match(sealed):
                problems.append(f"{slug}/{oid}: raw Immich UUID found in manifest")
            if asset.get("scrub_level", 0) < 1:
                problems.append(f"{slug}/{oid}: L0 asset present")
            if public and asset.get("visibility") != "published":
                problems.append(f"{slug}/{oid}: draft asset leaked into public manifest")
            if not SHA256_RE.match(asset.get("sha256", "")):
                problems.append(f"{slug}/{oid}: sha256 missing or malformed")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifests", type=Path, nargs="+")
    args = parser.parse_args(argv)

    secret = os.environ.get("MEDIA_MANIFEST_SECRET", "").encode()
    if not secret:
        print("MEDIA_MANIFEST_SECRET is required", file=sys.stderr)
        return 2

    failures = 0
    for path in args.manifests:
        manifest = json.loads(path.read_text())
        public = path.name == PUBLIC_MANIFEST_NAME or "public" in path.name
        if not verify_manifest_signature(secret, manifest):
            print(f"FAIL {path}: signature verification failed", file=sys.stderr)
            failures += 1
            continue
        problems = audit(manifest, public)
        for problem in problems:
            print(f"FAIL {path}: {problem}", file=sys.stderr)
        failures += len(problems)
        if not failures:
            print(f"OK {path}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
