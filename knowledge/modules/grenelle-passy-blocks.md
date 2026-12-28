---
type: Module
title: Illustrative Passy blocks
description: Fit recessed windows and pitched roofs along a mapped street.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, buildings, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:03:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Explore the street scale of the [Passy avenue](grenelle-passy.md)
without attributing invented buildings to the map provider.

# Concepts

The [comparison](../oracles/grenelle-route-geometry.md#passy-frontage-trial-2026-12-17)
uses the [Grenelle kit](grenelle-frontages.md) as a baseline for splitting
walls into bays. A new wall can have actual openings and recessed panes.

# Architecture

Offset each road segment by eight metres towards land. Trim both ends,
leaving additional room where Rue des Eaux meets the avenue. Divide the
remaining frontage into roughly 21 m lots. Each local frame runs along
the street, up and towards the river. Fill the space around each opening
with four wall strips. Join the four edges to the inset glass. Rotate
the same construction through a quarter turn on the two corner returns.
Vary the number of storeys and finishes by lot. Join three shrinking
rectangles for the two roof pitches. Add dormers, awnings, railings
and a strip of pavement up to the doors.

# Interfaces

The [combined S6 build](grenelle-riverbank.md) runs `junction` after
adding the visual island. Its Passy street has the same twelve lots.
It keeps the S6 grid and omits the experimental island ramp.

Run passy_blocks.py with the dense avenue manifest and an output path.
Check both manifests with check-passy.py --blocks. Select browser
mode blocks for four matched views and a close view of the junction.

# Invariants

Keep the original scene geometry, route and support. Use one opaque
batch. Keep the corner lots clear of the junction. Record local endpoints
and pane indices for the avenue elevations with no mapped building IDs.

# Knowledge

The [results](../oracles/grenelle-route-geometry.md#passy-frontage-results)
measure depth on the avenue and cost across the entire batch.

# Reuse

Require adequate space behind the street for 14 m deep shells.
Recheck clearances at every new bend and junction.

# Limits

The archive has no local building footprints for these lots. All shells,
materials and uses are illustrative. Glass stays opaque even with [simulated shops](../algorithms/passy-shops.md)
and [municipal upper floors](../algorithms/passy-upper-floors.md). There are no walkable interiors,
traffic or physical supports in the visual control. The [street walk](grenelle-passy-access.md) adds supports and façade barriers. The [junction option](grenelle-passy.md#rue-des-eaux-option) fills the gap at Rue des Eaux.

## Shop window comparison

Reviewed 2026-12-17. [Van Dongen, Interior Mapping, CGI 2008](https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf)
intersects walls and a separate furniture plane. The [MIT Godot
shader](https://godotshaders.com/shader/interior-mapping-shader/)
uses a cube map for the room. A single cube map would require a
new asset and would attach the front display to the walls. The
D-362 flat panes have no internal motion. For this fixed street
compare an analytic room and separate foreground display in metres
with the same objects painted on the pane. Keep the existing frame,
awning and door geometry. Aim for less than two pixels of error on
a projected pendant during a lateral walk, with no extra draws or
download. Check door and pavement controls, an oblique view, the
night pass and teardown. This measures geometric parallax against a
flat control, without a speed claim against either external example.

## Ground frontage comparison

Reviewed 2026-12-17 before the frontage trial. The [Blender brick
node](https://docs.blender.org/manual/en/3.6/modeling/geometry_nodes/texture/brick.html)
offsets rows and varies mortar width. The [GLSL stripe example](https://www.yaldex.com/open-gl/ch17lev1sec4.html)
uses fragment derivatives to filter periodic contrast. Compare D-363
flat surrounds with metric masonry courses, framed doors and a striped
awning. Align the stripe phase across the folded cloth and filter towards
its mean at distance. Use the same signed short attribute and no extra
draw. Check phase against projected positions on both faces, image
changes in a door and stone crop, unchanged paving and the D-363
pendant test. These are geometric comparisons against the local baseline.
