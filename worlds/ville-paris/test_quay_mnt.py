# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Exercise real georeferenced TIFF bytes, including strip compression, NoData and pixel registration."""

import copy
import json
import math
import os
import tempfile
import unittest
from pathlib import Path

import quay_acquisition as acquire
import quay_mnt as mnt

try:
    from PIL import Image, TiffImagePlugin
except ImportError:
    Image = None


def fixture(path, crop, point=False, epsg=2154, vertical=5720, offset_east=0, nodata=True, missing_cells=(), values=None):
    width, height = crop["size_px"]
    image = Image.new("F", (width, height))
    # A deliberately artificial ramp. A zero-valued pixel, one sentinel and one NaN.
    if values is None:
        image.putdata([float(r * width + c) for r in range(height) for c in range(width)])
        image.putpixel((1, 1), -9999.0)
        image.putpixel((0, 1), math.nan)
    else:
        image.putdata(values)
    for cell in missing_cells:
        image.putpixel(cell, -9999.0)
    tags = TiffImagePlugin.ImageFileDirectory_v2()
    tags.tagtype[33550] = 12
    tags[33550] = (0.5, 0.5, 0.0)
    west, _, _, north = crop["bbox_en_m"]
    tags.tagtype[33922] = 12
    tags[33922] = (0.0, 0.0, 0.0, west + (0.25 if point else 0) + offset_east, north - (0.25 if point else 0), 0.0)
    keys = [(1024, 1), (1025, 2 if point else 1), (3072, epsg), (3076, 9001)]
    if vertical is not None:
        keys.append((4096, vertical))
    tags.tagtype[34735] = 3
    tags[34735] = (1, 1, 0, len(keys), *(n for k, value in keys for n in (k, 0, 1, value)))
    if nodata:
        tags.tagtype[42113] = 2
        tags[42113] = "-9999"
    image.save(path, format="TIFF", tiffinfo=tags, compression="tiff_deflate")


