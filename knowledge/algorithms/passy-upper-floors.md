---
type: Algorithm
title: Upper windows and masonry on the streamed Passy blocks
description: Reuse the shop coordinate buffer for filtered masonry, curtain parallax and daylight glass.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, buildings]
sources:
  - id: mapping
    title: Joost van Dongen, Interior Mapping, CGI 2008
    resource: https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf
  - id: godot
    title: Interior Mapping Shader
    resource: https://godotshaders.com/shader/interior-mapping-shader/
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:03:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Above the [bookshops](passy-shops.md), the recessed windows share
four flat colours. A short lateral walk changes the visible trim but
shows no depth inside the openings.

# Idea

Use the room and foreground separation of interior mapping[^mapping].
The authored glass and its four wall strips supply the coordinate
frame. Preserve the actual recess, mullions and ironwork.

# Method

Look for upper glass in the [authored sequence](../modules/grenelle-passy-blocks.md).
Match the 3.2 m storey and 2.72 m head with a sill at 0.24, 0.69 or
0.70 m. Write signed millimetres from the window axis and storey base
into the shop attribute. Give each pane a negative identifier starting
at −20. For the walls encode the half width after a bias of 2000,
or 4000 for a balcony. Use that width for the pale surround and
shadows near the ledge. Alternate 0.4 m courses by half a stone.
Filter the joints with screen derivatives.

Intersect the local view slope with a 3.5 × 3.1 × 3.6 m room.
Use a separate fabric plane 0.22 m behind the pane. Vary opening,
tint and warmth deterministically by pane. Blend the reflected
daylight dome or flat sky with Schlick weight and suppress the sky
below the horizon. Return to the authored colour for footprints
above 0.24 m per pixel.

# Invariants

Only the municipal material opts in. Keep shop identifiers, sign
mipmaps, closing controls, all trim and the street film independent.
The signed coordinate buffer belongs to the existing shop finish.

# Cost

One linear pass over the expanded building quads. No extra vertex
attributes, textures or draws. Glass adds room plane intersections,
fabric shading and at most one borrowed panorama sample per fragment.
Walls evaluate the filtered distances. See the [timed control](../oracles/paris-city-passy.md#upper-floors).

# Failure modes

The interiors lack furnishings and physical lights. The shadow bands
do not follow the sun. Corner returns approximate a 0.70 m sill by
0.69 m on the wall. Street reflections still use simplified front
planes. Identifiers depend on the authored order.

# Alternatives

A cube map[^godot] could depict furnished rooms. It would require
new content and a separate layer for the curtains to move independently.

# Oracle

The [upper floor trial](../oracles/paris-city-passy.md#upper-floors)
aligns glass under two eye positions and compares flat and deep rooms.
It also renders the original shop material and tests the live batch.

# Reuse

Before changing the cook, validate pane colours, face order and height
datum. Reserve the range from −20 through −1999 for glazing.

[^mapping]: [Van Dongen, Interior Mapping](https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf).
[^godot]: [MIT Godot interior shader](https://godotshaders.com/shader/interior-mapping-shader/).
