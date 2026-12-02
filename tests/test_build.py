from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[1]
verify = run_path(str(ROOT / "scripts" / "verify-package.py"))["verify"]


class ReleaseImageTests(unittest.TestCase):
    def test_undelivered_image_is_rejected(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            manifest = yaml.safe_load((ROOT / "lzc-manifest.yml").read_text())
            manifest["services"]["webobsidian"]["image"] = "webobsidian-lazycat:0.1.1"
            (root / "lzc-manifest.yml").write_text(yaml.safe_dump(manifest))
            with self.assertRaisesRegex(ValueError, "official registry"):
                verify(root)

    def test_delivered_manifest_can_find_all_packaged_injects(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            (root / "content").symlink_to(ROOT / "content")
            manifest = yaml.safe_load((ROOT / "lzc-manifest.yml").read_text())
            manifest["services"]["webobsidian"]["image"] = "registry.lazycat.cloud/example/webobsidian:example"
            (root / "lzc-manifest.yml").write_text(yaml.safe_dump(manifest))
            verify(root)
