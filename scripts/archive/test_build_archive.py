import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("build_archive", Path(__file__).with_name("build_archive.py"))
archive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive)


class BuildArchiveTests(unittest.TestCase):
    def test_deduplicated_restore_and_corruption_refusal(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            builds = []
            for name in ["old", "new"]:
                build = root / name
                build.mkdir()
                (build / ".gods-eye-generated.json").write_text(json.dumps({"owner": "gods-eye-generated-desktop-v1", "sourceCommit": name}))
                (build / "shared").write_bytes(b"same binary" * 100)
                (build / "shared").chmod(0o755)
                (build / "different").write_text(name)
                (build / "link").symlink_to("shared")
                builds.append(build)
            pack, manifest = root / "builds.tar.gz", root / "manifest.json"
            receipt = archive.pack(builds, pack, manifest)
            self.assertEqual(receipt["unique_file_blobs"], 5)
            result = archive.restore(pack, manifest, "old", root / "restored")
            self.assertEqual(result["verified_entries"], 4)
            self.assertEqual((root / "restored/shared").read_bytes(), (builds[0] / "shared").read_bytes())
            self.assertEqual(os.readlink(root / "restored/link"), "shared")
            self.assertEqual((root / "restored/shared").stat().st_mode & 0o777, 0o755)
            self.assertTrue(builds[0].exists())
            pack.write_bytes(pack.read_bytes() + b"tampered")
            with self.assertRaisesRegex(ValueError, "integrity"):
                archive.restore(pack, manifest, "old", root / "bad")
            self.assertFalse((root / "bad").exists())

    def test_escape_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            build = root / "build"
            build.mkdir()
            (build / ".gods-eye-generated.json").write_text('{"owner":"gods-eye-generated-desktop-v1"}')
            (build / "escape").symlink_to("../elsewhere")
            with self.assertRaisesRegex(ValueError, "escapes"):
                archive.pack([build], root / "archive.tar.gz", root / "manifest.json")


if __name__ == "__main__":
    unittest.main()
