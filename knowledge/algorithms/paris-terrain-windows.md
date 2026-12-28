---
type: Algorithm
title: Municipal terrain sample windows
description: Merge bracketing terrain samples across cells without duplicating raster borders.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain_plan.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, terrain, geometry]
sources:
  - id: grid
    title: Terrain sample lattice
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
  - id: oracle
    title: Independent row masks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_terrain_plan.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:36:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Independent acquisition windows duplicate borders. Selecting whole kilometre tiles includes large areas outside the municipal perimeter.

# Idea

Adapt [terrain rectangle merging](paris-terrain-coverage.md) to intervals between integer cuts, without enumerating every sample in the planner.

# Method

Measure each 81 m cell relative to the first sample centre in half-metre steps[^grid]. Round minima down and maxima up. Add one sample at both ends for incident faces. Split each half-open rectangle at slot boundaries using floor division. Within each slot, sweep distinct top and bottom positions. Merge all touching and overlapping column intervals in each band and extend unchanged intervals vertically. Translate verified rectangles to the first and last sample centres for the inclusive request planner.

# Invariants

The cover is disjoint. Each slot has its own local pixel coordinates. Negative offsets use the same half-open convention. The catalogue request must recover the same integer origins and sizes.

# Cost

For k fragments and b row bands per slot, the implementation costs O(b k log k). Count unique [scratch blocks](paris-terrain-blocks.md) relative to the common northwest slot of the hypothetical full batch. The estimate excludes mesh output, receipts and TIFF bytes.

# Failure modes

A different grid phase or catalogue size invalidates the slot forecast. Rounding both ends inward loses edge quads. Dropping the outer ring can affect normals.

# Alternatives

D-576 compares 453,874,876 samples in separate windows and 560,000,000 in full slots. The merged plan requires 432,528,676 samples across 337 windows, saving 4.7% and 22.8% respectively. The 1,730,114,704 float32 bytes and 3,986,752,284 temporary bytes assume all slots can be supplied on the projected grid.

# Oracle

Run the [planner tests](../modules/paris-terrain-plan.md). Independent row masks[^oracle] check every sample against both physical endpoints of all 16,471 cells, with no gaps or duplicate pixels. A seeded negative-coordinate fixture compares against direct enumeration. The original Grenelle inventory contains one full window. Additional [catalogue records](paris-terrain-catalogue.md) can supply more slots.

A local end-to-end run used the catalogued plan with a synthetic 2,000 by 2,000 float32 GeoTIFF at 32 m and a single NoData pixel at (1000,1000). The [block cook](paris-terrain-blocks.md) and footprint readback took 101.9 s with 83,336 KiB peak process RSS including fixture creation. The 169 pages contain 3,995,997 quads covering 998,999.25 m², exactly four quads below a complete sample grid. The municipal input gate rejected the fixture. The time and compression of a flat synthetic band are not representative of actual relief.

# Reuse

Use the [input plan](../modules/paris-terrain-plan.md) to budget data before authorising any transfer.

[^grid]: Native sample spacing is 0.5 m and page ownership uses the northwest sample.
[^oracle]: Bitwise unions provide an independent occupancy oracle.