@unittest.skipIf(Image is None, "Pillow required for GeoTIFF pixel controls")
class MntTests(unittest.TestCase):
    def test_area_and_point_agree_on_pixels_edges_and_nodata(self):
        crop = {"size_px": [3, 3], "bbox_en_m": [100, 198.5, 101.5, 200], "tile_col_row_origin": [73, 12]}
        with tempfile.TemporaryDirectory() as tmp:
            for is_point in (False, True):
                path = Path(tmp) / "plane.tif"
                fixture(path, crop, point=is_point)
                with Image.open(path) as image:
                    info = mnt.raster_info(image, crop)
                    self.assertEqual(info["raster_type"], "PixelIsPoint" if is_point else "PixelIsArea")
                    for xy, expected in [
                        ((100, 200), (0, 0, 0)),
                        ((100.49999, 199.50001), (0, 0, 0)),
                        ((101.25, 198.75), (2, 2, 8)),
                    ]:
                        got = mnt.sample(image, info, crop, *xy)
                        self.assertEqual((*got["crop_col_row"], got["sample_value_m"]), expected)
                        self.assertEqual(got["tile_col_row"], [73 + expected[0], 12 + expected[1]])
                    for xy in [(100.5, 199.5), (100.25, 199.75 - 0.5)]:
                        got = mnt.sample(image, info, crop, *xy)
                        self.assertEqual(got["status"], "nodata")
                        self.assertIsNone(got["sample_value_m"])
                    self.assertEqual(mnt.sample(image, info, crop, 101.5, 199.0)["status"], "outside")
                    self.assertEqual(mnt.sample(image, info, crop, 100.1, 198.5)["status"], "outside")

    def test_mismatched_crs_datum_nodata_registration_and_rgb_are_rejected(self):
        crop = {"size_px": [4, 4], "bbox_en_m": [100, 198, 102, 200], "tile_col_row_origin": [0, 0]}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "invalid.tif"
            for options, error in [
                ({"epsg": 3857}, "CRS"),
                ({"vertical": 3855}, "CRS"),
                ({"nodata": False}, "NoData"),
                ({"offset_east": 0.25}, "bounding box"),
            ]:
                fixture(path, crop, **options)
                with Image.open(path) as image, self.assertRaisesRegex(ValueError, error):
                    mnt.raster_info(image, crop)
            Image.new("RGB", (4, 4)).save(path, format="TIFF")
            with Image.open(path) as image, self.assertRaisesRegex(ValueError, "terrain band"):
                mnt.raster_info(image, crop)

    @unittest.skipUnless(os.environ.get("OSAGE_QUAY_PLAN"), "needs the acquired Grenelle station worksheet")
    def test_four_real_request_windows_with_local_georeferenced_fixtures(self):
        plan = json.loads(Path(os.environ["OSAGE_QUAY_PLAN"]).read_bytes())
        request = mnt.requests(plan)
        self.assertEqual([w["size_px"] for w in request["windows"]], [[210, 215], [78, 106], [208, 218], [80, 71]])
        with tempfile.TemporaryDirectory() as scratch:
            output = Path(os.environ.get("OSAGE_QUAY_MNT_FIXTURE_OUT", scratch))
            output.mkdir(exist_ok=True, parents=True)
            responses = []
            for i, w in enumerate(request["windows"]):
                p = output / f"synthetic-{i}.tif"
                holes = []
                if w["role"] == "pavement_and_floor":
                    east, north = plan["stations"][w["alignment"]][0]["center_en_m"]
                    west, _, _, top = w["bbox_en_m"]
                    holes.append((math.floor((east - west) / 0.5), math.floor((top - north) / 0.5)))
                fixture(p, w, point=bool(i % 2), vertical=None, missing_cells=holes)
                responses.append(
                    {
                        "window": w["window"],
                        "requested_url": w["getmap"],
                        "file": p.name,
                        "sha256": mnt.digest(p.read_bytes()),
                    }
                )
            receipt = output / "fixture-index.json"
            acquire.write(receipt, {"data_kind": "georeferenced-fixture", "responses": responses})
            result = mnt.sample_files(plan, receipt)
            for w in request["windows"]:
                entry = result["windows"][w["window"]]
                self.assertIsNone(entry["grid"]["geotiff_vertical_crs"])
                if w["role"] == "pavement_and_floor":
                    self.assertEqual(len(entry["observations"]), 101)
                    first = entry["observations"][0]["probes"]["road_axis"]
                    self.assertEqual(
                        (first["status"], first["raw_pixel"], first["sample_value_m"]), ("nodata", -9999, None)
                    )
                    stations = plan["stations"][w["alignment"]]
                    for obs, station in zip(entry["observations"], stations, strict=True):
                        self.assertEqual(obs["road_deck_spans_m"], station.get("road_deck_spans_m"))
                        for probe in obs["probes"].values():
                            self.assertNotEqual(probe["status"], "outside")
                            c, r = probe["crop_col_row"]
                            if probe["status"] == "value":
                                self.assertEqual(probe["sample_value_m"], r * w["size_px"][0] + c)
            acquire.write(output / "fixture-observations.json", result)
            wrong = copy.deepcopy(responses[:1])
            wrong[0]["requested_url"] += "&x=1"
            invalid = output / "wrong-request.json"
            acquire.write(invalid, {"data_kind": "georeferenced-fixture", "responses": wrong})
            with self.assertRaisesRegex(ValueError, "mismatch"):
                mnt.sample_files(plan, invalid)
            acquire.write(invalid, {"data_kind": "georeferenced-fixture", "responses": responses[:1]})
            partial = mnt.sample_files(plan, invalid)
            self.assertFalse(partial["complete"])
            self.assertEqual(len(partial["missing_windows"]), 3)
            invalid.unlink()


if __name__ == "__main__":
    unittest.main()
