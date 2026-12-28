---
type: Algorithm
title: Diffuse light from recessed Passy windows
description: Integrate a vertical shop window over a horizontal walk and share the result across pavement batches.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-shops.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: view
    title: Howell, Catalog of Selected Configuration Factors
    resource: https://www.thermalradiation.net/On-line%20appxs%20text%209-27-2024.pdf#page=152
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:14:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Streetlights illuminate the Passy pavement. A glowing bookshop formerly
left its own sill and the pavement in front of it unchanged.

# Idea

Use the diffuse view factor[^view] times π as the irradiance for unit
radiance. Both the receiver and the window are fixed. Bake one scalar
map shared between two meshes, using the [street lighting comparison](../modules/grenelle-passy-weather.md#shop-light-comparison).

# Method

Measure receiver position (x,z) along and out from the wall. Distance
to glass is d = z + 0.18 m. Reject points behind the glass. For positive
z, project the two jambs from the receiver to the glass and intersect
that interval with the glass. For a sill receiver use the whole width.
Remove the central 72 mm and the horizontal bar from 1.87 to 1.95 m.
Start at the display height of 0.68 m. Above the pavement the hanging
edge is 1.88 m high, 0.88 m out. When z exceeds 0.88 m, cap the top at
the lesser of 2.4 m and 1.88 d / (z − 0.88).

For emitter coordinates (u,y) the product of incidence cosines divided
by distance squared is d y / ((u − x)² + d² + y²)². Integrate in y,
then u. With r = sqrt(d² + y²), evaluate d atan((u − x)/r)/(2r)
at the right edge minus the left. Subtract the upper result from
the lower. Sum across the four visible rectangles.

Fade with smoothstep in squared horizontal radius between 4 and 6 m.
Orient the map along the first to last pane. Sum before quantising
to linear R8, sample bilinearly and apply an illustrative linear RGB
tint (1, 0.51, 0.21) before the material's indirect diffuse evaluation.

The [after-hours preset](passy-shops.md#after-hours) skips this
contribution on both pavement meshes while retaining the resources
for reopening.

# Invariants

Only the optional mixed street at night uses the map. The sill,
frontage and avenue share a world projection. The block owner releases
the texture once after use by both night variants.

# Cost

One texel per 12.5 cm square, 241,941 bytes on the junction fixture,
plus a temporary float per texel during construction. Visit a 12 m
square around each of 59 panes at first night compilation. One extra
sample per shaded pavement or sill fragment.

# Failure modes

The source is uniform. Display and trim are projected onto the glass.
The model ignores side entry under the awning, other occluders, angles
between distant lots and specular reflections. Overlapping sources can
saturate at one. Use the current short straight street with level ground.

# Alternatives

A light per pane needs visibility and a runtime light list. Coarser
sampling is cheaper and can lose contrast near the recess.

# Oracle

[Compare the map to midpoint quadrature](../oracles/grenelle-route-geometry.md#passy-window-light)
and check the wet and dry night images with and without the contribution.

# Reuse

[Ground panes](passy-shops.md) supply the awning corners for the
wall frame. [Street materials](../modules/grenelle-passy-weather.md)
supply receiver masks and world coordinates.

[^view]: [Configuration factors](https://www.thermalradiation.net/On-line%20appxs%20text%209-27-2024.pdf#page=152).

## Wet reflection comparison

Reviewed 2026-12-17. [PBRT 4e, section 9.3](https://pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission)
gives the specular direction and dielectric Fresnel equations.
[Godot screen-space reflections](https://docs.godotengine.org/en/stable/tutorials/3d/environment_and_post_processing.html)
need another source for objects outside the image. The Seine trial
uses a second camera. For the fixed wet street try tracing to the
twelve wall planes and reusing the analytic room behind the first
hit. Compare against D-365 and an independent projection of the
pendant mirrored below the paving. Target less than two pixels of
error on a smooth film with the source both on and off screen,
visible response under roughness, zero contribution under full
shelter, no new draws and no history on camera reversal.
