---
type: Algorithm
title: Interior mapping for Passy shop windows
description: Project a display, a pendant and shelves at separate depths behind recessed glazing.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering]
sources:
  - id: mapping
    title: Joost van Dongen, Interior Mapping, CGI 2008
    resource: https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf
  - id: godot
    title: Interior Mapping Shader
    resource: https://godotshaders.com/shader/interior-mapping-shader/
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:03:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fixed picture on a shop window puts the display and the back wall
at the same apparent depth during a walk.

# Idea

Use the room intersection and furniture plane idea[^mapping] with
metric coordinates from the [Passy cook](../modules/grenelle-passy-blocks.md#shop-window-comparison).
A second plane lets a pendant move independently of the books.

# Method

For the municipal daylight view, `cityShopFinish` expands each
indexed triangle pair back into four corners before computing face
normals. Subtract the published visit height locally and restore it
on the mesh. This lets the same pane selector and shader operate
on the streamed palette. The [Passy check](../oracles/paris-city-passy.md)
measures the extra buffers and label texture. For this municipal
path, reject non-byte palette colours before converting to normalised
RGB8. Upload just the coverage of the signs in a red texture with
the same vertical flip and trilinear minification. The detailed
weather view keeps the canvas and reads alpha.

Select ground glass by palette, height and the sloped awning after
two trim faces. Store horizontal distance from centre and height from
sill in millimetres. A positive integer identifies the shop. Round it
after interpolation so a colour choice stays constant across a cover.

Resolve the incident view vector along the pane axes and inward normal.
Divide the two lateral components by inward speed. At depth d the hit
is the entry point plus d times these slopes. Stop at the first side,
ceiling, floor or rear wall (2.65 m). Draw a display at 42 cm and
a light at 94 cm where visible. Tint at grazing angles and fade to
the original pane between 35 and 100 mm per pixel.

## Ground frontage

Use negative identifiers for the sill, the four masonry strips around each
opening, the door, the slope and the hanging part of the awning.
The first door fixes the horizontal origin for a whole lot. Quantise
distances from that origin once per vertex. A 94 by 40 cm block grid
shifts by half a block every other course. Filter the joint width
using screen derivatives. In door coordinates, distances to the
outer frame, middle rail and centre line define the inset panels.

Centre both fabric panels on the same axis. In stripe periods, the
integral of the cream mask up to x is floor(x) times 0.38 plus
min(fract(x), 0.38). Subtract values at the edges of a pixel and
divide by its width. This keeps the average coverage as the cloth
recedes. The [comparison](../modules/grenelle-passy-blocks.md#ground-frontage-comparison)
covers the procedural references. A canvas holds four labels for
successive sections of the bookshop. Sample its alpha with explicit
gradients on the hanging panel.

## After hours

The detailed view offers two late-night presets. Replace each positive
shop identifier's interior with a rolled metal shutter. Use the same
integrated stripe coverage as the awning along the vertical axis,
with 76 mm pitch, a 10.5 percent joint and a 9 percent folded lip.
Keep this filtered surface even when the room detail would fade away.
Suppress the night palette's emission on the pane before shading the
metal. Doors and upstairs windows keep their original finish.

One shared control also gates the [diffuse light](passy-shop-light.md)
and [reflected image](passy-shop-mirror.md) on the avenue and frontage.
Leave both diagnostic switches independent so the [closing test](../oracles/grenelle-route-geometry.md#passy-shop-windows)
can check for residual light. The preset applies to all bookshops.
The [simulated day](passy-hours.md) can also close the shutters
independently of the regional shower.

# Invariants

Keep the existing opaque depth and frame occlusion. The municipal
[upper floors](passy-upper-floors.md) use the negative range below
−19. Other unrelated faces have identifier zero. Release the sign texture and attribute on teardown.

# Cost

Six bytes per vertex across the block batch, 217,992 bytes here.
The detailed view uses one shared 512 × 256 RGBA canvas texture
(512 KiB before mipmaps) for the labels. The municipal daytime
version retains 128 KiB for the same coverage. No extra draw. All block fragments pay for the footprint
and branch. The interior adds arithmetic on visible close panes.

# Failure modes

The selector assumes disjoint ordered quads and upright unit scale.
A recook can invalidate the layout. Thin details can alias. Shelves
repeat and the rooms cannot be entered. A separate [diffuse light map](passy-shop-light.md) treats each window as an area source.
Signed millimetres limit the lot length to 32.767 m. The doors are
decorative. Browser serif fonts differ across systems.

# Alternatives

A cube map[^godot] can supply wall detail but needs an extra layer
to place the display ahead of the shelves. The flat control sets both
slopes to zero and preserves the same procedural artwork.

# Oracle

[Walk past the first awning](../oracles/grenelle-route-geometry.md#passy-shop-windows)
and compare the light centre with its projection from world space.

# Reuse

[Passy weather](../modules/grenelle-passy-weather.md) installs the
shader once per material in the optional street bundle.

[^mapping]: [Interior Mapping](https://www.proun-game.com/Oogst3D/CODING/InteriorMapping/InteriorMapping.pdf).
[^godot]: [Godot shader](https://godotshaders.com/shader/interior-mapping-shader/).
