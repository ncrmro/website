import base64
import hashlib
import hmac
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from sync_trip_posts import (
    PUBLIC_MANIFEST_NAME,
    FULL_MANIFEST_NAME,
    build_manifest,
    opaque_id,
    public_view,
    seal_asset_id,
    unseal_asset_id,
    validate_curated_asset,
    verify_manifest_signature,
    SyncError,
)

SECRET = b"test-manifest-secret"
UUID = "3f1d2b0a-1111-4aaa-9bbb-2c3d4e5f6071"


def curated_asset(**overrides):
    asset = {
        "immich_asset_id": UUID,
        "scrub_level": 2,
        "metadata_scrubbed": True,
        "sha256": hashlib.sha256(b"scrubbed-derivative-bytes").hexdigest(),
        "visibility": "published",
    }
    asset.update(overrides)
    return asset


class OpaqueIdMapping(unittest.TestCase):
    def test_opaque_id_is_deterministic_and_stable(self):
        first = opaque_id(SECRET, "iceland-2025", UUID)
        self.assertEqual(first, opaque_id(SECRET, "iceland-2025", UUID))
        self.assertRegex(first, r"^[0-9a-f]{32}$")

    def test_opaque_id_differs_per_slug_and_asset(self):
        self.assertNotEqual(opaque_id(SECRET, "iceland-2025", UUID), opaque_id(SECRET, "japan-2024", UUID))
        self.assertNotEqual(opaque_id(SECRET, "iceland-2025", UUID), opaque_id(SECRET, "iceland-2025", "other-uuid"))

    def test_opaque_id_is_keyed(self):
        self.assertNotEqual(opaque_id(SECRET, "slug", UUID), opaque_id(b"other-secret", "slug", UUID))

    def test_seal_roundtrip_and_no_raw_uuid_in_manifest(self):
        manifest = build_manifest(SECRET, "https://media.ncrmro.com", {"slug": {"assets": [curated_asset()]}})
        oid, entry = next(iter(manifest["trips"]["slug"]["assets"].items()))
        self.assertNotIn(UUID, json.dumps(manifest))
        self.assertNotIn(UUID.split("-")[0], entry["immich_asset_id"])
        self.assertEqual(unseal_asset_id(SECRET, entry["immich_asset_id"]), UUID)

    def test_seal_rejects_tampering(self):
        sealed = seal_asset_id(SECRET, UUID)
        _, body = sealed.split(":", 1)
        nonce, ciphertext, tag = body.split(".")
        flipped = bytearray(base64.urlsafe_b64decode(ciphertext + "=="))
        flipped[0] ^= 1
        tampered = f"v1:{nonce}.{base64.urlsafe_b64encode(bytes(flipped)).decode().rstrip('=')}.{tag}"
        with self.assertRaises(SyncError):
            unseal_asset_id(SECRET, tampered)


class SignatureVerification(unittest.TestCase):
    def build(self):
        return build_manifest(SECRET, "https://media.ncrmro.com", {"slug": {"assets": [curated_asset()]}})

    def test_manifest_is_signed(self):
        manifest = self.build()
        self.assertIn("signature", manifest)
        self.assertTrue(verify_manifest_signature(SECRET, manifest))

    def test_tampered_manifest_fails_verification(self):
        manifest = self.build()
        oid = next(iter(manifest["trips"]["slug"]["assets"]))
        manifest["trips"]["slug"]["assets"][oid]["visibility"] = "draft"
        self.assertFalse(verify_manifest_signature(SECRET, manifest))

    def test_wrong_secret_fails_verification(self):
        self.assertFalse(verify_manifest_signature(b"wrong", self.build()))

    def test_removed_signature_fails(self):
        manifest = self.build()
        del manifest["signature"]
        self.assertFalse(verify_manifest_signature(SECRET, manifest))


class VisibilityPartitioning(unittest.TestCase):
    def manifest(self, draft_asset, published_asset):
        return build_manifest(SECRET, "https://media.ncrmro.com", {
            "iceland-2025": {"assets": [draft_asset, published_asset]},
        })

    def test_draft_excluded_from_public_view(self):
        draft = curated_asset(visibility="draft")
        published = curated_asset(immich_asset_id="published-uuid-2")
        public = public_view(self.manifest(draft, published))
        visibilities = [a["visibility"] for a in public["trips"]["iceland-2025"]["assets"].values()]
        self.assertEqual(visibilities, ["published"])

    def test_full_manifest_keeps_draft_for_draft_branch(self):
        draft = curated_asset(visibility="draft")
        published = curated_asset(immich_asset_id="published-uuid-2")
        full = self.manifest(draft, published)
        visibilities = sorted(a["visibility"] for a in full["trips"]["iceland-2025"]["assets"].values())
        self.assertEqual(visibilities, ["draft", "published"])

    def test_visibility_defaults_to_trip_visibility(self):
        asset = curated_asset()
        del asset["visibility"]
        manifest = build_manifest(SECRET, "https://media.ncrmro.com", {
            "slug": {"visibility": "draft", "assets": [asset]},
        })
        entry = next(iter(manifest["trips"]["slug"]["assets"].values()))
        self.assertEqual(entry["visibility"], "draft")

    def test_l0_assets_never_enter_any_manifest(self):
        with self.assertRaises(SyncError):
            build_manifest(SECRET, "https://media.ncrmro.com", {"slug": {"assets": [curated_asset(scrub_level=0)]}})

    def test_unscrubbed_metadata_rejected(self):
        with self.assertRaises(SyncError):
            validate_curated_asset(curated_asset(metadata_scrubbed=False))


class CLI(unittest.TestCase):
    def fixture(self, root: Path):
        curated = {"trips": [{"slug": "iceland-2025", "visibility": "published", "assets": [curated_asset()]}]}
        path = root / "curated.json"
        path.write_text(json.dumps(curated))
        return path

    def run_sync(self, root: Path, extra=()):
        env = dict(os.environ, MEDIA_MANIFEST_SECRET="cli-secret")
        return subprocess.run(
            [sys.executable, str(Path(__file__).resolve().parent.parent / "sync_trip_posts.py"),
             "--input", str(self.fixture(root)), "--output-dir", str(root), *extra],
            env=env, capture_output=True, text=True,
        )

    def test_emit_and_verify(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            result = self.run_sync(root, ["--media-proxy-origin", "https://media.ncrmro.com"])
            self.assertEqual(result.returncode, 0, result.stderr)
            for name in (FULL_MANIFEST_NAME, PUBLIC_MANIFEST_NAME):
                self.assertTrue((root / name).exists())
            env = dict(os.environ, MEDIA_MANIFEST_SECRET="cli-secret")
            verify = subprocess.run(
                [sys.executable, str(Path(__file__).resolve().parent.parent / "verify_media_manifest.py"),
                 str(root / FULL_MANIFEST_NAME), str(root / PUBLIC_MANIFEST_NAME)],
                env=env, capture_output=True, text=True,
            )
            self.assertEqual(verify.returncode, 0, verify.stderr)
            public = json.loads((root / PUBLIC_MANIFEST_NAME).read_text())
            self.assertEqual(
                [a["visibility"] for a in public["trips"]["iceland-2025"]["assets"].values()],
                ["published"],
            )

    def test_requires_secret(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = subprocess.run(
                [sys.executable, str(Path(__file__).resolve().parent.parent / "sync_trip_posts.py"),
                 "--input", str(self.fixture(Path(tmp))), "--output-dir", str(tmp)],
                env={k: v for k, v in os.environ.items() if k != "MEDIA_MANIFEST_SECRET"},
                capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 2)


if __name__ == "__main__":
    unittest.main()
