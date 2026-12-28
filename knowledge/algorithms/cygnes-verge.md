---
type: Algorithm
title: Cygnes planted verge
description: Vary the island cap near the bridge and place short grass between paving and river.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: roadside
    resource: https://github.com/smichea/osage/blob/main/worlds/kart/components/roadside/src/lib.rs
    title: Osage kart roadside placement
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:16:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A flat green island cap meets the access walls and detailed tree trunks without local scale or soil variation.

# Idea

Adapt seeded roadside exclusion[^roadside] to the mapped cap. Use the same distribution for ground colour and opaque grass density.

# Method

Place a 32 by 64 m rectangle along the sloping path axis. Project cap vertices into this frame and leave the remaining vertices on a neutral corner of the texture. Blend three scales of bilinear value noise and texel grain. Reduce green near the eight detailed trunks. Fade modulation across the outer three metres.

Try one candidate per texel with a higher acceptance rate near the landing. Test the centre and four 9 cm offsets against projected triangles. Require island cap coverage and reject path or wall coverage. Scatter four outward blades of varied heights per survivor in one mesh. Give their tips lighter colours and lift their dark sides with a small constant emissive term. Keep the layer across all weather presets. Under direct sun, clone the ground geometry and material for the moving grove and reuse the same verge map.

# Invariants

Keep the original island positions, shadow side on the active cap and all collision data. Restore original geometry and remove blades on disposal. The pinned meshes share the same local coordinates.

# Cost

One extra main draw. The RGBA8 tile has 524,288 texels and 2,796,204 bytes with mipmaps. The 31,724 unindexed triangles use 3,426,192 bytes of position, normal and colour arrays. Generation is synchronous when the island visual loads. The dynamic grove keeps an additional ground geometry copy after the first direct sun selection.

# Failure modes

The 9 cm tests approximate clearance. They cannot certify continuous boundaries on arbitrary outlines. Sampling assumes the pinned GLB, triangle order and identity transforms. No wind, seasonal response or physical interaction. Distant grass is not streamed.

# Alternatives

A texture alone cannot break the silhouette. The kart's full plant models increase geometry and require separate clearance.

# Oracle

The [verge trial](../oracles/grenelle-route-geometry.md#planted-verge-trial-2026-12-17) compares every blade vertex with the island and barriers and isolates pixel coverage. The [retaining wall check](../oracles/grenelle-route-geometry.md#island-retaining-wall) also excludes projected grass triangles from the full footprint of the stone rim.

# Reuse

Only the [access variant](../modules/grenelle-cygnes-access.md) with eight detailed trees is eligible. Rebuild the projection from authored data for another island.

[^roadside]: Osage [roadside placement](https://github.com/smichea/osage/blob/main/worlds/kart/components/roadside/src/lib.rs).

## Weather comparison

The first combined weather cycle retained stone detail under rain
but lost the entire verge when leaving sunlight. Compare keeping
the same static grass and ground map across all presets with those
sun-only controls. Keep the dynamic grove index and shader isolated
so selecting high sun once cannot change the plain day view.
