---
type: Algorithm
title: Passy window reflections on wet pavement
description: Trace a reflected view ray through a recessed window into the same room seen from the street.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: reflection
    title: PBRT 4e, Specular Reflection and Transmission
    resource: https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:14:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A wet walk receives [diffuse light](passy-shop-light.md) regardless of
the observer. Its reflected image should move with the eye, even when
the source window falls outside the camera field.

# Idea

Reflect the incident view direction around a water film normal[^reflection].
Use the known street layout to find the aperture, then ask the
[interior shader](passy-shops.md) for the radiance along that ray.

# Method

The first door establishes the start, tangent and pitch of each lot.
Count its following panes and retain the opening half width and first
shop index. In the rainy night material, combine the two existing
street grain samples into a world-space slope. Reflect about the tilted
up vector. Reject downward rays and find the nearest front-facing
wall within its horizontal span before selecting the bay.

Reject doors. Check both the wall and the glass 18 cm behind it.
Test vertical and horizontal bars at 11 and 12 cm respectively.
Evaluate the same shelves, display and pendant from the resulting
entry and direction. Approximate the water Fresnel term with Schlick
and 0.0204 normal incidence reflectance. Scale by rain exposure and
fade between 14 and 22 m along the reflected ray.

The [after-hours preset](passy-shops.md#after-hours) skips this
contribution on both pavement meshes while retaining the resources
for reopening.

# Invariants

Only the two wet sidewalk batches in the mixed street use this pass.
Full shelter, a dry night or daytime rain gives zero additional light.
No previous frame or additional camera is needed.

# Cost

Two vec4 uniforms per lot, 384 bytes of values for twelve lots.
Each eligible pixel tests twelve planes and evaluates at most one room.
The extra arithmetic has no physical GPU timing yet.

# Failure modes

The model assumes level paving, a fixed elevation and regular openings.
It ignores intervening people, vehicles, side walls and the awning as
an optical occluder. Water ripples use static grain. The reflected
glass tint omits the direct pane's street lighting. The single ray
and approximate footprint can alias at a grazing angle.

# Alternatives

The [comparison](passy-shop-light.md#wet-reflection-comparison) covers
screen-space and planar alternatives. The analytic path can only see
the authored shop rows.

# Oracle

[Compare the reflected pendant](../oracles/grenelle-route-geometry.md#passy-wet-window-reflections)
with a point mirrored below the sidewalk and remove shelter in a control.

# Reuse

[Passy weather](../modules/grenelle-passy-weather.md) supplies the wet
film mask and grain. The room code is shared across the street materials.

[^reflection]: [PBRT, reflection and transmission](https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission).
