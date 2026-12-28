---
type: Algorithm
title: Paris landmark night lighting
description: Approximate the detailed Eiffel illumination on the indexed city mesh without a second UV channel.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: detailed
    title: Detailed visit emission lookup
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/eiffel-night.mjs
  - id: survey
    title: Bridge comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-survey.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:32:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [streamed tower](paris-landmark-stream.md) merges corners shared by
faces with different orientations. The [detailed visit](../modules/grenelle-eiffel.md)
uses these orientations to illuminate members at night.[^detailed]

# Idea

Recover a face normal from screen derivatives of the interpolated local
position. Evaluate the wash directly on each fragment.

# Method

Project the local light direction (0.8, 0, −0.6) into the pilot frame.
Take the absolute dot product with the face normal to light both sides.
Use the red palette byte to distinguish members. Add 165 m to the centred
height and measure distance to the nearest deck at 57, 115 or 276 m.
Apply the detailed wash, deck highlights and mast attenuation above
300 m to the 5% ambient control.

# Invariants

Only the tower switches materials. A failed move retains the active pair.
Eviction releases owned materials and the next arrival inherits the mode.
Daylight restores the original material and exact image.

# Cost

One tower draw in either mode, no additional page reads or geometry
buffers. The detailed lookup requires 49,184 coordinate bytes and
32,768 texture bytes. The analytic shader instead adds compilation,
a varying and per-fragment operations including cosine and exponentials.
GPU time and driver memory remain unmeasured.

# Failure modes

The axis, palette, height and decks depend on the pilot model. The shader
depends on Three.js WebGL chunks. This isolated comparison leaves the
surroundings unchanged and cannot qualify city lighting or the dusk route.

# Alternatives

Uniform amber gives high contrast but removes most variation. The detailed
lookup preserves variation with split corners and texture filtering.

# Oracle

Run the [survey control](paris-survey-stream.md) with the landmark.
From station zero at 37.3 m IGN69, select pixels whose red channel changes
by at least 20 levels between uniform and hidden. Compare display luma
against the hidden frame at 160 × 160.[^survey]

| Treatment | Mean absolute contrast | Luma standard deviation |
| --- | ---: | ---: |
| Ambient | 21.65 | 6.18 |
| Uniform amber | 103.82 | 1.53 |
| Analytic | 102.55 | 29.15 |
| Detailed lookup | 101.90 | 28.53 |

SwiftShader found 717 pixels, zero saturated reds and no detected leaks.
Mean absolute luma error against the lookup was 2.51 levels on a 255 scale.
The regression limit of five levels follows this measurement. D-560 also
requires 25 levels above ambient contrast, ten above uniform spread and
less than one percent saturated reds.

# Reuse

Call setLandmarkNight with a boolean on the skyline, survey or atlas.
The caller selects the time of day.

[^detailed]: The detailed visit allocates its lookup on first night use.
[^survey]: The test alone expands streamed triangles and applies the original corner lookup with identical camera, ambient and depth settings.
