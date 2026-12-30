# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Fast dependency tests and end-to-end checks using the optional release worker."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from convert import convert
from fixtures.make_appearance import rgba_png
from glb import Glb
from mesh import limits, prepare
from mesh_cache import WORKER, evaluate
from test_convert import BOUNDS, DRAWABLE, Packed


class Planning(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def simulate(self, points=(1, 2, 3), paint="white", worker="v1"):
        jobs = {
            k: (v, slot, paint if slot == 1 else "green", None)
            for k, v, slot in zip("abc", points, (1, 1, 2))
        }
        return evaluate(jobs, self.root, ["asset"], worker, lambda v: [v[0], v[2]])

    def test_graph(self):
        self.assertEqual(self.simulate()[1]["validated"], list("abc"))
        self.assertEqual(self.simulate()[1]["reused"], 3)
        result, stats = self.simulate((1, 2, 8))
        if stats["planner"] == "full (Trame unavailable)":
            self.assertEqual(stats["reused"], 0)
            self.skipTest("Trame 2.1 unavailable")
        self.assertEqual(stats, {"planner": "trame", "validated": ["c"], "reused": 2})
        self.assertEqual(result["c"], [8, "green"])
        result, stats = self.simulate((1, 2, 8), "blue")
        self.assertEqual(stats["validated"], ["a", "b"])
        self.assertEqual(result, {"a": [1, "blue"], "b": [2, "blue"], "c": [8, "green"]})
        self.assertEqual(self.simulate((1, 2, 8), "blue", "v2")[1]["reused"], 0)

    def test_bad_cache_or_planner_cannot_hide_work(self):
        self.simulate()
        path = next(self.root.glob("*.json"))
        data = json.loads(path.read_bytes())
        data["data"]["results"]["a"] = [999, "orange"]
        path.write_text(json.dumps(data))
        self.assertEqual(self.simulate()[1]["reused"], 0)
        with patch.dict(os.environ, TRAME_EXE="/no/such/trame"):
            self.assertEqual(self.simulate((7, 2, 3))[1]["reused"], 0)
        with patch("mesh_cache.plan", return_value=(set(), "bad plan")):
            self.assertEqual(self.simulate()[1]["reused"], 0)

    def test_failed_computation_retains_previous_snapshot(self):
        self.simulate()
        with self.assertRaises(RuntimeError):
            evaluate(
                {"a": (7, 1, "white", None)},
                self.root,
                ["asset"],
                "v1",
                lambda _: (_ for _ in ()).throw(RuntimeError("interrupted")),
            )
        self.assertEqual(self.simulate()[1]["reused"], 3)

    def test_bad_limits(self):
        for bad in [float("inf"), float("nan"), -1, 0]:
            with self.assertRaises(ValueError):
                limits(bad, 0.01, 0.05)


def grid(offset=0, height=0):
    side = 9
    rows = [
        f"{x + offset} {y} {height if (x, y) == (4, 4) else 0} 0 0 1 {x / 8} {y / 8}"
        for y in range(side)
        for x in range(side)
    ]
    indices = []
    for y in range(side - 1):
        for x in range(side - 1):
            a = side * y + x
            indices.extend((a, a + 1, a + side, a + 1, a + side + 1, a + side))
    return f"""<Item><VertexBuffer><Layout><Position/><Normal/><TexCoord0/></Layout>
        <Data>{chr(10).join(rows)}</Data></VertexBuffer>
        <IndexBuffer><Data>{" ".join(map(str, indices))}</Data></IndexBuffer></Item>"""


@unittest.skipUnless(
    Path(os.environ.get("OSAGE_MESH_WORKER", WORKER)).is_file(),
    "build tools/object-convert/mesh-worker in release mode",
)
class Pipeline(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "example.ydr.xml"

    def write(self, *parts):
        self.path.write_text(
            "<Drawable><DrawableModelsHigh><Item><Geometries>"
            + "".join(parts)
            + "</Geometries></Item></DrawableModelsHigh></Drawable>"
        )

    def build(self, cached=True, **kwargs):
        return convert(
            object_id="demo",
            drawable=self.path,
            auto_lod=True,
            mesh_cache=self.root / "cache" if cached else None,
            **kwargs,
        )

    def test_selection_reuse_and_edit(self):
        self.write(grid(), grid(20))
        first, report = self.build(bounds=BOUNDS, acoustic_proxy=True)
        doc = Packed(first).json
        node = doc["nodes"][0]
        meta = node["extras"]["osage"]
        embedded = doc["asset"]["extras"]["osageImport"]
        self.assertNotIn("meshCache", embedded)
        for key, row in embedded["meshValidation"]["primitives"].items():
            self.assertNotIn("trials", row)
            self.assertEqual(row["choice"], report["meshValidation"]["primitives"][key]["choice"])
        self.assertTrue(meta["acoustic"] and meta["collision"])
        self.assertEqual(len(meta["visualLods"]), 1)
        self.assertLessEqual(meta["visualLods"][0]["maxDeviationM"], 0.001)
        for primitive in report["meshValidation"]["primitives"].values():
            self.assertLess(primitive["keptTriangles"], 128)
            self.assertEqual(
                {r["method"] for r in primitive["trials"]},
                {"osage", "crater", "meshoptimizer", "meshoptimizer-position"},
            )
            self.assertEqual(
                min(t["triangles"] for t in primitive["trials"] if not t["rejection"]),
                primitive["keptTriangles"],
            )
        hot, report = self.build(bounds=BOUNDS, acoustic_proxy=True)
        self.assertEqual(hot, first)
        self.assertEqual(report["meshCache"]["reused"], 2)
        self.assertEqual(report["meshCache"]["assemblies"]["reused"], 1)
        self.write(grid(), grid(22))
        edited, report = self.build()
        if report["meshCache"]["planner"] == "trame":
            self.assertEqual(report["meshCache"]["validated"], ["high/1"])
        self.assertEqual(edited, self.build(cached=False)[0])
        self.assertEqual(self.build(mesh_max_mask=0.002)[1]["meshCache"]["reused"], 0)

    def test_shared_image_edit_and_unsupported_material(self):
        def draw(value, cache):
            g = Glb("texture-edit")
            png = rgba_png(1, 1, bytes([value, 0, 0, 255]))
            slot = g.texture("red", "image/png", png)
            g.doc["materials"] = [
                {"pbrMetallicRoughness": {"baseColorTexture": {"index": slot}}},
                {"alphaMode": "BLEND"},
            ]
            prims = []
            for part in range(3):
                x = 4 * part
                prims.append(
                    g.primitive(
                        [(x, 0, 0), (x + 1, 0, 0), (x + 1, 1, 0), (x, 1, 0)],
                        [0, 1, 2, 0, 2, 3],
                        {"TEXCOORD_0": [(0, 0), (1, 0), (1, 1), (0, 1)]},
                        0 if part < 2 else 1,
                    )
                )
            g.node["mesh"] = g.mesh("panels", prims)
            return prepare(g, True, limits(0.001, 0.01, 0.05), cache)

        cache = self.root / "cache"
        draw(55, cache)
        result, stats = draw(115, cache)
        if stats["planner"] == "trame":
            self.assertEqual(stats["validated"], ["high/0", "high/1"])
        self.assertIn("skipped", result["primitives"]["high/2"])
        self.assertEqual(stats["assemblies"]["reused"], 1)
        self.assertEqual(result, draw(115, None)[0])

    def test_authored_levels(self):
        data, report = convert(object_id="demo", drawable=DRAWABLE, auto_lod=True)
        original, _ = convert(object_id="demo", drawable=DRAWABLE)
        self.assertEqual(report["meshValidation"]["action"], "authored")
        self.assertEqual(set(report["meshValidation"]["primitives"]), {"high/0", "low/0"})
        for key in ["meshes", "nodes", "accessors", "bufferViews"]:
            self.assertEqual(Packed(data).json[key], Packed(original).json[key])

    def test_validator_failure_keeps_previous_file(self):
        self.write(grid(), grid())
        dest = self.root / "asset.glb"
        dest.write_bytes(b"existing")
        proc = subprocess.run(
            [
                "python3",
                Path(__file__).with_name("convert.py"),
                "--mesh-check",
                "--no-mesh-cache",
                "--drawable",
                self.path,
                "--id",
                "x",
                "-o",
                dest,
            ],
            capture_output=True,
            check=False,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn(b"duplicate", proc.stderr)
        self.assertEqual(dest.read_bytes(), b"existing")

    def test_source_fallback(self):
        self.write(grid())
        data, report = self.build(mesh_max_m=1e-12)
        self.assertEqual(report["meshValidation"]["action"], "source")
        self.assertNotIn("visualLods", Packed(data).json["nodes"][0]["extras"]["osage"])
