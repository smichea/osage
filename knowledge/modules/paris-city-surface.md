---
type: Module
title: Paris surface audit
description: Measure placed pilot water against the archived shoreline and pilot square.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_surface.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: grid
    title: Paris footprint
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_index.py
  - id: export
    title: IGN block export
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/export-block.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:06:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Locate gaps in the Q20 surface inventory before treating a visually filled scene as a continuous city.

# Concepts

The 2 km square and the full IGN hydrographic feature are distinct targets. The river extends beyond the square. Its interior rings exclude islands. Both use the same local east and south grid.[^grid]

# Architecture

Read the pinned visit geometry through the [skyline cooker](paris-skyline.md). Transform placed water vertices through the visit frame into Lambert-93. Require the archived block digest and the matching hydrographic source ID. Exclude the flat visual backdrop[^export] and all other nodes from measured terrain.

# Interfaces

From `worlds/ville-paris` with the local Passy manifest used for the skyline test, run

```sh
python3 city_surface.py "$MANIFEST" --cells "$OUTPUT"
OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_surface
```

The optional `--terrain` argument accepts a [terrain directory](paris-terrain.md) marked as a provider response with the same visit digest. The default audit clips its contribution to the pilot square. Fixture directories are rejected. The optional file contains two sorted tables of tile X, tile Z and four areas in square metres. Reporting gaps succeeds so the caller can inspect the inventory even for an incomplete pilot.
When terrain is supplied, `terrain_triangles` counts original faces and `terrain_rectangles` counts [merged footprints](../algorithms/paris-terrain-coverage.md) before clipping.

Add `--municipal` to audit the [registered city](paris-city-index.md) instead. This mode consumes every supplied terrain page and the full visit water mesh. The optional file contains sorted X, Z, district and four-area rows. The summary distinguishes unique tiles from district parts and preserves the municipal source attribution. The archived river comparison remains separate.

# Invariants

Each tile part must reconcile within one square millimetre. Missing parts have uncovered area above that tolerance. Empty parts have no positive covered area.

# Knowledge

[Terrain and water union](../algorithms/paris-surface-union.md) explains the overlap test and its limitations.

# Reuse

For the pinned pilot, 674 water triangles cover 288,364.149 m² inside the square. Of 625 cells, 542 are empty, 81 partially covered and two full within tolerance. The 88 excluded nodes include roads, banks and buildings. No surveyed terrain triangles were admitted.

# Limits

Within the pilot square the remaining 3,711,635.851 m² lack accepted evidence in this audit. That figure cannot distinguish dry land from missing hydrography. The test does not check elevations, collision, or visible cracks. The municipal audit measures all twenty districts against the same limited pilot evidence.

[^grid]: The footprint defines the local origin and 81 m cell width.
[^export]: The block exporter explicitly labels the reference ground as a flat visual backdrop.
