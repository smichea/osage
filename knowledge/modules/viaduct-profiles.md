---
type: Module
title: Viaduct columns and transverse beams
description: Fit repeated fluted columns and a graded steel structure to the static bridge while preserving its original support scene.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/viaduct-profiles.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, geometry, lod, lighting]
sources:
  - id: photo
    title: Steven Penton, 2019, study photograph and licence
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/bridge-road.jpg.license
  - id: fixture
    title: Metric fixture, original box placements
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/make_sector.py
  - id: oracle
    title: Graded bridge comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-profiles.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T14:53:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Inspect the outline of a support at pedestrian height under
[fixed sunlight](grenelle-daylight.md). A photograph[^photo] informs
the flared shoe, the narrow ribs and the curved bearing at the top.

# Concepts

The cooked fixture[^fixture] stores two parapets followed by 39
pairs of uprights and braces. The active index can omit complete
frames. The rail deck has a separate elevation profile with ten
segments. The contact scene remains independent.

# Architecture

Preserve the indexed parapets. Derive a horizontal frame from each
surviving upright and scale its height from the centres of its end
faces. Sweep four mirrored faces along a changing section. Smooth
each strip vertically and retain hard edges across adjacent strips.
Use one material with per-vertex colours for stone and painted metal.

The [view selection](../algorithms/instance-detail.md) uses 3,812,
1,124 and 244 triangles per placement. The middle level drops rivets
and some curvature samples. The last merges the narrow ribs into
one strip per side and simplifies the plinth. Keep the same shoulder
curve and all three transverse collars as the middle level.
Use 14 mm and 52 mm to estimate when these details become small.
The shadow always uses the middle geometry. The separate beam batch
follows the actual rail elevation at every seam and joins adjacent
stations. One beam can span multiple changes of grade.

The [sky calculation](../algorithms/sky-visibility.md) gets independent
snapshots of the parapets, beams and 200-triangle column envelopes.
Retain the base recesses. Multiply every placement by the iron
mesh's world matrix and mark the resulting transform for update
before extracting triangles. Keep it independent of visible detail.
For each retained upright, pass the first vertex of each strip
around the base to the same worker. These twenty corners describe
the recessed solid between its bottom and the start of the bevel.
Use the snapshot transform for the world XZ loop and both elevations.
Omit it if that transform tilts the horizontal rings, skews the
vertical axis, collapses the footprint or reverses up. The worker
uses the loop for hidden contact samples only. Neither the submitted
triangles nor the collision scene depends on this information.

# Interfaces

Use `bridge-profiles=light` or `bridge-profiles=full` with
`condition=sun` or `condition=sunset`. The two settings allow 1.15
and 1.0 pixels respectively. Both use distance to the sphere. The
light setting also accounts for average horizontal magnification.
The viewport controls the projected size. The independent
`sky-visibility` parameter enables sky shading.

The optional `surface-light=gloss`, `paint` or `all` trial
adds a normalised byte attribute to the displayed profiles and
beams. Each triangle has one constant [gloss](../algorithms/sky-gloss.md)
weight shared with [paint grain](../algorithms/paint-grain.md).
Stone has zero, paint one. Both the batched and fixed paths use
the same material. The shadow envelope is unchanged. For the
two roof variants, transform all eleven centre stations and
the 3.8 m half-width into world metres. Keep the constant
estimate under tilt, horizontal shear or unequal XZ scale.

With the optional [timed motion path](grenelle-detail-view.md),
use [pose retention](../algorithms/pose-retention.md) for the
columns. Each camera keeps one equivalent distance per placement.
With a fixed canvas resolver and `walk-detail=stepped`, the
profiles also use pose retention. In that case `columnDensity`
selects the same projection as the batch and shares a 1.15
step across passes of the main view. A change of physical
display dimensions clears the step for that camera while
keeping all placement histories. The mirror reads its own
grid. Visits without either option keep ordinary level history.
The levels, pixel budgets and shadow geometry stay unchanged.

# Invariants

Reject incomplete frames and unsupported geometry. Leave the source
indices untouched. Switching presets restores the original iron
and hides both batches. Release private geometries, the batch and
the shared paint on visit disposal. Preserve the existing contact
and navigation data.

# Knowledge

The [first comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#graded-viaduct-profiles-d-1031)
used 316 triangles for the most distant columns. Repeat the five
views with a fixed light reference[^oracle] and run the
[motion check](../oracles/viaduct-motion.md) on the current profiles.
For fixed geometry at three sizes use the [output grid
comparison](../oracles/viaduct-motion.md#output-grids). Both
trials check the [clearance](../algorithms/surface-clearance.md)
of the loaded road and bank before capturing the bridge.
Unit tests include omitted frames, a rotated parent, collar positions,
a disabled multi-draw extension and resource release.

# Reuse

Use the selection helper with any static repeated model. Adapt
`columnLayout` and `bridgeSoffit` together for another source layout.

# Limits

The profiles are illustrative. No survey establishes the exact
sections, colour, fastenings or ageing. The wider shoe has no new
collision volume. The lighting envelope omits small steps and the
shadow can differ from fine geometry at a grazing angle.

[^photo]: Existing local reference, CC BY 2.0.
[^fixture]: Placement and dimensions precede the grade warp.
[^oracle]: Capture direct colour, the mirror, depth workload and sky input.
