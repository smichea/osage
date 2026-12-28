---
type: Algorithm
title: Shared overcast sky for municipal Paris
description: Drive a second photographed sky, diffuse light, direct light and reflected sky samples from one regional cloud fraction.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/regional-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather]
sources:
  - id: clouds
    title: Kloofendal Overcast Puresky by Greg Zaal
    resource: https://polyhaven.com/a/kloofendal_overcast_puresky
  - id: sky
    title: Municipal panorama preparation
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_daylight.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:44:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [shower](passy-shower.md) can fall under a blue sky. Dimming
the light alone leaves a bright disc reflected in the street.

# Idea

Use the native kart world's second photograph[^clouds] with the
[municipal sky](../modules/paris-city-daylight.md). Seek the
[regional cloud fraction](paris-weather.md) independently of drops
and wetness. Retain the city's fixed light axis for cached shadows.

# Method

Verify both HDR sources against the manifest[^sky]. Box-filter the
overcast image to 1024 × 512 and encode x/(1+x) as sRGB. Load the
second image only on live visits with the overcast descriptor.
Share the same texture and weight across the dome, Seine, wet road,
upper panes, vehicle glazing and paint. Blend decoded linear colours.
Use the same UV gradients or subtract one from explicit daylight
mip levels to match the coarser overcast image.

Interpolate from the original clear colours to the detailed route's
rain palette. At full cover set hemisphere intensity to 1.45 and
direct intensity to 0.18. Repaint on cloud changes, even while the
street is dry. Invalidate the mirror when the fraction changes.

# Invariants

At zero cover use the exact clear sample. The dome owns both
bitmaps and textures. Replay and daylight-only inventories retain
their single panorama. Weather changes never load new geometry.

# Cost

27,978 additional verified bytes in the pilot. One mipmapped RGBA8
texture takes about 2.67 MiB. One extra sky lookup per affected
fragment during cloud, with no additional geometry.

# Failure modes

The light levels are illustrative. Display imagery loses absolute
radiance. Different cloud formations dissolve into each other and
the weak directional light still casts sharp shadows.

# Alternatives

The native approach estimates absolute overhead brightness and
changes exposure. Here the sky shares the existing display pipeline
and the passage camera retains control of adaptation.

# Oracle

The [cloud comparison](../oracles/paris-city-passy.md#cloud-cover)
checks clear recovery, intermediate brightness and reflected sky.

# Reuse

Recheck orientation, exposure and level offsets when changing either
image. Share one clock with the surface and shower.

[^clouds]: [Poly Haven Kloofendal Overcast](https://polyhaven.com/a/kloofendal_overcast_puresky).
[^sky]: [Panorama cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_daylight.py).
