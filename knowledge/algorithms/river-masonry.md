---
type: Algorithm
title: Continuous masonry on an open river bank
description: Sweep a coping over connected wall spans with a shared stone pattern and weathering at the river level.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/river-masonry.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, paris, rendering, geometry]
sources:
  - id: joins
    resource: https://angusj.com/clipper2/Docs/Units/Clipper.Offset/Classes/ClipperOffset/Properties/MiterLimit.htm
    title: Clipper2 miter limit
  - id: macro
    resource: https://terrain3d.readthedocs.io/en/1.1/api/class_terrain3dmaterial.html
    title: Terrain3D material variation
  - id: side
    resource: https://threejs.org/docs/pages/Material.html
    title: Three.js shadow side
generated: { by: "OpenAI/Codex", at: "2026-12-22T02:40:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The landmark and grass share a double-sided material with the
untextured wall. The grass index alternates with the wall index.
The shortest reach is 1.27 m and the terminal face has a different
winding. Attaching a stone tile to the shared material would affect
both grass and landmark.

# Idea

Keep the original positions on a grass-only clone. Replace the wall
faces with one separate swept profile. Carry one metric coordinate
along the bank, one down the section and a slow tint along the water.

# Method

Check the ordered 25 pairs of horizontal and vertical quads and the
end quad. Trace 27 points, starting at the first exposed turf edge.
Use an outward unit normal for each span. At an interior bend divide
the sum of neighbouring normals by its projection on the next one.
Limit the offset length to 3.2 times the requested distance[^joins].
Require a positive projected span at both extreme offsets. A linear
interpolation then preserves positive length at all intermediate
offsets. Stop on malformed or unexpectedly large inputs.

Sweep the bevelled lip and its recessed underside. The coping rises
90 mm and projects 310 mm. Close the ends. Keep the vertical wall
on the source line. Sample vertex colour at intervals up to 2.5 m
below the coping. A planar fan joins the coarse edge to these
samples. Add a slow tint and local runoff[^macro]. Vary the top
of the damp band with a corresponding UV adjustment so the joints
stay level. Derive water height from the transformed river origin.

Use one [limestone pyramid](surface-pyramid.md) per bank. Divide
the original vertex tint by the linear 1² colour before modulation.
For the light setting use average roughness. For full detail use
the second texture for height and roughness. Apply
[metric relief](surface-relief.md) with a 22 mm range for the
limestone recipe, including on the progressive path. The
`height-filter=paired` option selects [paired filtering](paired-height.md)
for heights and [the same footprint](paired-channels.md) for colour
and roughness on the detailed path. Other values keep native gradients.
The independent `stone-colour=varied` option applies the
[masonry colour hook](surface-masonry.md) to both profiles using the
same metric UVs. It preserves the slow tint, relief and waterline.
Pass the static wall and the bounds below for the
[projected cell test](projected-cell.md). An unresolved
reflection can drop the tint while the main view retains it.
When the main view needs detail every frame, the
[switching budget](material-switch.md) keeps the same shader
on small reflections of the wall.
Cast from the back faces[^side] to limit self-shadow on the lit face.

The optional [progressive path](surface-stream.md) bounds pieces
up to eight metres long. Include the coping and maximum allowed
miter in each radius. Request the maximum projected size from the
main and reflected views. On the first attachment refresh shadows
and reflection. On subsequent texture changes refresh the reflection
alone. The opaque shadow geometry stays fixed.

On the automatic detailed path, introduce the first map over six
updates, scaling height from zero to the recipe's full value.
Refresh the reflection for each change of height, even when the
map is unchanged. The light path and fixed presets keep immediate
entry.

The [surface budget](surface-budget.md) is 128 KiB for light colour
or 3 MiB for the detailed pair in this single-finish probe.
Request a base while the preset is active, including when the
original mesh is still on screen. After the hold interval in an
inactive preset, release both maps. Keep the untextured source
visible on return until the regenerated set is complete.

# Invariants

Grass retains the source positions and order for the bank tree
layout. The source index and shared material stay intact. One
worker serves all faces. Bind after completion only when active.
On exit abort pending work, detach the profile, restore the borrowed
geometry and dispose the owned resources.

# Cost

The graded fixture uses one extra draw per visible colour pass.
The profile has 4,362 triangles in place of 52 wall triangles.
Uniform subdivision used 9,372. The [oracle](../oracles/surface-budgets.md)
compares both against the same source.

# Failure modes

The adapter assumes metre units and a level, upright bank and
water plane. The topology check is specific to the cooked bank.
Centreline UVs stretch slightly at the outside of a projecting bend.
The lip, runoff and wet tint are illustrative. No elevation survey
or simulation of water absorption is implied.

# Alternatives

[Island stone](cygnes-stone.md) follows a closed loop, rounds the
number of blocks per span and rejects short edges. Terrain3D's
large-scale tint avoids the discontinuity that rotating structured
courses would introduce. A detailed comparison is recorded in
[D-1040](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1040--control-masonry-self-shadow-and-long-repeats-separately).

# Oracle

[Surface budgets](../oracles/surface-budgets.md) checks CPU geometry,
worker cleanup, both fixed presets, progressive detail and restoration.

# Reuse

For a different open bank replace the topology reader. Recheck
outward winding, metric scale, water datum, bends and open ends.

[^joins]: [Clipper2 miter limit](https://angusj.com/clipper2/Docs/Units/Clipper.Offset/Classes/ClipperOffset/Properties/MiterLimit.htm).
[^macro]: [Terrain3D material](https://terrain3d.readthedocs.io/en/1.1/api/class_terrain3dmaterial.html).
[^side]: [Three.js Material](https://threejs.org/docs/pages/Material.html).
