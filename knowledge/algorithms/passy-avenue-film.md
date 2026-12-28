---
type: Algorithm
title: Water film on the streamed Passy avenue
description: Vary asphalt and crossing stripe absorption and reflect the visible fronts and sky with regional wetness.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather]
sources:
  - id: reflection
    title: PBRT 4e, Specular Reflection and Transmission
    resource: https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:00:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a shower the regional queue loses grip while the streamed
daylight road retains its dry appearance. The street page shares
one material across traffic lights, kerbs, asphalt and paint.

# Idea

Reflect the view ray at an uneven water film[^reflection] using the
[existing facade proxy](passy-front-reflections.md) and borrow the
sky already in the scene. The [regional episode](paris-weather.md)
continues to change while the visitor stands still.

# Method

Use the spare horizontal signal coordinate where the vertical
coordinate is zero. At deck height tag asphalt with 127 and stripes
with 64 before signed normalization. Check the flat normal against
world up because the slab sides share vertices with the top.
Reconstruct the world point from the view direction and depth.
Use the same deterministic noise as the detailed street, sampling
at 7 and 39 metre periods with explicit screen derivatives. Perturb
the upward normal and vary coverage with the local grain.

Intersect the reflected ray with the twelve finite shop planes.
Check [moving cars](passy-car-reflections.md) before the nearest front.
Check [projecting balconies and rooms](passy-front-detail.md)
and apply [wall lighting](passy-front-light.md) at the reflected hit.
Use the sky colour or the rotated panorama on a miss.
Fade sky near the horizon. Use Schlick reflectance with 0.0204 at
normal incidence. Reduce diffuse light by up to 37 percent on
asphalt and 16 percent on paint before blending the reflection.
The coverage and absorption are visual calibrations.

# Invariants

At zero wetness the [dry finish](passy-aggregate.md) remains visible. Hold the
latest sample across disconnection. Rebind the current wetness and
visible fronts on every paint, including an asynchronous page load.
Invalidate the cached river view when the binding changes. The
street owns the grain and borrows the sky.

# Cost

One 65,536-byte RGBA base level, 87,380 bytes with mipmaps, and a
576-byte front array plus 96 bytes of room indices per resident avenue. No new geometry, asset requests
or draws. Wet pixels can test twelve planes, read two grain samples
and sample up to two sky textures. A sun-facing facade
hit can add four depth samples. Dry pixels reuse both grain samples and skip the reflections.
Equipped inventories share one colour sample with the dry finish.

# Failure modes

The film omits people and side walls from the
reflected scene. Only [overcast inventories](paris-overcast.md)
change the sky during rain.
A grazing view can alias narrow window bars. The effect applies
only to the exposed authored road and stripes.

# Alternatives

A planar camera can include moving subjects at the cost of another
street view. The [detailed shop mirror](passy-shop-mirror.md) also
reconstructs recessed rooms under different lighting assumptions.

# Oracle

The [municipal wet road check](../oracles/paris-city-passy.md#wet-road)
compares both sky paths with the original dry shader and an independent
triangle mask, then tests eviction and the stationary live view.

# Reuse

Revalidate deck elevation, palette and shared face tags before
changing the street cook. Supply the actual sky colour or daylight
dome as the fourth argument to cityPassyFinish on live pages.

[^reflection]: [PBRT 4e, Specular Reflection and Transmission](https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission).
