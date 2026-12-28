---
type: Algorithm
title: Road vehicle contact shadows
description: Project a soft car footprint onto the carriageway under the displayed chassis.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-contacts.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: decal
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/geometries/DecalGeometry.js
    title: Three.js r187 DecalGeometry
  - id: walkers
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js
    title: District walker contact shadows
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:39:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The ambient term lights the road even where the car blocks the sky.
A pedestrian ellipse[^walkers] leaves the tyres of a long vehicle detached.

# Idea

Combine a wide falloff under the chassis and four dark tyre contacts
in a procedural opacity texture. Clip the receiver triangles to a
projector box[^decal] aligned with the vehicle.

# Method

Cast down from each smoothed centre. Take the nearest road hit between
0.53 and 0.79 m, with normal Y above 0.9 and alignment with chassis up
of at least 0.96. Build a tangent frame from the projected forward
axis. The first valid hit builds a median-split hierarchy over static
road triangles with absolute normal Y above 0.9. Each leaf holds at
most twelve triangles. Query the world bounds of the projector and
keep the matching surface name.

Transform candidate triangles into the tangent frame and clip each
convex polygon against six planes at ±1.22 m across, ±2.36 m along
and ±0.24 m vertically. Fan triangulate the result. Map local X and Z
to texture coordinates, lift the world positions by 9 mm vertically
and append to one dynamic mesh. Keep depth testing on and writes off.

For the streamed Passy avenue, use the authored flat carriageway
as the receiver. Require all three corners at the −0.65 m deck datum
within 1 mm and the asphalt or marking colour. This preserves the
white strips under the tyres and excludes the adjacent stone.
Use neutral black with the existing alpha texture so the patch
cannot brighten the darkest road pixels in this daylight view.
Transform the displayed vehicle from the local visit group to the
page frame before clipping. Use vertical separation from the deck
for the existing distance test. The pilot has only one road level
in this batch. The detailed view keeps the ray queries above.

# Invariants

Only the road and Passy avenue qualify. Fill the batch after applying
each displayed pose. Omit a hidden lead, retain independent followers
and clear the count when they disappear.

# Cost

Up to eight ray queries and one draw. Each car reserves 256 triangles.
Position and UV buffers total 120 KiB. After initial allocation, update
only the active prefix at 60 bytes per triangle. The 64 × 128 RGBA
opacity map costs 32 KiB. The hierarchy needs storage proportional to
road triangle count. Worst-case queries can visit the whole tree.

# Failure modes

Skip an entire footprint if it exceeds the triangle budget. Nearby
overlapping road surfaces with the same name can both receive shading.
The depth limit can truncate a steep change of grade. The hierarchy
assumes static receivers. Opacity is independent of sun direction.

# Alternatives

The D-418 tangent batch updated only one matrix per car but extended
over edges. Three.js DecalGeometry constructs a new mesh geometry
per projection. The current mesh shares storage across the convoy.

[Island shadow maps](cygnes-pcf.md) follow directional lighting but
depend on caster coverage and resolution around each wheel.

# Oracle

[Road contact checks](../oracles/grenelle-route-geometry.md#road-contact-shadows)
compare matched frames and test removal, slope and orientation.

The synthetic municipal case in `check-road-view.mjs` rotates the
vehicle group through a right angle and offsets the road to city
coordinates. A 2.30 m receiver containing a 30 cm stripe covers
5.612 m² under the patch. A coplanar stone strip and lower asphalt
must not contribute. Also reject out-of-range height, tilt and
a footprint fully outside the deck. Verify single disposal on
eviction and teardown. The [kerb test](../oracles/paris-city-passy.md)
checks the joint batch on the loaded scene.

# Reuse

Update the grid peaks and clearance interval alongside changes to the
[body](road-body.md) or axle layout.

[^walkers]: [District walker renderer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js).

[^decal]: Three.js [DecalGeometry](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/geometries/DecalGeometry.js).
