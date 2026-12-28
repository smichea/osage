---
type: Algorithm
title: Direct sun shadows during pedestrian recovery
description: Attenuate direct light on the road using the watched pedestrian's physical capsules.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, animation]
sources:
  - id: capsules
    resource: https://dev.epicgames.com/documentation/unreal-engine/capsule-shadows-quick-start-in-unreal-engine
    title: Capsule Shadows Quick Start
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:05:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Grenelle caches static shadow depth between changes in sunlight. A
moving pedestrian must cast a moving shadow without leaving a stale
silhouette in the solar map.

# Idea

Direct capsule shadows[^capsules] approximate articulated bodies with
a small collection of round segments. Reuse the detailed pose already
selected by the recovery camera. Evaluate visibility on the receiver.

# Method

Rotate each half segment by its normalized packet quaternion and
add and subtract it from the centre. Send both endpoints and the
radius in two four-component vectors per part. On the road reconstruct
the fragment position from the view vector. Ignore fragments farther
than six metres from the pelvis. For each segment, project its axis
onto the plane perpendicular to the direction to the sun. Minimize
squared distance to the light line in this plane and clamp the
parameter to the segment. Use a denominator floor for spheres and
parallel segments. Ignore centres more than one radius behind the
receiver. Smooth the signed distance to the capsule boundary with a
12 mm half-width plus 24 mm per metre toward the sun. The minimum
visibility across all segments attenuates the directional light before
the cached environmental shadow test.

D-704 shares the shader injection in
[sun-capsules.mjs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sun-capsules.mjs)
between recovery, district stair lighting and the
[live municipal view](../modules/paris-city-live.md). A zero
pelvis radius disables an unused slot. The live deck chooses the
nearest sixteen admitted rigs within 35 local metres, prioritizing
visible spheres over [offscreen shadows](municipal-walker-sun.md#camera-coverage).
The frustum and sun use municipal coordinates.
Update the parent transform before sampling the bones in city
coordinates. Use the active count to exclude vacated rows. Contact ellipses stay enabled.

D-803 [fits municipal shadow dimensions](municipal-walker-sun.md)
on a copy of the selected joint rows.
D-801 shares the municipal selection with the Passy avenue and shop
block materials. Both use the same world coordinates as the deck.
D-807 replaces the original pair with a [joint texture](municipal-walker-sun.md#crowd-storage). The [crossing comparison](../oracles/paris-city-passy.md#municipal-walker-shadows)
uses an independent screen-space mask. The vehicle batches only
receive the cached block map.

# Invariants

During recovery the watched detailed actor supplies links. A held packet supplies
the held shape. Cancellation or lost detail restores the regular road.
Diffuse sky and the separate [contact draw](recovery-shadows.md) remain
independent.

# Cost

One caster adds 30 uniform vectors and up to 15 distance tests
per nearby fragment. A pair uses 60 vectors and at most 30 tests
on the island. Each caster has an independent six-metre rejection
test. Both variants reuse the receiver draw and static depth map.

# Failure modes

Capsules omit fingers, clothes and hair. The projected segment test is
approximate at the receiver plane. A six-metre bound assumes the two
fixed solar elevations. The [moving Passy sun](passy-sun.md#low-sun)
uses an expanded sphere along the light ray. Only the road receives the recovery shadows. The local [island
walker](cygnes-legs.md) also projects its animated joints onto the
island paving and treads. That variant retains the island PCF filter.

Outside recovery and local avatar mode, collect up to two visible
district players with active fits within 12 m of the camera.
Keep the nearest two by squared distance in one pass, resolving
ties by slot order. After the district draw updates the rig,
read the same fifteen segments per player. With a pair, pack
both into a reusable buffer and take the minimum visibility
per fragment. Swapping the two inputs preserves this minimum.
Use a separate program key for the longer uniform array and
return to the single program when just one qualifies.

The district variant changes only the island receiver. Clear the
previous projection when updating daylight. Keep the contact discs.
A third player can still replace the second abruptly at a distance
tie. See the [two-caster test](../oracles/grenelle-route-geometry.md#two-district-sun-casters).

Changes to Three.js lighting chunks can invalidate the injection point.

# Alternatives

Rendering a separate depth map for the watched actor captures its
silhouette but requires a separate pass and texture.

# Oracle

[Bridge replay](../oracles/pedestrian-impact.md#bridge-contact-shadows)
compares the road with the links disabled and enabled at the same pose.

# Reuse

The [bridge daylight](../modules/grenelle-daylight.md) presets own the
material variant. A new light elevation needs a new bound check.

[^capsules]: [Capsule Shadows Quick Start](https://dev.epicgames.com/documentation/unreal-engine/capsule-shadows-quick-start-in-unreal-engine).
