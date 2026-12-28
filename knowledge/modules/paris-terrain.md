---
type: Module
title: Paris terrain pages
description: Cook local GeoTIFF windows into indexed elevation meshes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: grid
    title: Three.js PlaneGeometry
    resource: https://github.com/mrdoob/three.js/blob/dev/src/geometries/PlaneGeometry.js
  - id: mnt
    title: Quay terrain sampler
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_mnt.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:11:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Prepare native terrain meshes for the [Paris surface audit](paris-city-surface.md) without contacting a map service.

# Concepts

The [municipal planner](paris-terrain-plan.md) can supply an input plan for the local Grenelle catalogue record. The acquisition plan defines the catalogue tile, vertical datum and requested windows. The local receipt identifies each response and declares its provenance. The sampler[^mnt] and cooker share response verification.

# Architecture

Combine windows in catalogue coordinates, then group regular quads[^grid] into content-addressed pages. Version two carries [shared normals](../algorithms/paris-terrain-normals.md) for Three.js. The Python audit also reads version one. The root records the first sample centre, missing windows, invalid sample count, catalogue and receipt digests and each file's vertical CRS key when present.

# Interfaces

From `worlds/ville-paris` with Pillow and local inputs, run

```sh
python3 city_terrain.py "$PLAN" "$RECEIPT" "$OUTPUT"
OSAGE_QUAY_PLAN="$PLAN" python3 -m unittest test_quay_mnt test_city_terrain
```

Repeat `--add PLAN RECEIPT` for further catalogue tiles in the same visit. Each receipt resolves raster paths relative to its own directory. The combined source lists per-input digests, missing windows and grid offsets under `inputs`. Window names are scoped to their input. A single input retains the original flat source fields.

Open the returned directory with `Terrain(Path(path))`. The `page((x,z))` method returns local east, absolute IGN69 elevation and local south positions plus triangle indices. The `projected(window)` iterator selects whole pages by their actual horizontal bounds.
The `footprints(window)` iterator returns [coverage rectangles](../algorithms/paris-terrain-coverage.md) and original quad counts for the same pages.

# Invariants

Verify byte digests before decoding each page. Preserve the receipt kind and the associated visit digest. Reject inconsistent overlaps. The audit accepts only provider-labelled terrain matching the visit.

# Knowledge

[Joining terrain windows](../algorithms/paris-terrain-seams.md) describes the grid, page seams and coverage oracle.

# Reuse

The Grenelle test creates a continuous synthetic ramp across four real request footprints. The original independent pixel ramps used for isolated sampler tests disagree at catalogue pixel (1575, 300) and cannot be mosaicked.

# Limits

The default [block cook](../algorithms/paris-terrain-blocks.md) needs temporary space on the output filesystem and memory for the largest raster plus metadata and mesh scratch. Use `--in-memory` for the whole-batch comparison. Labels and pins require independent provenance review. The mesh establishes neither pavement clearance nor the location of a traversable surface under a bridge. No provider GeoTIFF was available for validation.

[^grid]: Three.js defines a consistent two-triangle pattern for each segment pair.
[^mnt]: The offline reader checks the request, response digest, pixel registration, CRS and NoData metadata.
