---
type: Algorithm
title: Rain cover for Grenelle paving
description: Compare paving elevation against the first surface reached along the shower direction.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather]
sources:
  - id: shelter
    title: QuickRender3D environment and rain shelter
    resource: https://quickrender3d-2dfe6b.gitlab.io/environment/
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:20:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single wet material over the whole floor leaves the covered passage
as dark and glossy as the open courtyard. Rain already stops at its roof.

# Idea

An overhead depth map can separate sheltered and exposed surfaces[^shelter].
Reuse the static triangle traversal for the existing rain columns.
A fixed world grid keeps exposure independent of camera movement.

# Method

Use a downward speed of 6.4 m/s in wind. Divide the horizontal wind
at the first maximum of rain rate by that speed to get slope S. In
the current shower all rainy frames have that wind. Keep the same
projection during drying. Manual rain uses S = 0.

Transform XZ to XZ + Y times S for every vertex, camera query and
receiver. The transformed XZ is constant along a falling trajectory.
Subtract Y times S when emitting both streak endpoints and the impact
centre. Recover the splash tangent by undoing the shear in the projected
triangle determinant. Vertical walls stop drops but receive no rings.

Bound the road, quay and courtyard floor meshes in projected XZ.
Build a separate grid for the Passy avenue and the adjoining strip
on the building batch. Both grids receive the same projected faces. Add two
cells on each side. Start with 20 cm cells and increase their size if
either dimension would exceed 1536 texels. For each nondegenerate projected
triangle, evaluate barycentric heights at covered texel centres and
retain the maximum. Use one byte per cell at 5 cm increments, coarsened
as needed to cover the receiver height range plus one metre. Zero
represents empty space and high roofs saturate above all receivers.

For each fragment compare its world height plus 25 cm with each of
four neighbouring samples. Bilinearly blend the comparison results.
This interpolates coverage across the edge without averaging a roof
height with the ground. Mix the base tint and roughness before sampling
the existing material maps.

# Invariants

Reuse the drop surfaces. A rain-first visit rebuilds after visual
admission. Dry materials remain unchanged. Night rain uses the same
map. Abort disposes it. No collision or network data changes.

# Cost

One static CPU raster per bank and projection, at most 2.25 MiB per grid
plus a CPU copy. Four nearest samples per wet paving fragment.
No additional draw.

# Failure modes

Thin shelter may fall between samples. Very steep surfaces can shadow
themselves. A single peak direction cannot represent gusts,
multiple showers from different directions, turbulence in narrow courts,
moving occluders, drainage or spatial wetness history. A common fall
speed for wind makes the pattern repeat sooner than in calm weather. The mask
covers the road, quay, courtyard, Passy street and island receivers.
The [stone rim](cygnes-stone.md) shares the island grid with the path
and access walls. Only contact surfaces and the existing rain catch
geometry block drops, so the lip cannot shelter the wall below. Passy
lamp highlights also use the exposure weight.

# Alternatives

A camera-relative depth pass can include moving objects but needs
updates. A binary ground mask cannot tell stacked levels apart.

# Oracle

The [passage trial](../oracles/grenelle-route-geometry.md#rain-cover-in-the-passage)
compares both receivers with separate dry and wet controls.

# Reuse

Use with [Passy precipitation](../modules/grenelle-passy-weather.md)
and [mapped asphalt](../modules/grenelle-road-finish.md).

[^shelter]: [QuickRender3D rain shelter](https://quickrender3d-2dfe6b.gitlab.io/environment/).

In [regional weather](paris-weather.md), sheltered samples keep their
dry material while the exposed surface follows the world curve.

## Directional rain trial

Reviewed 2026-12-17. QuickRender3D's shelter example[^shelter] and
[Three.js directional shadows](https://threejs.org/docs/pages/DirectionalLightShadow.html)
(three 0.187.0, DirectionalLightShadow.js) suggest comparing frontmost
depth along parallel rays. A conventional orthographic light pass can
follow moving blockers, but the CPU splash queries would need a second
representation or readback. D-358 keeps both queries vertical and tilts
only the short streak. A 6.4 m roof in a 1.5 m/s crosswind with 6.4 m/s
downward speed should shift shelter by 1.5 m, versus zero in D-358.

Test one static projection along the peak rain vector against that
analytic edge. Target error below one 20 cm texel, continuous horizontal
travel between ticks and no splash on a vertical wall. Keep the 529
columns, one byte per texel, four comparisons and exact replay during
drying. Compare the same synthetic roof with vertical rain, then replay
the existing passage camera. This tests geometry against D-358 and is
not a performance comparison with the external implementations.

## Avenue comparison

Reviewed 2026-12-17 against the directional rain trial above and the
[Passy highlights](../oracles/grenelle-route-geometry.md#wet-passy-highlights-results)
in three 0.187.0. The street uses one batch for pavement and fixtures.
Its wet shader applies the same tint everywhere and evaluates GGX
even where the drop query finds shelter. Reuse D-359's four depth
comparisons and filter the extra specular term by exposure. A dedicated
street grid preserves the passage resolution and isolates the far bank
at the cost of one additional single-channel map. Reuse it for both
rain presets. Compare against identical views with a controlled roof,
dry material and unobstructed rain. Aim for dry pixels under the roof,
unchanged wet highlights outside and unchanged draws. Require the
existing Grenelle passage replay to remain identical. See the
[street and awning results](../oracles/grenelle-route-geometry.md#passy-rain-cover).
