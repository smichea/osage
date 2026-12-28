---
type: Algorithm
title: Convoy reflections on the wet Passy avenue
description: Find the closest vehicle surface before the reflected storefront using the displayed convoy poses.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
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

The [wet road](passy-avenue-film.md) can show the opposite shops
through a passing car. The municipal convoy lives in the walking
route frame, while the fronts and the road use map coordinates.

# Idea

Share the [sun projection volumes](passy-car-sun.md) and their slab
tests[^slabs]. Find the closest entry before the facade. Shade it
using the instance colour, lamp state and body sections[^body].

# Method

Transform the reflected ray into the convoy frame once. Keep its
length after the transform so distances still compare directly to
the world-space facade hit. Reject spheres of radius 2.4 m beyond
the current segment. Rotate the survivors into chassis space with
the inverse displayed quaternion. Clip against the shell and cabin
planes. For each wheel, clip the interval to the axle slab, then
solve the circular section from its entry. An entry already in
rubber wins at that distance. Otherwise use the smaller root
c / (−b + sqrt(b² − ac)) for an approaching ray with real roots,
where the quadratic coefficients are a, 2b and c.

# Invariants

Reset the active prefix before packing. Use the same smoothed pose,
tint and brake expiry as the visible batch. The direct sun uses the same
poses but normalizes its transformed direction for sphere rejection.
Zero active cars skip
the transform. The wet shader runs only on the road mask.

# Cost

Eight pairs of pose vectors, eight paint vectors, one inverse
matrix and a count use 452 bytes of scalar data. Each surviving
ray tests two convex parts and up to four tyres. No extra textures
or draw calls. The browser comparison includes readback overhead.

# Failure modes

The cabin uses the [displayed roof slopes](road-profiles.md)
but approximates glazing as opaque dark glass.
Wheel arches and trim are simplified. Lighting and rear lamp
radiance are approximate. Incorrect frame alignment can remove
the whole reflection even with eight valid poses.

# Alternatives

Rendering the mesh in a mirrored view captures the actual profile
and fittings. It requires another scene pass and a reflection
target for the disturbed surface.

# Oracle

The [wet road comparison](../oracles/paris-city-passy.md#convoy-reflections)
checks a mirrored mesh, brake response, removal and the live frame.

# Reuse

Keep the route transform synchronized with the contact patches.
Recheck the bounding radius and test a different roof if changing
the fleet.

[^slabs]: [Three.js Ray.intersectBox](https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js).
[^body]: [Vehicle sections](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js).
