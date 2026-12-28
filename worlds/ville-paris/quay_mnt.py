#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Prepare IGN MNT requests without sending them, or sample local GeoTIFF responses on their native grid."""

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree

from quay_acquisition import write


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def requests(plan):
    catalog = plan["terrain_catalogue"]
    url = urlsplit(catalog["url_mnt"])
    params = dict(parse_qsl(url.query, keep_blank_values=True, strict_parsing=True))
    layer = "IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
    if (
        url.scheme != "https"
        or url.netloc != "data.geopf.fr"
        or url.path != "/wms-r"
        or params.get("SERVICE") != "WMS"
        or params.get("REQUEST") != "GetMap"
        or params.get("VERSION") != "1.3.0"
        or params.get("LAYERS") != layer
        or params.get("FORMAT") != "image/geotiff"
        or params.get("CRS") != "EPSG:2154"
        or catalog["systeme_altimetrique"] != "IGN69"
    ):
        raise ValueError("expected archived IGN Lambert-93/IGN69 MNT GetMap")
    left, bottom, right, top = map(float, params["BBOX"].split(","))
    sx, sy = (right - left) / int(params["WIDTH"]), (top - bottom) / int(params["HEIGHT"])
    if sx != 0.5 or sy != 0.5:
        raise ValueError("expected the archived 0.5 m terrain grid")
    # A full-tile FILENAME would mislabel a cropped response. Keep layer, CRS, format and WMS version.
    params.pop("FILENAME", None)
    crops = []
    for w in plan["windows"]:
        west, south, east, north = w["bbox_en_m"]
        # Include the containing cell of an east or south boundary point exactly on a pixel edge.
        c0, r0 = math.floor((west - left) / sx), math.floor((top - north) / sy)
        c1, r1 = math.floor((east - left) / sx) + 1, math.floor((top - south) / sy) + 1
        if not (0 <= c0 < c1 <= int(params["WIDTH"]) and 0 <= r0 < r1 <= int(params["HEIGHT"])):
            raise ValueError("requested window exceeds the catalogue tile")
        bbox = [left + c0 * sx, top - r1 * sy, left + c1 * sx, top - r0 * sy]
        query = dict(params, BBOX=",".join(f"{n:.2f}" for n in bbox), WIDTH=c1 - c0, HEIGHT=r1 - r0)
        crops.append(
            {
                "alignment": w["axis"],
                "role": w["role"],
                "window": w["axis"] + "/" + w["role"],
                "bbox_en_m": bbox,
                "size_px": [c1 - c0, r1 - r0],
                "tile_col_row_origin": [c0, r0],
                "getmap": urlunsplit((url.scheme, url.netloc, url.path, urlencode(query), "")),
            }
        )
    return {
        "visit_manifest_sha256": plan["manifest_sha256"],
        "catalogue_sha256": catalog["catalogue_sha256"],
        "catalogue_id": catalog["feature_id"],
        "source_tile_getmap": catalog["url_mnt"],
        "horizontal": "EPSG:2154",
        "catalogued_vertical": catalog["systeme_altimetrique"],
        "pixel_size_m": [sx, sy],
        "source_tile_bbox_en_m": [left, bottom, right, top],
        "windows": crops,
    }


def geokeys(values):
    if not values or tuple(values[:2]) != (1, 1) or len(values) != 4 + 4 * values[3]:
        raise ValueError("invalid GeoTIFF key directory")
    result = {}
    for i in range(4, len(values), 4):
        key, location, count, value = values[i : i + 4]
        if key in result:
            raise ValueError("duplicate GeoTIFF key")
        result[key] = value if location == 0 and count == 1 else None
    return result


def raster_info(image, crop):
    if image.format != "TIFF":
        raise ValueError("expected GeoTIFF terrain band")
    tags = image.tag_v2
    if (
        image.n_frames != 1
        or list(image.size) != crop["size_px"]
        or tags.get(277, 1) != 1
        or image.mode not in ("F", "I")
        or tuple(tags.get(339, ())) not in ((2,), (3,))
        or tags.get(274, 1) != 1
        or 34264 in tags
    ):
        raise ValueError("expected one north-up signed or floating-point terrain band on the requested grid")
    keys = geokeys(tags.get(34735))
    if (
        keys.get(1024) != 1
        or keys.get(3072) != 2154
        or keys.get(3076, 9001) != 9001
        or keys.get(4099, 9001) != 9001
        or keys.get(4096, 5720) != 5720
    ):
        raise ValueError("incompatible projected CRS, horizontal/vertical units or vertical CRS")
    raster_type = keys.get(1025, 1)
    scale = tags.get(33550, ())
    tie = tags.get(33922, ())
    if (
        raster_type not in (1, 2)
        or len(scale) != 3
        or tuple(scale[:2]) != (0.5, 0.5)
        or len(tie) != 6
        or not all(map(math.isfinite, (*tie, *scale)))
    ):
        raise ValueError("unsupported pixel type, scale or tiepoint")
    sx, sy = scale[:2]
    left = tie[3] - tie[0] * sx
    top = tie[4] + tie[1] * sy
    if raster_type == 2:
        left -= sx / 2
        top += sy / 2
    bounds = [left, top - image.height * sy, left + image.width * sx, top]
    if max(abs(a - b) for a, b in zip(bounds, crop["bbox_en_m"], strict=True)) > 1e-6:
        raise ValueError("GeoTIFF grid differs from the requested bounding box")
    if 42112 in tags:
        for item in ElementTree.fromstring(tags[42112]).iter("Item"):
            role = item.get("role", item.get("name", "")).lower()
            if (
                (role == "scale" and float(item.text) != 1)
                or (role == "offset" and float(item.text) != 0)
                or (role == "unittype" and item.text not in ("m", "metre", "meter"))
            ):
                raise ValueError("unsupported band scaling or elevation units")
    if 42113 not in tags:
        raise ValueError("terrain band lacks an explicit NoData value")
    nodata = float(tags[42113].strip("\x00 "))
    return {
        "width": image.width,
        "height": image.height,
        "northwest_outer_en_m": [left, top],
        "pixel_size_m": [sx, sy],
        "raster_type": "PixelIsArea" if raster_type == 1 else "PixelIsPoint",
        "model_tiepoint": list(tie),
        "geotiff_projected_crs": keys[3072],
        "geotiff_vertical_crs": keys.get(4096),
        "nodata": str(nodata),
        "band_mode": image.mode,
    }


