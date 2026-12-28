# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
import hashlib
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

import bundle_district_walkers as walkers
from walker_skin import validate_bindings, validate_skin


def fixture(bones=(0, 1, 0, 0), weights=(0.25, 0.75, 0, 0), wide=False):
    data = struct.pack("<4H4f" if wide else "<4B4f", *bones, *weights)
    size = len(data) - 16
    attrs = dict(POSITION=0, JOINTS_0=1, WEIGHTS_0=2)
    doc = dict(buffers=[dict(byteLength=len(data))],
               skins=[dict(joints=[0, 1])], nodes=[dict(name="root"), dict(name="Head"), dict(mesh=0, skin=0)],
               meshes=[dict(primitives=[dict(attributes=attrs)])],
               accessors=[dict(count=1), dict(bufferView=0, componentType=5123 if wide else 5121, count=1, type="VEC4"),
                          dict(bufferView=1, componentType=5126, count=1, type="VEC4")],
               bufferViews=[dict(buffer=0, byteLength=size), dict(buffer=0, byteOffset=size, byteLength=16)])
    return doc, data


class WalkerSkin(unittest.TestCase):
    def test_influences(self):
        for wide in (False, True):
            self.assertEqual(validate_skin(*fixture(wide=wide)), {"root", "Head"})
        for weights in [(0, 0, 0, 0), (.1, .2, 0, 0), (.7, .4, 0, 0),
                        (-.1, 1.1, 0, 0), (float("nan"), 1, 0, 0), (float("inf"), 0, 0, 0)]:
            with self.subTest(weights=weights), self.assertRaisesRegex(ValueError, "weights"):
                validate_skin(*fixture(weights=weights))
        for bones in [(0, 0, 0, 0), (2, 1, 0, 0), (0, 1, 0, 2)]:
            with self.subTest(bones=bones), self.assertRaises(ValueError):
                validate_skin(*fixture(bones=bones))

    def test_layout(self):
        for change in (
                lambda d: d["nodes"][1].update(name="root"),
                lambda d: d["nodes"][2].update(skin=-1),
                lambda d: d["skins"][0].update(joints=[0, 8]),
                lambda d: d["buffers"][0].update(byteLength=19),
                lambda d: d["bufferViews"][1].update(byteOffset=-1),
                lambda d: d["bufferViews"][1].update(byteLength=15),
                lambda d: d["bufferViews"][1].update(byteStride=20),
                lambda d: d["accessors"][1].update(count=2),
                lambda d: d["accessors"][1].update(normalized=True),
                lambda d: d["accessors"][2].update(componentType=5121),
                lambda d: d["accessors"][2].update(sparse={}),
                lambda d: d["meshes"][0]["primitives"][0]["attributes"].update(WEIGHTS_1=2),
                lambda d: d["meshes"][0]["primitives"][0]["attributes"].pop("JOINTS_0")):
            doc, data = fixture()
            change(doc)
            with self.subTest(line=change.__code__.co_firstlineno), self.assertRaises(ValueError):
                validate_skin(doc, data)

    def test_rebind(self):
        skins = {"a": {"Head", "root"}, "b": {"root"}, "hair": {"Head"}}
        validate_bindings(skins, ["a"], ["hair"])
        with self.assertRaisesRegex(ValueError, "cannot bind to b"):
            validate_bindings(skins, ["a", "b"], ["hair"])

    def test_catalogue(self):
        assets = Path(__file__).resolve().parents[2]/"assets"
        if not (assets/"quaternius/humans/Superhero_Male_FullBody.gltf").exists():
            self.skipTest("requires installed Quaternius catalogue")
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)/"store"
            raw = b'{"files":{}}'
            source = Path(tmp)/(hashlib.sha256(raw).hexdigest()+".json")
            source.write_bytes(raw)
            with patch.object(walkers, "validate_skin", side_effect=ValueError("invalid weights")):
                with self.assertRaisesRegex(ValueError, "invalid district skin"):
                    walkers.build(source, assets, out)
            self.assertFalse((out/"manifests").exists())
            with patch.object(walkers, "validate_skin", wraps=validate_skin) as check:
                manifest = json.loads(walkers.build(source, assets, out).read_bytes())
            self.assertIn("districtWalkers", manifest["files"])
            self.assertEqual(check.call_count, 7)


def geometry(scale=1, hair=False):
    low, high = ([-.1, 1.5, -.1], [.1, 1.8, .1]) if hair else ([-.9, 0, -.15], [.9, 1.8, .15])
    low, high = [[v*scale for v in point] for point in (low, high)]
    # A translated parent and a rotated child put the joint at (1, 2, 0).
    inverse = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -2, 1, 0, 1]
    raw = struct.pack("<22f", *low, *high, *inverse)
    doc = dict(scenes=[dict(nodes=[0, 2])],
               nodes=[dict(translation=[1, 0, 0], children=[1]),
                      dict(translation=[0, 2, 0], rotation=[0, 0, .5**.5, .5**.5]), dict(mesh=0)],
               skins=[dict(joints=[1], inverseBindMatrices=1)],
               meshes=[dict(primitives=[dict(attributes=dict(POSITION=0))])],
               accessors=[dict(bufferView=0, componentType=5126, count=2, type="VEC3", min=low, max=high),
                          dict(bufferView=1, componentType=5126, count=1, type="MAT4")],
               bufferViews=[dict(buffer=0, byteLength=24), dict(buffer=0, byteOffset=24, byteLength=64)])
    return doc, bytearray(raw)


class DistrictGeometry(unittest.TestCase):
    def test_scale(self):
        for hair in (True, False):
            _, _, error = walkers.validate_geometry(*geometry(hair=hair), hair=hair)
            self.assertLess(error, 1e-12)
            for scale in (.01, 100):
                with self.assertRaisesRegex(ValueError, "metre"):
                    walkers.validate_geometry(*geometry(scale, hair), hair=hair)

    def test_positions(self):
        for key in ("min", "max"):
            for value in (None, [], [0, 0, 0], [1, 2, float("nan")], [1e100, 1, 1]):
                doc, raw = geometry()
                doc["accessors"][0][key] = value
                with self.assertRaisesRegex(ValueError, "bounds"):
                    walkers.validate_geometry(doc, raw, hair=False)
        doc, raw = geometry()
        struct.pack_into("<f", raw, 8, float("nan"))
        with self.assertRaisesRegex(ValueError, "nonfinite"):
            walkers.validate_geometry(doc, raw, hair=False)

    def test_bind(self):
        for change in (
                lambda d: d["nodes"][1].update(children=[0]),
                lambda d: d["nodes"][0].update(children=[]),
                lambda d: d["nodes"][0].update(scale=[100]*3),
                lambda d: d["nodes"][1].update(rotation=[0]*4),
                lambda d: d["nodes"][2].update(translation=[1, 0, 0]),
                lambda d: d["accessors"][1].update(count=2),
                lambda d: d["bufferViews"][1].update(byteLength=63)):
            doc, raw = geometry()
            change(doc)
            with self.assertRaises(ValueError):
                walkers.validate_geometry(doc, raw, hair=False)
        for value in (float("nan"), .001):
            doc, raw = geometry()
            struct.pack_into("<f", raw, 24, value)
            with self.assertRaisesRegex(ValueError, "bind transform"):
                walkers.validate_geometry(doc, raw, hair=False)
