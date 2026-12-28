---
type: Algorithm
title: Daylight car glazing
description: Reflect the municipal sky on the instanced windows of a moving car.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, reflection]
sources:
  - id: pmrem
    resource: https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js
    title: Three.js r187 PMREMGenerator
generated: { by: "OpenAI/Codex", at: "2026-12-19T22:59:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [hatchback](road-body.md) originally used opaque glass with direct lighting.
Changing the view should move the sky reflection across the panes.

# Idea

Borrow the [daylight dome](../modules/paris-city-daylight.md)
used by the [Seine](../modules/paris-city-water.md). Use the same
panorama convention and a glass Fresnel factor.

# Method

Reflect the incident view vector about the final view-space normal.
Rotate back to world coordinates, then into the dome's local frame.
For direction (x,y,z) use atan2(z,−x)/(2π) and 0.5 + asin(y)/π.
Longitude repeats. Subtract the nearest integer from each horizontal
texture gradient before selecting the mip level to avoid a blur at
the longitude seam. Mix the lit substrate and linear sky sample
before tone mapping. For incidence cosine c the sky weight is
0.04 + 0.96 (1 − c)⁵ multiplied by smoothstep(0, 0.12, y).

# Invariants

Only the glazing material receives the shader. Without a dome the
material keeps the original program. The city owns the texture.
Vehicle disposal releases its material without disposing the map.

# Cost

One filtered sky lookup per shaded pane fragment, no new render
target or draw. The dome's existing 2048 × 1024 map supplies the
mip chain. The angle functions and filtering need device timings.

# Failure modes

The dome records distant sky. Only the twelve streamed
[Passy fronts](passy-front-reflections.md) can occlude it. The [tinted cabin](road-cabin.md) uses half opacity.
The flat panes omit curvature and physical transmission. The sky is display-referred.

# Alternatives

A prefiltered environment[^pmrem] also handles rough materials at
the cost of extra storage. Local planar views for each moving pane
would require additional passes.

# Oracle

The [Passy checks](../oracles/paris-city-passy.md#daylight-car-glazing)
compare a rotated directional texture against six known reflections,
then render three car angles and the live convoy with the existing
daylight photograph.

# Reuse

Use on smooth glass with a level dome, horizontal repeat
and perspective projection. Rebind the inverse rotation after a
change in sky orientation.

[^pmrem]: Three.js [PMREMGenerator](https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js).
