# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Fetch a small north-up IGN orthophoto for visual interpretation of the roof levels."""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from height_controls import map_point


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    west, north, east, south = (116, 72, 212, 144)
    sw, ne = map_point(west, south), map_point(east, north)
    url = "https://data.geopf.fr/wms-r/wms?" + urlencode(dict(
        SERVICE="WMS", VERSION="1.3.0", REQUEST="GetMap", LAYERS="HR.ORTHOIMAGERY.ORTHOPHOTOS",
        STYLES="", CRS="CRS:84", BBOX=",".join(f"{v:.10f}" for v in (*sw, *ne)),
        WIDTH=600, HEIGHT=450, FORMAT="image/jpeg"))
    args.out.mkdir(exist_ok=True, parents=True)
    dest = args.out / "roof-ortho.jpg"
    if not dest.exists():
        if not args.fetch:
            raise FileNotFoundError(dest)
        with urlopen(url, timeout=45) as source:
            data = source.read()
            if not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9"):
                raise ValueError(data[:400])
        dest.write_bytes(data)
    (args.out / "roof-ortho.json").write_text(json.dumps(dict(
        licence="etalab-2.0", author="IGN", dataset="https://www.data.gouv.fr/datasets/referentiel-a-grande-echelle-rge",
        source=url, local_extent_west_north_east_south_m=[west,north,east,south],
        bbox_crs84=[*sw,*ne], size=[600,450], sha256=hashlib.sha256(dest.read_bytes()).hexdigest()
    ), indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