def sample(image, info, crop, east, north):
    left, top = info["northwest_outer_en_m"]
    sx, sy = info["pixel_size_m"]
    col, row = math.floor((east - left) / sx), math.floor((top - north) / sy)
    if not (0 <= col < image.width and 0 <= row < image.height):
        return {"query_en_m": [east, north], "status": "outside"}
    raw = image.getpixel((col, row))
    valid = math.isfinite(raw) and raw != float(info["nodata"])
    c0, r0 = crop["tile_col_row_origin"]
    return {
        "query_en_m": [east, north],
        "crop_col_row": [col, row],
        "tile_col_row": [c0 + col, r0 + row],
        "cell_center_en_m": [left + (col + 0.5) * sx, top - (row + 0.5) * sy],
        "status": "value" if valid else "nodata",
        "raw_pixel": raw if math.isfinite(raw) else str(raw),
        "sample_value_m": raw if valid else None,
    }


def verified_rasters(expected, receipt_file, receipt):
    """Yield each verified image only while its underlying file is open."""
    from PIL import Image

    if receipt["data_kind"] not in ("georeferenced-fixture", "provider-response"):
        raise ValueError("identify fixture or acquired provider response explicitly")
    root = receipt_file.parent.resolve()
    crops = {c["window"]: c for c in expected["windows"]}
    seen = set()
    for entry in receipt["responses"]:
        key = entry["window"]
        if key in seen:
            raise ValueError("duplicate raster response")
        seen.add(key)
        crop = crops[key]
        path = (root / entry["file"]).resolve()
        if not path.is_relative_to(root) or entry["requested_url"] != crop["getmap"]:
            raise ValueError("raster request or local path mismatch")
        raw = path.read_bytes()
        if digest(raw) != entry["sha256"]:
            raise ValueError("raster digest mismatch")
        with Image.open(io.BytesIO(raw)) as image:
            info = raster_info(image, crop)
            yield entry, crop, image, info


def sample_files(plan, receipt_file):
    expected = requests(plan)
    receipt_bytes = receipt_file.read_bytes()
    receipt = json.loads(receipt_bytes)
    crops = {c["window"]: c for c in expected["windows"]}
    reports = {}
    for entry, crop, image, info in verified_rasters(expected, receipt_file, receipt):
        key = entry["window"]
        rows = []
        if crop["role"] == "pavement_and_floor":
            for row in plan["stations"][crop["alignment"]]:
                positions = [row["center_en_m"], *row["transect_en_m"]]
                rows.append(
                    {
                        "station_m": row["station_m"],
                        "road_deck_overlap": row["road_deck_overlap"],
                        "road_deck_spans_m": row.get("road_deck_spans_m"),
                        "probes": {
                            label: sample(image, info, crop, *xy)
                            for label, xy in zip(
                                ("road_axis", "search_end_0", "search_end_1"), positions, strict=True
                            )
                        },
                    }
                )
        else:
            transition = plan["transitions"][crop["alignment"]]
            for name in ("support_anchor_en_m", "published_walk_anchor_en_m"):
                rows.append({"anchor": name, "probe": sample(image, info, crop, *transition[name])})
        reports[key] = {
            "raster_sha256": entry["sha256"],
            "requested_url": crop["getmap"],
            "grid": info,
            "observations": rows,
        }
    if not reports:
        raise ValueError("no local raster responses supplied")
    missing = sorted(set(crops) - set(reports))
    return {
        "data_kind": receipt["data_kind"],
        "complete": not missing,
        "missing_windows": missing,
        "source_receipt_sha256": digest(receipt_bytes),
        "visit_manifest_sha256": expected["visit_manifest_sha256"],
        "catalogue_sha256": expected["catalogue_sha256"],
        "catalogue_id": expected["catalogue_id"],
        "catalogue_vertical": expected["catalogued_vertical"],
        "mission": plan["terrain_catalogue"]["code_mission"],
        "acquisition_start": plan["terrain_catalogue"]["date_debut_acquisition"],
        "acquisition_end": plan["terrain_catalogue"]["date_fin_acquisition"],
        "catalogue_edition": plan["terrain_catalogue"]["date_edition"],
        "sampling": "one containing native-grid cell; no interpolation or gap filling",
        "windows": reports,
        "interpretation": "Terrain model cells at search coordinates. The lower pedestrian floor, pavement edges and access remain unverified.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--requests", type=Path, help="write four GET URLs and exact grid windows; no network access"
    )
    group.add_argument("--responses", type=Path, help="verify local response index and sample terrain GeoTIFFs")
    parser.add_argument("--out", type=Path, help="write terrain observations for --responses")
    args = parser.parse_args()
    plan = json.loads(args.plan.read_bytes())
    if args.requests:
        if args.out:
            parser.error("--out is for sampled responses")
        write(args.requests, requests(plan))
    else:
        if not args.out:
            parser.error("--responses needs --out")
        write(args.out, sample_files(plan, args.responses))


if __name__ == "__main__":
    main()
