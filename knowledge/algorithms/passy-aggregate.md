---
type: Algorithm
title: Aggregate and crossing wear on streamed Passy asphalt
description: Share the bridge colour texture with the avenue and modulate the same substrate beneath paint and rain.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, materials]
sources:
  - id: asphalt
    resource: https://polyhaven.com/a/asphalt_02
    title: Rob Tuytel, Asphalt 02
  - id: bridge
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-finish.mjs
    title: Municipal bridge finish
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:18:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

When rain ends, a uniform asphalt colour leaves no aggregate at
walking distance. The white stripes conceal the substrate entirely.
The [municipal bridge](../modules/paris-city-finish.md) already
decodes verified CC0 asphalt[^asphalt] in equipped inventories.

# Idea

Use the colour texture[^bridge] as a relative brightness field on
the existing street material. Apply it before the [water film](passy-avenue-film.md).
Use the same world coordinates on each side of a marking.

# Method

Sample sRGB colour in world X and negative Z with a four metre
period and explicit derivatives. Convert the linear sample to
luminance, divide by the calibrated 0.112 reference, subtract one
and limit the result to −0.8 through 1.3. Add a low-frequency
variation from the grain. Without asphalt, use three signed
channels of the existing two-scale grain. Give the exposed road
69% of this contrast. Reduce the contrast under paint and expose
dark features through a smooth wear threshold. Keep the deck
height, colour tags and normal checks from the wet road mask.

# Invariants

The serial atlas pump owns a colour pool per live inventory. Verify
the digest, byte length and 1024-square dimensions before publication.
A page acquires a reference before using the texture and releases
it on failure or eviction. The last release disposes the texture
and closes its bitmap. Account shared storage once per atlas
even when both pages are present. Normal and roughness maps remain
private to the bridge.

# Cost

One extra colour sample on equipped road fragments and two grain
samples on dry fragments. No extra geometry or draws. The base
colour is 4 MiB before mipmaps. A cold D-789 request costs 424,108
bytes. A resident colour requires no new request or decode.

# Failure modes

The four metre pattern repeats. The fallback lacks photographic
cracks. A dark texel can represent a stain as well as a crack.
The scalar modulation does not reproduce the detailed surface normals.
Concurrent page loading would require sharing an in-flight decode.

# Alternatives

The [full road material](../modules/grenelle-road-finish.md) adds
normal and roughness maps with a different lighting response.
Using only the film grain avoids extra assets on small inventories.

# Oracle

The [dry road comparison](../oracles/paris-city-passy.md#dry-aggregate)
checks the two finishes, the independent mask, wet recovery, shared
storage and cancellation.

# Reuse

Recalibrate brightness for a different source. Never share a pool
between inventory revisions.

[^asphalt]: [Poly Haven Asphalt 02](https://polyhaven.com/a/asphalt_02).
[^bridge]: [Municipal texture loader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-finish.mjs).
