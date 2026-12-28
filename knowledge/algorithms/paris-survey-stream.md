---
type: Algorithm
title: Paris survey stream
description: Drive a moving scene window by distance along a verified street chain.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: streets
    title: Archived route resolution
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py
  - id: fresh
    title: Per-station fresh reader comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-itinerary.mjs
  - id: frames
    title: Software WebGL round trip
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-survey.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:17:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The city reader previously required separate roots and manually
supplied windows. Reopening the scene at each waypoint reloads
geometry shared with the previous selection.

# Idea

Bind a [named inventory route](paris-city-inventory.md) to one
[moving window](paris-skyline-stream.md). Resolve street data once.

# Method

Verify the inventory digest and version, directory sizes and hashes,
visit and source bindings, coordinate systems, origins and page width.
Follow the ordered links in their specified directions. Resolve each
selected street page once. Check exact joins, edge costs rounded up
to micrometres, total cost, endpoint and shared page accounting.[^streets]
Build a cumulative horizontal distance table excluding zero steps.
Binary search locates the enclosing chord. Interpolate XZ and request
a square window around it. A superseded request returns null even
when two stations select the same pages.

# Invariants

The caller supplies the pinned inventory digest and owns the materials.
The route is unverified for physical travel. Only the current request
returns a committed position. No detailed boundary pages are required.

# Cost

The pilot reads two street payloads once. Before [tower streaming](paris-landmark-stream.md), across 37 positions the
moving reader used 17 geometry page reads against 187 with fresh
boots. These counts exclude directories and street data. The measured
typed arrays returned to 1,021,858 bytes, also the observed peak.
The bend table and temporary decodes are outside that metric.

# Failure modes

Mixed revisions, discontinuous links, changed length and corrupt
pages fail the load. The trusted inventory producer verifies archive
identity. These tests establish neither pedestrian access nor
elevation. The software renderer reads embedded local objects and
cannot measure network latency, GPU budgets or the two-hour circuit.

# Alternatives

Fresh boots are a useful independent residency reference.[^fresh]
They allow a direct comparison of selected objects and resident bytes
at every position without relying on cache history.

# Oracle

From worlds/ville-paris with an empty output directory and the local
registered data, pilot, Chromium and Three.js installed, run

```sh
python3 -m unittest test_city_inventory test_city_skyline
python3 city_inventory.py "$OSAGE_SKYLINE_VISIT" "$OUTPUT"
python3 check-city-masonry.py "$OSAGE_SKYLINE_VISIT" "$OUTPUT"/*.json --survey
```

The small scene with the archived street chain uses six geometry
reads against 18. The pilot tracks 701.536 m of projected distance
with a 70 m half-width. Software WebGL compares 160 × 160 orthographic
frames on return.[^frames] Each of the 18 revisited stations matched
its outbound pixels, object identities and buffer count. Disposal
returned tracked bytes to zero.

# Reuse

Call [loadCitySurvey](../modules/paris-skyline.md) with a layered
object reader. Use a separate [controller replay](../modules/paris-city-walk.md)
when checking physical movement.

[^streets]: The Python reader supplies the independent sequence of bends.
[^fresh]: The Node test boots a separate loader at each station.
[^frames]: The headless browser compares exact frame hashes with the outbound sequence.
