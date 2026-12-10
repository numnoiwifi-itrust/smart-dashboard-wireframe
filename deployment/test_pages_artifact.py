import importlib.util
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

MODULE_PATH = Path(__file__).with_name("pages_artifact.py")
SPEC = importlib.util.spec_from_file_location("pages_artifact", MODULE_PATH)
PAGES = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PAGES)
SOURCE = MODULE_PATH.parents[1]


class PagesArtifactTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.expected = PAGES.read_allowed_paths()
        workspace = tempfile.TemporaryDirectory(prefix="dashx-release-test-")
        cls.addClassCleanup(workspace.cleanup)
        cls.root = Path(workspace.name)
        cls.original = cls.root / "baseline"
        cls.revision = PAGES.build(SOURCE, cls.original, cls.expected)

    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="case-", dir=self.root)
        self.addCleanup(directory.cleanup)
        self.artifact = Path(directory.name) / "site"
        shutil.copytree(self.original, self.artifact)

    def rejected(self, message):
        with self.assertRaisesRegex(PAGES.ArtifactError, message):
            PAGES.verify(self.artifact, self.expected)

    def append(self, name, data):
        with (self.artifact / name).open("ab") as file:
            file.write(data)

    def test_shipping_files_match_source(self):
        self.assertEqual(PAGES.verify(self.artifact, self.expected), self.revision)
        actual = {
            path.relative_to(self.artifact).as_posix()
            for path in self.artifact.rglob("*")
            if path.is_file()
        }
        self.assertEqual(actual, self.expected)
        for name in actual:
            self.assertTrue((self.artifact / name).read_bytes() == (SOURCE / name).read_bytes(), f"Changed artifact content: {name}")
        for name in ("docs", "tests", "ai-gateway", "native-split-poc", ".git", "AGENTS.md"):
            self.assertFalse((self.artifact / name).exists())

    def test_internal_path_even_if_added_to_allowlist(self):
        manifest = self.artifact / "allowlist.json"
        manifest.write_text(json.dumps(sorted(self.expected | {"vehicle-cloud/app.py"})), encoding="utf-8")
        with patch.object(PAGES, "ALLOWLIST_FILE", manifest):
            with self.assertRaisesRegex(PAGES.ArtifactError, "forbidden path"):
                PAGES.read_allowed_paths()

    def test_unlisted_environment_file_rejected(self):
        (self.artifact / ".env").write_text("fixture=true", encoding="utf-8")
        self.rejected("Unexpected file")

    def test_unlisted_directory_rejected(self):
        (self.artifact / "docs").mkdir()
        self.rejected("Unexpected directory")

    def test_missing_precache_dependency_rejected(self):
        (self.artifact / "assets/toll/easy-pass.svg").unlink()
        self.rejected("Missing Pages artifact files")

    def test_new_dynamic_dependency_must_be_reviewed(self):
        index = self.artifact / "index.html"
        text = index.read_text(encoding="utf-8").replace(
            "const dz308SkinOptions=[[", "const dz308SkinOptions=[['fixture','Fixture theme'],["
        )
        index.write_text(text, encoding="utf-8")
        self.rejected("Runtime dependency mismatch")

    def test_new_css_dependency_must_be_reviewed(self):
        self.append("adaptive-contrast.css", b'\n.example{background:url("./assets/unlisted.png")}\n')
        self.rejected("Runtime dependency mismatch")

    def test_module_cache_query_mismatch_rejected(self):
        worker = self.artifact / "sw.js"
        content = worker.read_bytes()
        worker.write_bytes(content.replace(b"vehicle-data.js?rev=437", b"vehicle-data.js?rev=998"))
        self.rejected("different vehicle module URLs")

    def test_revision_mismatch_rejected(self):
        (self.artifact / "version.json").write_text('{"revision":9999}', encoding="utf-8")
        self.rejected("disagree")

    def test_private_key_marker_rejected(self):
        self.append("adaptive-contrast.js", b"\n// -----BEGIN " + b"PRIVATE KEY-----\n")
        self.rejected(r"Credential pattern \(private key\) in adaptive-contrast.js")

    def test_hardcoded_password_rejected(self):
        self.append("adaptive-contrast.js", b'\nconst password = "fixture-only-7";\n')
        self.rejected("Credential-shaped literal")

    def test_unknown_google_key_rejected(self):
        self.append("adaptive-contrast.js", b"\n// " + b"AIza" + (b"z" * 35) + b"\n")
        self.rejected("Unexpected Google API key")

    def test_duplicate_firebase_client_identifier_rejected(self):
        original = (self.artifact / "index.html").read_bytes()
        key = PAGES.FIREBASE_CONFIG.search(original)[1]
        self.append("index.html", b"<!-- " + key + b" -->")
        self.rejected("Unexpected Google API key")

    def test_masquerading_image_rejected(self):
        (self.artifact / "assets/toll/m-pass.png").write_text("not an image", encoding="utf-8")
        self.rejected("Asset format")

    def test_symlink_rejected(self):
        target = self.artifact / "version.json"
        target.unlink()
        try:
            target.symlink_to(SOURCE / "version.json")
        except OSError as error:
            if getattr(error, "winerror", None) == 1314:
                self.skipTest("This Windows session cannot create symbolic links.")
            raise
        self.rejected("Unsafe filesystem entry")

    def test_hard_link_rejected(self):
        target = self.artifact / "version.json"
        target.unlink()
        os.link(self.original / "version.json", target)
        try:
            self.rejected("Unsafe filesystem entry")
        finally:
            target.unlink()

    def test_existing_output_rejected(self):
        with self.assertRaisesRegex(PAGES.ArtifactError, "path already exists"):
            PAGES.build(SOURCE, self.artifact, self.expected)
