---
type: Algorithm
title: Terrain coverage rectangles
description: Merge complete terrain quads before measuring horizontal coverage.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: grid
    title: Paris terrain pages
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
  - id: sweep
    title: Paris surface sweep
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_surface.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:25:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Projecting every half-metre face consumes time even when all interior edges cancel. Bounding boxes conceal holes.

# Idea

The two triangles of a complete quad[^grid] project to a square regardless of slope. Merge squares before the surface sweep[^sweep].

# Method

Group validated northwest indices by row within each selected page. Sort columns and form maximal half-open runs. Extend an active rectangle only when the next row contains the exact same run. Close unmatched rectangles and flush all runs across missing rows. Convert integer endpoints to local metres once and split each rectangle into two triangles.

# Invariants

Each accepted quad belongs to exactly one rectangle. The sum of integer widths times heights counts original quads. Retain the outer sample centres, page ownership and NoData holes.

# Cost

For q quads on a page, sorting takes O(q log q) time and storage is O(q). The sweep receives two triangles per rectangle. An isolated quad saves no triangles.

# Failure modes

Merging across a gap invents surface. Extending a changing run can erase holes. This projection discards slope and elevation.

# Alternatives

D-573 compares connected raster regions and the original face sweep. Retain the original faces for rendering and as an independent projection oracle.

# Oracle

Run `python3 -m unittest test_city_terrain.TerrainTests.test_footprint_union` in `worlds/ville-paris`. Compare each material within 1 mm² per district cell across page seams, water, sparse gaps and a restricted window.

The four Grenelle GeoTIFF fixtures give 66,829 quads on six pages, reduced to 11 rectangles. Both projections cover 16,707.25 m² and agree within 1 mm² per cell.

Five local runs including decode and sweep used a 163 by 163 sample ramp at (0.25, 0.25) inside an 82 m square. Median time fell from 564 to 109 ms for 52,488 faces reduced to one rectangle. Dropping every third sample row and column left 2,916 isolated quads and took 132 and 124 ms respectively. These synthetic timings do not establish city throughput.

# Reuse

Use with [terrain pages](../modules/paris-terrain.md) and the [surface union](paris-surface-union.md) for horizontal coverage only.

[^grid]: Each page enumerates complete quads by the index of the northwest vertex.
[^sweep]: The sweep integrates terrain and water jointly inside district boundaries.
