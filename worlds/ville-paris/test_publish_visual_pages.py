# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Check the native and browser pins for the same fixture."""

import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path

from paging_coarse import candidate, pack_coarse, unpack_coarse

HERE = Path(__file__).resolve().parent
publish = runpy.run_path(str(HERE / "publish-visual-pages.py"))["publish"]


class PublishVisualPages(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "native"
        self.source.mkdir()
        self.store = Path(temp.name) / "published"
        scene = self.source / "fixture.glb"
        runpy.run_path(str(HERE / "check-paged-lods.py"))["recipe"](scene)
        self.raw = scene.read_bytes()

    def index(self, parent_wire):
        digest = hashlib.sha256(parent_wire).hexdigest()
        parent = {
            "file": digest + ".coarse",
            "sha256": digest,
            "bytes": len(parent_wire),
        }
        (self.source / parent["file"]).write_bytes(parent_wire)
        doc = {
            "format": "ville-paris/pages/4",
            "source_sha256": "a" * 64,
            "parent": parent,
            "tiles": [],
        }
        wire = json.dumps(doc, indent=2).encode()
        (self.source / "index.json").write_bytes(wire)
        return parent, wire

    def test_compatible_native_cook_keeps_exact_index_and_parent(self):
        wire = pack_coarse(self.raw, "ovc1")
        parent, original = self.index(wire)
        receipt = publish(self.source, self.store)
        self.assertEqual((self.store / receipt["index"]).read_bytes(), original)
        self.assertEqual((self.store / parent["file"]).read_bytes(), wire)

    def test_ovc2_keeps_glb_and_repeated_publication_keeps_pin(self):
        parent, original = self.index(candidate(self.raw))
        receipt = publish(self.source, self.store)
        self.assertEqual(receipt, publish(self.source, self.store))
        self.assertEqual((self.source / "index.json").read_bytes(), original)
        output = json.loads((self.store / receipt["index"]).read_bytes())
        packed = (self.store / output["parent"]["file"]).read_bytes()
        self.assertEqual(packed[:4], b"OVC1")
        self.assertEqual(unpack_coarse(packed), self.raw)
        self.assertNotEqual(output["parent"]["file"], parent["file"])

    def test_corrupt_source_leaves_no_index(self):
        parent, _ = self.index(pack_coarse(self.raw))
        (self.source / parent["file"]).write_bytes(bytes(parent["bytes"]))
        with self.assertRaisesRegex(ValueError, "content mismatch"):
            publish(self.source, self.store)
        self.assertEqual(list(self.store.glob("*.json")), [])


if __name__ == "__main__":
    unittest.main()
