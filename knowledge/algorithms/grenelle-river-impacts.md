---
type: Algorithm
title: Seine rain impacts
description: Perturb reflected light at the rain columns that reach the river.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather, water]
sources:
  - id: water
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js
    title: Three.js r187 Water
  - id: columns
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/grenelle-rain-cover.md
    title: Grenelle directional rain
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:24:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [river mirror](../modules/grenelle-river-light.md) can show distant
objects on the water. Three drifting wave samples inspired by Water[^water]
do not react to individual drops or the shelter of the bridge.

# Idea

Use the first surface hit by each rain column[^columns] to locate
short-lived radial slopes. Combine them with the [existing slopes](grenelle-river-slopes.md)
before computing the normal, Fresnel term and distorted lookup.

# Method

Retain the two jitter fractions of each 0.95 m cell. Clear a 23 × 23
RGBA8 grid on each new rain sample. For the first 200 ms after a river
hit, store both fractions, age divided by 200 ms and opaque alpha.
Other entries stay zero. Keep the low corner in projected world metres.

Project each water fragment along the shower direction, subtract the
corner and divide by spacing. Starting at floor of this coordinate
minus half a cell (subtract before flooring), examine the four cells
of the adjacent 2 × 2 block. Ignore cells outside the grid. In metres,
centre the crest on the visible ring radius 0.015 + 0.43 times age
in seconds. Fade the radial slope from 0.24 at its centre to zero
32 mm to either side with a cubic smoothstep. Scale by remaining
lifetime and rain strength. Fade with screen footprint between 25
and 120 mm to limit aliasing.

# Invariants

Maximum reach is 133 mm, below half a cell. Any omitted cell is at
least half a cell away along one axis. Streaks, rings and waves share
one clock, frozen at zero for reduced motion. A dry frame disables
the effect even when the previous grid survives. Hide transient
streaks and rings only during the clipped mirror pass.

# Cost

2,116 bytes per grid update and up to four nearest reads per fragment
in rain. No extra draw over the mirror. Daytime rain incurs the
[reflection pass](../modules/grenelle-river-light.md) on refresh.

# Failure modes

One drop per cell limits density. The radial slope is illustrative.
The surface has no simulated displacement or persistent wave propagation.
Line rings retain six sides. Large projected footprints lose detail.

# Alternatives

A dense height field could propagate interacting waves. A purely
procedural field would need to reconstruct the directional blockers
to avoid ripples under the deck.

# Oracle

The [rainy river trial](../oracles/grenelle-route-geometry.md#rainy-river)
compares flat water, drifting waves and active impacts.

# Reuse

Keep the same projection, tile origin, spacing and clock on CPU and GPU.
Expand the neighbourhood for longer-lived or faster waves.

[^water]: Three.js [Water at r187](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js).
[^columns]: Osage [rain cover](grenelle-rain-cover.md).
