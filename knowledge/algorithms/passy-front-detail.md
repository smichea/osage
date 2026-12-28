---
type: Algorithm
title: Reflected shops and projecting Passy balconies
description: Resolve slabs, railings and recessed rooms along the nearest municipal reflection ray.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, reflection, rendering]
sources:
  - id: blocks
    title: Authored Passy panels and projecting balconies
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py
  - id: rooms
    title: Direct display and apartment mapping
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:06:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A flat [lit front](passy-front-light.md) omits retail displays
and the dark railings that break up reflected apartment windows.

# Idea

Project the [nearest rectangle hit](passy-front-reflections.md)
back toward the observer to test protrusions[^blocks]. Continue
through visible openings using the direct room functions[^rooms]
as in the [detailed shop mirror](passy-shop-mirror.md).

# Method

Use the tangent, vertical and inward components of the ray. At
outward depth z subtract z times its local slope from the wall
hit. Clip against two 75 cm deep slabs at the second and last
upper floors. Check horizontal rails 71 cm out and eight posts
per bay at 70 cm. Keep the greatest eligible depth before the
ray origin. Shorten the vehicle occlusion distance to that hit.

For each shop, test the vertical hem 88 cm from the wall between
2.20 and 2.38 m above the base. For the slope intersect the same
ray with height 2.83 − z × 0.45 / 0.88. Resolve the bay at each
candidate depth, skip the door, clip to the opening width and
retain the nearest projection. Orient the cloth normal towards the
observer. Reuse the direct [stripe and sign filter](passy-shops.md)
with the borrowed red mask and preserve the section number across
each row. Use the same stone courses as the direct mesh around
the opening.

For openings, check the wall and the entry 18 cm behind it.
Check bars at 11 and 12 cm. Reuse the shelf, lamp and curtain
functions for unblocked rays. In the page scan, save the first
display index minus one and first upper pane identifier after
the ground row for each lot. Return walls can carry additional
windows before the main frontage. Advance the identifiers by
column and storey. Approximate the second reflection in an upper
pane with the existing sky lookup.

# Invariants

A door is not a display. Retain the plain wall for incomplete lot
sets. A dry road skips the entire reflection. Both receivers must
bind the indices from the same streamed page as the rectangles.

# Cost

96 additional page bytes and a 96-byte uniform array per receiver.
Two slab and rail tests plus two awning planes per eligible hit.
A visible hem adds one filtered mask sample. Clear the borrowed
texture binding when the page leaves. Evaluate at most one
interior. No new draw or texture.

# Failure modes

A balcony outside the silhouette of the selected lot can be missed.
The proxy omits secondary trim, most shutters
and detailed shade in the reveals. Narrow posts can alias at distance.
The room footprint varies with distance and ignores anisotropy.

# Alternatives

A mirrored scene view would include geometry across lot boundaries
at the cost of an additional render. D-795's original flat upper
windows missed the error target on four balcony crops.

# Oracle

Compare [incoming radiance on the same rays](../oracles/paris-city-passy.md#reflected-displays-and-balconies)
at three lots and two offsets.

# Reuse

Recheck dimensions, floor indices and tag order after changing the
building cook. The lighting assumes the municipal sun and hemisphere.

[^blocks]: [Passy blocks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py).
[^rooms]: [Passy shops](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js).
