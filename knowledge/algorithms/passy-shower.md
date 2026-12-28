---
type: Algorithm
title: Regional streaks over the municipal Passy street
description: Wrap a fixed tile of line seeds around the eye and clip it against the upstream depth of the streamed buildings.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather]
sources:
  - id: detailed
    title: Detailed Grenelle rain columns
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
  - id: shelter
    title: QuickRender3D environment and rain shelter
    resource: https://quickrender3d-2dfe6b.gitlab.io/environment/
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:37:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Surface water persists after rain. Its amount alone cannot tell a
stationary viewer when to see moving drops.

# Idea

Reuse the [regional clock](paris-weather.md) and the detailed
route's jittered columns[^detailed]. Clip against the same
[upstream depth](passy-rain-shadow.md) as the sheltered paving[^shelter].

# Method

Seed a periodic 23 × 23 tile with 0.95 m spacing. Each pair of
vertices shares an absolute intercept at height zero and an initial
height. For upstream direction U put S = U.xz / U.y. Project the eye
to E = eye.xz − eye.y × S. Wrap each intercept around E with a
21.85 m period. Wrap the seed height minus 6.4 m/s times regional
seconds between two metres below and six metres above the eye.
At height y add y × S to the wrapped intercept. The trailing
vertex sits 18 cm higher on the same ray.

Fade near the viewer and before the tile boundary. Scale opacity
with rain rate up to 12 mm/h. Reject fragments below half exposure
and depth test against the rendered street. Fade the entire field
between 20 and 28 m from the nearest lot frontage.

# Invariants

Repeated ticks reproduce the same field. New rain ticks and the
first dry tick can request a paint even at constant wetness. Hide
the field when motion is reduced or shelter data is missing.
Keep streaks out of the cached reflection.

# Cost

One draw for 529 lines with 12,696 bytes of seed positions.
No geometry updates during motion. Four depth reads per fragment
reuse the existing map.

# Failure modes

Tile repetition, thin distant occluders and gaps between loaded
pages can be visible. The approximation omits splash rings,
gusts and moving shelters. A visible street page can still cause
paint requests outside the field.

# Alternatives

CPU surface queries also yield hit points for rings but require
geometry updates. A full-screen overlay would ignore local depth.

# Oracle

The [stationary shower trial](../oracles/paris-city-passy.md#shower)
checks time, visibility, deterministic recovery and an overhead slab.

# Reuse

Keep fall speed and projection consistent with the wet receivers.
Choose the field radius and height span for the visitor's eye level.

[^detailed]: [Detailed route](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js).
[^shelter]: [QuickRender3D environment](https://quickrender3d-2dfe6b.gitlab.io/environment/).
