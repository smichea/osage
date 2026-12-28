---
type: Attested Computation
title: Directed road and tunnel portal stations
description: Measure a directed road axis and the independent times when a car and listener cross each finite portal.
status: draft
tags: [oracle, paris, geography, sound, replay]
runtime: shell
parameters:
  - { name: roads, type: path, required: true }
  - { name: portals, type: path, required: true }
  - { name: recipe, type: path, required: true }
  - { name: trace, type: path, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/road_stations.py
  receipt: [recipe_sha256, roads_sha256, portals_sha256, sections, length_m, entry, exit, covered_m]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_road_stations.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T20:58:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Follow the [comparison plan](paris-tunnel-drive.md#s2-stationing-comparison-plan-2026-12-16).
Supply a complete geographic GeoPF BD TOPO road WFS response. The
recipe contains roads_sha256 and portals_sha256 for the two original
files. Its links array lists each road's cleabs as id and the chosen
direction as forward or reverse in digitisation order. The portal JSON
has a source citation and entry and exit, each two longitude and
latitude pairs spanning the actual opening. Review the evidence for
each section and its vertical level before use.

# Computation

Reuse the [junction checks](grenelle-junction-traffic.md) on counts,
reference system, timestamp and direction. Retain the selected source
vertices in travel order, including any altitude. Require exact shared
endpoints, a known permitted axis direction and explicit light vehicle
access. Measure cumulative horizontal distance on the
existing local east and south axes at the first point. The receipt gives
the actual length without rescaling to the 2 km S2 target.

Use signed distances to the line containing the portal. Interpolate
the station where the signs differ and require the intersection to lie
inside the finite section. Count an exact vertex once when its neighbours
are on opposite sides. Reject tangencies, overlap, repeated crossings,
endpoint hits and reversed order. The optional trace uses the same
frame and recipe_sha256 as the receipt. Each of its consecutive frames
contains tick, source_xz_m and listener_xz_m. Interpolate elapsed
seconds from the first tick at the declared hz for each track separately.

```sh
python3 worlds/ville-paris/road_stations.py "$ROADS" "$PORTALS" "$RECIPE" > "$OUT/stations.json"
python3 worlds/ville-paris/road_stations.py "$ROADS" "$PORTALS" "$RECIPE" --trace "$TRACE"
OSAGE_TUNNEL_DRIVE="$OUT/drive.json" python3 -m unittest discover -s worlds/ville-paris -p test_road_stations.py
```

The optional recorded test uses both [controlled tunnel drives](paris-tunnel-drive.md#reproduction).
The other checks use the archived [IGN deck](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/deck-road.geojson.license)
and synthetic changes.

# Evidence and limits

On 2026-12-16 the reverse-digitised deck measured 106.0204 m. Forward
travel failed the direction check. The synthetic right angle measured
200 m with portal stations 25 m and 150 m, including an exact shared
vertex. Both 60 Hz tunnel traces crossed at 3.00 and 9.00 s for the
chassis and 3.36 and 9.36 s for the chase mount 5.4 m behind it.

These are controls. The Alma source and surveyed portal sections remain
outstanding. The local projection omits grade from distance. A crossing
in plan can be on another level. A digest establishes byte identity.
The source citation, permitted lanes, turn restrictions, physical
clearance, road support and road authority remain separate checks.
