---
type: Algorithm
title: Passy car sun shadows
description: Test the direct sun ray against moving hatchback volumes in chassis coordinates.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sun-capsules.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: filter
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js
    title: Three.js r187 Vogel disc filtering
  - id: slabs
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js
    title: Three.js r187 ray and box intersection
  - id: body
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
    title: Detailed hatchback sections
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:23:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [contact patches](road-contacts.md) ground the tyres. They
cannot describe the shadow of the roof as the sun moves. The
[static street map](passy-sun.md) covers 266 mm per texel and
would need a refresh with every chassis movement.

# Idea

Use the displayed pose to take the sun ray into each vehicle's
local frame. Test analytic solids there. The same shape works
for a single car and for instances with independent orientations.

# Method

During the [road draw](../modules/paris-road-view.md) collect each
visible follower and the visible lead after pose interpolation.
Store translation and conjugate unit quaternion in adjacent vec4
slots. Reset count at the start of each draw. Bind the populated
prefix before rendering the detailed street.

Expand the 2.4 m chassis sphere by 0.008 times the sum of its
radius and the nonnegative projection of the centre onto the
sun ray. This covers the largest transverse excursion of a disc
ray inside the sphere's axial interval. Build an eight-bit
candidate mask from the positive centre ray. For each candidate
and sample transform
the relative origin and unit direction into chassis coordinates.
Clip a positive interval against opposing planes[^slabs]. A
parallel ray outside a plane empties the interval. Use a box
with four corner bevels for the body. The cabin narrows in X,
advances at the rear and retreats at the front according to the
linear glass sections[^body]. For each tyre clip to the side
walls in X then clamp the closest approach to its axis to this
interval. Compare the squared radial distance with 0.09 m².

## Source disc

Adapt disc sampling[^filter] to an analytic light source. Build
the first transverse axis from the cross product of sun direction
and world up. The Paris arc stays away from the zenith. Four
annuli of equal area have midpoint squared radii 1/8, 3/8, 5/8
and 7/8. Advance by half the golden angle per annulus and include
each sample's opposite. The tangent radius 0.008 is an artistic
choice. Penumbra width grows with distance to the blocker.

For each of the eight rays stop on the first blocking vehicle.
Divide the unblocked count by eight and take the minimum with
walker visibility. A repeated volume cannot darken its own edge.

## Municipal avenue

D-799 shares the GLSL visibility function and the existing
[reflection poses](passy-car-reflections.md). Transform the road
point and directional light into traffic coordinates. Normalize
the direction there because the sphere rejection projects onto
a unit vector. Use the horizontal axis for the disc basis near
zenith. Apply visibility to direct lighting after the block test
and before the wet reflection mix. Skip already shaded fragments.

# Invariants

Attenuate direct simulated sunlight only. Preserve ambient
light, contact patches and twilight fill. The static depth map
stays valid. An empty queue cannot read a stale pose.

# Cost

Eight cars use sixteen vec4 uniforms and an integer count. Each
fragment can test eight spheres. For each survivor the worst case
includes eight rays testing two convex volumes and four tyre
cylinders each. Full coverage exits before testing the [pedestrian poses](passy-sun.md#joint-texture).

# Failure modes

Eight samples can leave discrete steps on magnified edges. The opaque cabin approximates the detailed glass.
The bevels omit panel curvature, underbody recesses and small
fittings. A hidden chase car leaves the list. The detailed route uses two receiver batches in simulated daylight.
The municipal version covers asphalt and crossing paint. It assumes
one directional sun. The disc is circular in traffic coordinates,
so horizontal map scaling slightly changes the world penumbra.

# Alternatives

Mesh rays capture wheel arches and trim. The independent test
uses them offline. Casting the mesh into the street depth map
couples its refresh to the moving convoy.

# Oracle

The [street comparison](../oracles/grenelle-route-geometry.md#passy-car-projection)
measures agreement with triangle intersections, follower parity,
departure and the last pose at capacity. The [municipal test](../oracles/paris-city-passy.md#municipal-vehicle-shadows)
compares silhouettes in the sun camera.

# Reuse

Recheck the bounding sphere and plane slopes before changing body
profiles. Keep the two cabin slopes synchronized with the municipal
[roof variants](road-profiles.md). The translation vector's fourth
component selects hatchback (0), estate (1) or fastback (2).
The [wet road](passy-car-reflections.md) shares the clipping
functions and needs the entry distances as well as a hit flag.

[^filter]: Three.js [Vogel disc PCF](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js).
[^slabs]: Three.js [Ray.intersectBox](https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js).
[^body]: [Vehicle sections](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js).
