# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Verify the visit's immutable files, grid heights and route revision checks."""

import hashlib
import json
import math
import os
import runpy
import shutil
import subprocess
import sys
import struct
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.request import Request, urlopen
from unittest.mock import patch

import visit_bundle

from visit_bundle import build, immutable


def stage_route(tmp):
    route = Path(tmp) / "route"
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
    return route, data, contact


class VisitBundle(unittest.TestCase):
    def test_extend_into_holes_preserves_every_existing_height(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, data, contact = stage_route(tmp)
            store = Path(tmp) / "store"
            files = json.loads(build(route, store, full_support=True).read_bytes())["files"]
            ground = contact["shapes"][0]
            ground["positions"].extend([-2, 1, 0, -2, 1, 2, 0, 1, 0])
            ground["indices"].extend([4, 5, 6])
            def extend(fill):
                records = dict(files)
                records["contact"] = immutable(store, "objects", ".json", visit_bundle.encoded(contact))
                visit_bundle.expand_grid(store, records, data, compact=True, fill_holes=fill)
                return records["walkHeights"]
            with self.assertRaisesRegex(ValueError, "changes source walk heights"):
                extend(False)
            self.assertNotEqual(extend(True), files["walkHeights"])
            ground["positions"][1] = 2.01
            with self.assertRaisesRegex(ValueError, "changes source walk heights"):
                extend(True)

    def test_exact_height_blocks_and_dense_fallback(self):
        block = struct.pack("<IIII", 0x7fc00007, 0x7fc00008, 0, 0x80000000) * 16
        raw = block * 3 + block[:4]
        packed = visit_bundle.pack_heights(raw)
        self.assertEqual(packed, struct.pack("<4H", 0, 0, 0, 1) + block + block[:4].ljust(256, b"\0"))
        self.assertIsNone(visit_bundle.pack_heights(block))
        self.assertIsNone(visit_bundle.pack_heights(block + bytes(256)))
        for data in (b"", b"bad"):
            with self.assertRaises(ValueError):
                visit_bundle.pack_heights(data)


    def test_descent_adds_only_the_native_replay_and_checks_its_landing_surface(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, _, _ = stage_route(tmp)
            store = Path(tmp) / "store"
            original = json.loads(build(route, store).read_bytes())
            replay = Path(tmp) / "replay.json"
            trajectory = {"id": "quay", "expected_support": "quay"}
            data = {"version": 1, "routes": [trajectory]}
            replay.write_text(json.dumps(data))
            published = json.loads(build(route, store, descent_replay=replay).read_bytes())
            extra = published["files"].pop("descent")
            self.assertEqual(published, original)
            self.assertEqual((store / extra["path"]).read_bytes(), replay.read_bytes())
            trajectory["expected_support"] = "roof"
            replay.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, "absent"):
                build(route, store, descent_replay=replay)

    def test_full_support_extends_declared_ground_and_preserves_the_route_crop(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, data, contact = stage_route(tmp)
            output = Path(tmp) / "store"
            road = next(s for s in contact["shapes"] if s["name"] == "collider/" + data["support_ids"][0])
            # Separate supported ground extends beyond the visit. An unrelated roof must not extend the grid.
            road["positions"].extend([20, 3, 0, 24, 3, 0, 20, 3, 4])
            i = len(road["positions"]) // 3 - 3
            road["indices"].extend([i, i + 1, i + 2])
            contact["shapes"].append({"name": "collider/unused", "positions": [1000, 9, 1000], "indices": []})
            (route / "contact.json").write_text(json.dumps(contact))
            original = build(route, output)
            expanded = build(route, output, full_support=True)
            self.assertNotEqual(original, expanded)
            self.assertEqual(original, build(route, output))
            self.assertEqual(expanded, build(route, output, full_support=True))
            def sample(manifest):
                rows = json.loads(manifest.read_bytes())["files"]
                header = json.loads((output / rows["walkHeader"]["path"]).read_bytes())
                values = (output / rows["walkHeights"]["path"]).read_bytes()
                return rows, header, values
            src, old, before = sample(original)
            dst, wide, after = sample(expanded)
            self.assertEqual({k for k in src if src[k] != dst[k]}, {"walkHeader", "walkHeights"})
            def offset(grid, x, z):
                col, row = (math.floor((p-o)/grid["cell"]) for p,o in zip((x,z),grid["origin"]))
                return 4*(row*grid["columns"]+col)
            for r in range(old["rows"]):
                x, z = old["origin"][0], old["origin"][1]+(r+.5)*old["cell"]
                start = offset(wide, x+.5*old["cell"], z)
                size = 4*old["columns"]
                self.assertEqual(before[r*size:(r+1)*size], after[start:start+size])
            self.assertEqual(struct.unpack_from("<f", after, offset(wide, 20.5, .5))[0], 3.)
            self.assertLess(wide["columns"]*wide["cell"], 40)
            self.assertTrue(math.isnan(struct.unpack_from("<f", after, offset(wide, 17., .5))[0]))

    def test_repair_same_size_corruption_and_concurrent_cooks(self):
        with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=4) as workers:
            root = Path(tmp)
            content = b"first published object"
            def write_object(_):
                return immutable(root, "objects", ".bin", content)

            entries = list(workers.map(write_object, range(8)))
            self.assertEqual(entries, [entries[0]] * len(entries))
            path = root / entries[0]["path"]
            before = path.stat()
            self.assertEqual(path.read_bytes(), content)
            path.write_bytes(b"X" * len(content))
            os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
            with path.open("rb") as damaged:
                for entry in workers.map(write_object, range(8)):
                    self.assertEqual(entry, entries[0])
                self.assertEqual(damaged.read(), b"X" * len(content))
                self.assertNotEqual(os.fstat(damaged.fileno()).st_ino, path.stat().st_ino)
            self.assertEqual(path.read_bytes(), content)
            after = path.stat()
            self.assertEqual(write_object(0), entries[0])
            self.assertEqual((path.stat().st_ino, path.stat().st_mtime_ns), (after.st_ino, after.st_mtime_ns))
            self.assertEqual([path], list(path.parent.iterdir()))

    def test_cache_dependencies_and_damaged_public_or_private_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, data, contact = stage_route(tmp)
            output = Path(tmp) / "content"
            with patch("visit_bundle.walk_grid", wraps=visit_bundle.walk_grid) as raster:
                first = build(route, output)
                self.assertEqual(build(route, output), first)
                self.assertEqual(raster.call_count, 1)
                public = json.loads(first.read_bytes())["files"]
                for role in ("walkHeights", "walkHeader"):
                    path = output / public[role]["path"]
                    good = path.read_bytes()
                    path.write_bytes(bytes([good[0] ^ 1]) + good[1:])
                    raster.reset_mock()
                    self.assertEqual(build(route, output), first)
                    raster.assert_called_once()
                    self.assertEqual(path.read_bytes(), good)
                (output / public["walkHeights"]["path"]).unlink()
                raster.reset_mock()
                self.assertEqual(build(route, output), first)
                raster.assert_called_once()
                cache_dir = Path(tmp) / ".content-walk-cache"
                index, = cache_dir.glob("*.json")
                good = index.read_bytes()
                record = json.loads(good)
                record["grid"]["hinge"][0] += 1
                index.write_bytes(visit_bundle.encoded(record))
                raster.reset_mock()
                self.assertEqual(build(route, output), first)
                raster.assert_called_once()
                self.assertEqual(index.read_bytes(), good)
                initial_source, = (cache_dir / "sources").glob("*.json")
                data["width_m"] = 3.0
                (route / "route-path.json").write_text(json.dumps(data))
                raster.reset_mock()
                changed = build(route, output)
                raster.assert_called_once()
                self.assertNotEqual(changed, first)
                # Swapping the exact-source hint cannot return an earlier geometry.
                edited_source, = (p for p in (cache_dir / "sources").glob("*.json") if p != initial_source)
                edited_source.write_bytes(initial_source.read_bytes())
                raster.reset_mock()
                self.assertEqual(build(route, output), changed)
                raster.assert_not_called()
                # Moving a valid record from the earlier dependency key must miss.
                other, = (p for p in cache_dir.glob("*.json") if p != index)
                other.write_bytes(good)
                raster.reset_mock()
                self.assertEqual(build(route, output), changed)
                raster.assert_called_once()
                contact["shapes"][0]["positions"][1::3] = [3] * 4
                (route / "contact.json").write_text(json.dumps(contact))
                raster.reset_mock()
                raised = build(route, output)
                raster.assert_called_once()
                door = json.loads(raised.read_bytes())["files"]["door"]["path"]
                self.assertEqual(json.loads((output / door).read_bytes())["hinge"][1], 3)
                # A content publisher may have no usable sibling directory for the private cache.
                cache_dir.rename(cache_dir.with_name("old-cache"))
                cache_dir.touch()
                raster.reset_mock()
                self.assertEqual(build(route, output), raised)
                self.assertEqual(build(route, output), raised)
                self.assertEqual(raster.call_count, 2)
                (route / "route.glb").write_bytes(b"incompatible visual")
                with self.assertRaisesRegex(ValueError, "revisions differ"):
                    build(route, output)

    def test_roof_revision_reuses_ground_only_after_validating_both_scene_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, path, contact = stage_route(tmp)
            store = Path(tmp) / "store"
            before = build(route, store)
            visual = b"new roof mesh"
            (route / "route.glb").write_bytes(visual)
            path["scene_sha256"] = hashlib.sha256(visual).hexdigest()
            (route / "route-path.json").write_text(json.dumps(path))
            with patch("visit_bundle.walk_grid", wraps=visit_bundle.walk_grid) as raster:
                with self.assertRaisesRegex(ValueError, "revisions differ"):
                    build(route, store)
                contact["scene_sha256"] = path["scene_sha256"]
                contact["shapes"].append({"name": "collider/roof", "positions": [], "indices": []})
                (route / "contact.json").write_text(json.dumps(contact))
                after = build(route, store)
                raster.assert_not_called()
                self.assertNotEqual(before, after)
                self.assertEqual(after.read_bytes(), build(route, Path(tmp) / "fresh").read_bytes())
                raster.assert_called_once()
                path["support_ids"].append("missing")
                (route / "route-path.json").write_text(json.dumps(path))
                with self.assertRaisesRegex(ValueError, "Missing supports"):
                    build(route, store)

    def test_concurrent_source_cooks_and_changed_recipe(self):
        with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=4) as workers:
            route, _, _ = stage_route(tmp)
            output = Path(tmp) / "content"
            script = Path(tmp) / "visit_bundle.py"
            shutil.copyfile(visit_bundle.__file__, script)
            (script.parent / "visit").mkdir()
            shutil.copyfile(Path(visit_bundle.__file__).with_name("visit") / "door.json",
                            script.parent / "visit/door.json")

            def publish(dest):
                return Path(subprocess.check_output([sys.executable, script, route, dest], text=True).strip())

            paths = list(workers.map(publish, [output] * 8))
            self.assertEqual(len(set(paths)), 1)
            old = paths[0]
            text = script.read_text()
            script.write_text(text.replace("cell = 0.25", "cell = 0.50"))
            changed = publish(output)
            self.assertNotEqual(changed, old)
            self.assertEqual(changed.read_bytes(), publish(Path(tmp) / "fresh").read_bytes())
            for manifest in (changed, old):
                for entry in json.loads(manifest.read_bytes())["files"].values():
                    self.assertEqual(hashlib.sha256((output / entry["path"]).read_bytes()).hexdigest(), entry["sha256"])
            self.assertEqual(len(list((Path(tmp) / ".content-walk-cache").glob("*.json"))), 2)

    def test_selection_and_http_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            route, _, contact = stage_route(tmp)
            output = Path(tmp) / "content"
            path = build(route, output)
            initial_files = {p: (p.stat().st_ino, p.stat().st_mtime_ns) for p in output.rglob("*") if p.is_file()}
            self.assertEqual(build(route, output), path)
            self.assertEqual(initial_files, {p: (p.stat().st_ino, p.stat().st_mtime_ns)
                                             for p in output.rglob("*") if p.is_file()})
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
                        self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))
                    reader = "https://visit.example.org"
                    server.content_reader_origin = reader
                    server.visual_pages = output / "pages"
                    for suffix, mime in (("glb", "model/gltf-binary"), ("jpg", "image/jpeg"),
                                         ("cpage", "application/octet-stream"), ("zst", "application/octet-stream")):
                        entry = immutable(output, "pages", "." + suffix, b"page fixture")
                        with urlopen(Request(base + entry["path"], headers={"Origin": reader})) as response:
                            self.assertEqual(response.read(), b"page fixture")
                            self.assertEqual(response.headers.get_content_type(), mime)
                            self.assertEqual(response.headers["Access-Control-Allow-Origin"], reader)
                            self.assertIn("immutable", response.headers["Cache-Control"])

                    with urlopen(Request(base + path.relative_to(output).as_posix(),
                                         headers={"Origin": "https://elsewhere.example.org"})) as response:
                        self.assertEqual(response.headers["Access-Control-Allow-Origin"], reader)
                        self.assertEqual(response.headers["Timing-Allow-Origin"], reader)
                    with urlopen(Request(base + "door.json", headers={"Origin": reader})) as response:
                        self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))
                    for role, entry in manifest["files"].items():
                        with self.subTest(role=role), urlopen(base + entry["path"]) as response:
                            self.assertEqual(response.headers["Access-Control-Allow-Origin"], reader)
                            self.assertIsNone(response.headers.get("Access-Control-Allow-Credentials"))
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
