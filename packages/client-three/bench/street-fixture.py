# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

"""Build the local Passy junction into a pipe, with no asset on disk."""
import json
import math
from pathlib import Path
import sys

route = Path(__file__).resolve().parents[3] / "worlds/ville-paris/visit/route"
sys.path.insert(0, str(route))
from passy import COOK, EAUX, WORLD, VisitFrame, axis, profile
from passy_blocks import junction

# Use the visit's local tangent frame and its IGN BD TOPO reference.
# The pavement and twelve lots are the project's illustrative geometry.
frame = VisitFrame(dict(horizontal="WGS84-local-tangent", units="m",
                        axes=["east", "up", "south"], longitude_deg=2.28755943222,
                        latitude_deg=48.8557191467))
scene = COOK["Glb"]([])
junction(scene, frame)
points, crossing = axis(frame)
features = json.loads((WORLD / "visit/reference/block.geojson").read_bytes())["features"]
line = next(f["geometry"]["coordinates"] for f in features if f["id"] == EAUX)
branch = [frame.geographic_to_scene(*p) for p in line]
distances, avenue = profile(points)
side_distances, street = profile(branch)


def path(point, start, end, offset):
    return [point(s, offset, -0.5) for s in range(start, math.floor(end))]


lanes = [path(avenue, 1, distances[-1], d) for d in (-5.9, -4.5, 4.5, 5.9)]
lanes += [path(street, 10, side_distances[-1], d) for d in (-4.5, 4.5)]
if sys.argv[1:] == ["--lanes"]:
    json.dump(lanes, sys.stdout, allow_nan=False)
    sys.exit(0)
scene.doc["scenes"][0]["extras"] = dict(
    lanes=lanes, camera=path(street, 0, side_distances[-1], 0),
    junction=avenue(distances[crossing], 0, -0.65))
sys.stdout.buffer.write(scene.bytes())
