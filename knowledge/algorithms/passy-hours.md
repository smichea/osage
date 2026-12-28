---
type: Algorithm
title: Passy trading hours
description: Seek daylight and the bookshops' trading state from the replicated simulation tick.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/regional-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, replication]
sources:
  - id: session
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js
    title: Paris shared session snapshot and state ticks
  - id: smooth
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/MathUtils.js
    title: Three.js r187 smoothstep
  - id: colour
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Color.js
    title: Three.js r187 Color
  - id: rotation
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Vector3.js
    title: Three.js r187 Vector3
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:32:21Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Visitors can join at different times and miss the instant when a
bookshop closes. A local timer can leave a late visitor facing
lit windows while an earlier visitor sees shutters.

# Idea

Use the shared session[^session] tick and frequency of the [regional shower](paris-weather.md)
with an independent 24-minute period. Keep the two lighting modes
separate. The accelerated hours are an illustrative Paris schedule.

# Method

Reduce the nonnegative region tick modulo 1,440 times the integer
frequency before converting to Number. Add the tick equivalent of
1,080 seconds and wrap once per day. Keep fractional minutes for
light interpolation. Each simulated second advances one
fictional minute, starting at 18:00. Full daylight runs from 07:00 to
18:30. Shops open at 08:00 and close at 21:00. Morning therefore
starts with [closed shutters](passy-shops.md#after-hours) and
the displays stay lit for two hours after dark.

Show the hours selector only with a valid initial sample. On entry
or visual admission, seek the latest sample. During draws update
the label on minute changes and switch materials only when light
or trading state changes. A gap holds the last sample.

## Solar direction

The local axes are east, up and south. Take the latitude φ from
the same constant as the Grenelle frame check. From 06:30 to
19:00 map the elapsed fraction of that interval to θ from zero
to π. Combine east with the inclined noon vector to obtain
(cos θ, sin θ cos φ, sin θ sin φ). This half-circle peaks due
south at 12:45. A separate axis-angle rotation[^rotation] around
(0, −sin φ, cos φ) checks the direction. Horizontal components
of opposite sign distinguish morning and afternoon at equal power.

## Twilight

From 18:30 to 19:00, map the fraction t of the interval to a night
weight t²(3 − 2t)[^smooth]. Use its complement from 06:30 to 07:00.
Interpolate the background in linear RGB[^colour]. For the
sky and ground lights interpolate colour times intensity, then divide
by the interpolated intensity for the renderer. Keep the existing
night fill at its fixed position. Crossfade its power with that of
the moving daylight source. Scale the lamp maps,
shop spill, window emission, courtyard lamps, island lanterns and
tower by the same weight. Keep the signal independent.

Select night materials when the weight becomes positive and update
their gains in place. Restore full intensity on manual night entry.
The [Seine](../modules/grenelle-river-light.md) blends the lit day
surface with the full reflection using this weight. Only the cost of
the mirror pass switches at the boundary.

# Invariants

At equal regional tick and frequency all observers choosing this
mode select the same state. A manual override stays selected until
the visitor returns to simulated hours.

# Cost

One bigint remainder and a scalar cubic per sampled draw. Moving
the source adds sine and cosine evaluations. Two directional lights
contribute during twilight and only one otherwise. No extra wire
fields, draws or texture allocations for the clock. The
[street shadow](passy-sun.md) has its own cost near Passy.

# Failure modes

Network delay can offset the displayed minute between peers.
Independent regions may have different tick origins. Shutters
change abruptly. The dry mode ignores the weather curve.
The solar path is illustrative. It has no season, date, atmospheric
refraction or city-wide moving shadows.

# Alternatives

The shorter shower repeats every two minutes. Its phase cannot
distinguish opening from closure. A server schedule would allow
operators to change the hours independently of the client.

# Oracle

The [hours checks](../oracles/grenelle-route-geometry.md#passy-shop-windows)
cover all minute boundaries, two simulated sessions with different
entry ticks, visual admission after closing and manual overrides.

# Reuse

Keep the rate tied to the same snapshot as the tick. Use the full
tick before any weather wrap. Recompute the state after a gap.

[^rotation]: Three.js [Vector3](https://github.com/mrdoob/three.js/blob/r187/src/math/Vector3.js).
[^smooth]: Three.js [MathUtils](https://github.com/mrdoob/three.js/blob/r187/src/math/MathUtils.js).
[^colour]: Three.js [Color](https://github.com/mrdoob/three.js/blob/r187/src/math/Color.js).
[^session]: Paris [shared visit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js).
