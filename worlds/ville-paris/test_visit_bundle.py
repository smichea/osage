# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify the visit's immutable files, grid heights and route revision checks."""

import hashlib
import json
import math
import runpy
import struct
import tempfile
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.request import urlopen

from visit_bundle import build


class VisitBundle(unittest.TestCase):
    def test_selection_and_http_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            route = Path(tmp) / "route"
            output = Path(tmp) / "content"
            route.mkdir()
            visual = b"synthetic visual bytes"
            (route / "route.glb").write_bytes(visual)
            digest = hashlib.sha256(visual).hexdigest()
            data = {"scene_sha256": digest, "route": [{"xz": [1, 1]}, {"xz": [4, 4]}],
                    "width_m": 4.8, "height_controls": {"vertical_datum_m": 36.78},
                    "support_ids": ["quay"]}
            (route / "route-path.json").write_text(json.dumps(data))
            contact = {"scene_sha256": digest, "shapes": [
                {"name": "collider/quay", "positions": [0, 2, 0, 0, 2, 8, 8, 2, 8, 8, 2, 0],
                 "indices": [0, 1, 2, 0, 2, 3]}]}
            (route / "contact.json").write_text(json.dumps(contact))
            path = build(route, output)
            self.assertEqual(build(route, output), path)
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), path.stem)
            handler = runpy.run_path(str(Path(__file__).with_name("serve-visit.py")))["Handler"]
            with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
                server.content_dir = output
                thread = Thread(target=server.serve_forever)
                thread.start()
                try:
                    base = f"http://127.0.0.1:{server.server_port}/"
                    with urlopen(base + path.relative_to(output).as_posix()) as response:
                        manifest = json.load(response)
                        self.assertIn("immutable", response.headers["Cache-Control"])
                    for role, entry in manifest["files"].items():
                        with self.subTest(role=role), urlopen(base + entry["path"]) as response:
                            body = response.read()
                            self.assertEqual(len(body), entry["bytes"])
                            self.assertEqual(hashlib.sha256(body).hexdigest(), entry["sha256"])
                            if role == "door":
                                hx, hy, hz = json.loads(body)["hinge"]
                                self.assertAlmostEqual(hy, 2)
                                self.assertLess(math.dist([hx, hz], [4, 4]), 2)
                            if role == "walkHeights":
                                finite = {y for (y,) in struct.iter_unpack("<f", body) if math.isfinite(y)}
                                self.assertEqual(finite, {2})
                finally:
                    server.shutdown()
                    thread.join()
            contact["scene_sha256"] = "0" * 64
            (route / "contact.json").write_text(json.dumps(contact))
            with self.assertRaisesRegex(ValueError, "revisions differ"):
                build(route, output)
            self.assertEqual([path], list((output / "manifests").iterdir()))


if __name__ == "__main__":
    unittest.main()
