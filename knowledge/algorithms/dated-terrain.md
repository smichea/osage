---
type: Algorithm
title: Dated outdoor terrain
description: Derive ground positions, timed links and opaque relief from one approved rectangular patch.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/terrain.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, geometry, navigation, provenance]
sources:
  - id: grid
    title: GDAL Geotransform Tutorial
    resource: https://gdal.org/en/stable/tutorials/geotransforms_tut.html
  - id: travel
    title: GRASS GIS raster cost analysis
    resource: https://grass.osgeo.org/grass-stable/manuals/r.cost.html
  - id: climb
    title: Recast Navigation walkable climb
    resource: https://recastnav.com/structrcConfig.html
  - id: sight
    title: GRASS GIS raster viewshed
    resource: https://grass.osgeo.org/grass-stable/manuals/r.viewshed.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T08:34:17Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A revised shoreline can remove a walking route while a ridge beyond
the water hides an observation target. Independent edits to navigation
links and barriers may leave these effects inconsistent.

# Idea

Select one supported surface per grid cell. Distinguish cell corners
from centres[^grid]. Use the same height for a travel step limit[^climb]
and an opaque column. Walkable cells have an entry cost[^travel].

# Method

Use an integer east, north, up frame in centimetres. Start at the
southwest corner of the patch. Require positive dimensions, an even
cell width and positive observation height. Check the complete extent
and reserved ID ranges with overflow detection. Check all assertion IDs
against the catalogue. Require every grid assumption to be selected.

Group fully supported samples by row and column. Require exactly one
per address. Sort from south to north and within each row from west
to east. Reserve slot i = row × width + column for the anchor and
barrier in their respective ID ranges. Each cell reserves link slots
4i through 4i + 3 in east, north, west, south order.

Emit a closed box from the lowest representable elevation to the
cell's surface. This also applies to water and inaccessible rock.
For land and roads put an observation anchor above the cell centre.
Join cardinal walkable neighbours when their absolute height difference
does not exceed the declared maximum step. A directed link takes the
destination's ticks. Include the evidence of both cells and the patch.

# Invariants

Changing a cell to water removes its walking anchor and every incident
link. Other slots retain their IDs for a fixed grid. Entry costs may
differ by direction. The initial position costs no movement ticks.
A relief column remains present even when no path can reach its cell.
Retain all columns for [occlusion](sight-segment.md).

# Cost

For N input samples and C selected cells, ordered selection costs
O(N log(N + 1)) plus evidence lookups. Geometry takes O(C) time and
space plus sorting and storage of copied evidence. Each selected cell
generates one barrier, at most one anchor and at most four links.
A declared grid larger than the input fails before allocating its grid.

# Failure modes

Frame mismatch, holes, ambiguous alternatives, invalid entry times,
coordinate overflow and exhausted ID ranges stop the build.
Enforce reserved IDs against other producers. Keep terrain anchors
fixed. A manually authored internal link could bypass the step limit.
The patch models no bridges, tidal motion, caves, curvature or refraction.
Heights are exact scenario assumptions. The patch says nothing about
obstacles outside its bounds.

# Alternatives

GRASS computes viewsheds with interpolated heights[^sight]. The D-896
patch uses steps to share exact bounds with the existing sight test.
This can change grazing contacts. A finer grid increases the number
of boxes. The [coverage audit](paris-terrain-coverage.md) preserves
unknown regions. This constructor rejects a gap within the required
rectangle. No missing surface is filled automatically.

# Oracle

Run `cargo test -p osage-world-build terrain::tests`.
The [tests](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/terrain/tests.rs)
compare 125 two-by-two grids against independent tick expansion.
All 500 arrival or disconnection results matched. On a three-cell strip
the central road yields arrival at tick 3 and ordinary land at tick 6.
Water permits sight above its surface and prevents walking. A ridge at
eye level blocks both. Tests also cover ID and coordinate extremes,
frame changes, malformed alternatives and input order. No performance
or historical accuracy comparison was made.

# Reuse

Validate `Patch::references()` and `Patch::reserved()` before merging.
Pass the physical frame ID, selected evidence and duration to
`Patch::construct`. Add its anchors and links to the blueprint and
its barriers to the sight test. Use [mission scope](mission-scope.md)
to choose which reachable or explicitly required places need detail.
Review the [place binding](place-binding.md) when combining a patch
with measured points or an illustrative stage.

[^grid]: [GDAL coordinate conventions](https://gdal.org/en/stable/tutorials/geotransforms_tut.html).
[^travel]: [GRASS r.cost](https://grass.osgeo.org/grass-stable/manuals/r.cost.html).
[^climb]: [Recast walkableClimb](https://recastnav.com/structrcConfig.html).
[^sight]: [GRASS r.viewshed](https://grass.osgeo.org/grass-stable/manuals/r.viewshed.html).
