---
type: Algorithm
title: Cygnes bark
description: Project a periodic grain on baked wood without changing the leaf colour.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: planes
    resource: https://github.com/mrdoob/three.js/blob/r187/src/nodes/utils/TriplanarTextures.js
    title: Three.js triplanar textures
generated: { by: "OpenAI/Codex", at: "2026-12-18T07:47:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Wood and leaves share one material on the island. The baked model lacks texture coordinates.

# Idea

Combine triplanar projection[^planes] with the [verge](cygnes-verge.md) noise technique. Sample a periodic tile in world metres so the eight fixed trees show different parts of the pattern.

# Method

Warp the horizontal coordinate of two elongated noise bands. Darken narrow contours and mix in broader pale patches. Wrap integer lattice coordinates before interpolation. Weight the three samples by the fourth power of the world normal components, normalised to sum to one. Multiply the baked wood colour and fade back to the original between 10 and 25 metres.

# Invariants

Every triangle must be entirely wood (red at least green) or foliage. Tree transforms have uniform scale. Clone each shared material once and release the variants and tile on teardown.

# Cost

One 256 square RGBA8 tile with mip levels takes 349,524 bytes. Three filtered reads per wood fragment and two extra varying vectors. The distant grove uses a separate shader.

# Failure modes

Rebaking the model can invalidate the mask. Grain stays vertical even on slanted branches. The colour adds no silhouette or relief.

# Alternatives

[Rock projection](../techniques/ground-variation.md) also handles surfaces without UVs. A unique authored unwrap would allow the grain to follow branches.

# Oracle

See the [wood and foliage checks](../oracles/grenelle-route-geometry.md#cygnes-bark).

# Reuse

Restrict this material to the fixed island trees. Moving vegetation needs an object space projection.

[^planes]: [Three.js r187 triplanar textures](https://github.com/mrdoob/three.js/blob/r187/src/nodes/utils/TriplanarTextures.js).
