---
type: Algorithm
title: Compact hatchback
description: Sweep panels around tyre openings and batch by finish and moving part.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: extrusion
    resource: https://github.com/mrdoob/three.js/blob/r187/src/geometries/ExtrudeGeometry.js
    title: Three.js r187 ExtrudeGeometry
  - id: grid
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/geometries/ParametricGeometry.js
    title: Three.js r187 ParametricGeometry
  - id: curve
    resource: https://github.com/mrdoob/three.js/blob/r187/src/extras/curves/QuadraticBezierCurve.js
    title: Three.js r187 QuadraticBezierCurve
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:10:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A constant extrusion[^extrusion] obscures the tyre openings. Each
additional mesh also adds a batch to the [convoy](passy-convoy.md).

# Idea

Vary the cross section along the chassis. Group faces that share
a finish and move or disappear together.

# Method

Sample a semicircle of radius 35 cm around each axle in the side
view. Join adjacent sections with triangles, testing their winding
against the desired outer direction. Narrow the ends to follow the
clipped chassis. Interpolate roof widths and pillar positions with
height. Share normals across the continuous roof and upper body
for the [daylight paint](road-paint.md). Use vertex colours for trim and separate the rolling rims.

D-755 replaces the straight plateau with a separable crown.
For transverse coordinate x and longitudinal coordinate t in
[−1, 1], the height is 0.838 + 0.057 (1 − x⁴)(1 − t⁴) metres.
Sample both coordinates at the negative cosine of evenly spaced
angles from zero to π. Use ten transverse and eight longitudinal
intervals. Compare with a uniform parametric grid[^grid] of equal
size. All four edges stay on the original straight glazing perimeter.

Start the shoulder transition 10 mm beyond the wheel opening.
For d = |z| − 1.64 m from 0 to 0.12 m use the tangent quadratic[^curve]
d² / 0.24 instead of max(0, d − 0.06) when multiplying the
chassis taper slope 0.18 / 0.35. Four 30 mm intervals sample
the transition. The largest lateral inset at the belt is 7.714 mm.
The collision shape does not change.

# Invariants

Keep the central bonnet at local Y 0.32 m and the wheel pivots at
X ±0.76, Y −0.358 and Z ±1.28 m. Wheels remain direct children.
The cabin can disappear independently for the onboard camera.

# Cost

Fourteen draws and 3,608 triangles without a daylight dome.
The [tinted cabin](road-cabin.md) raises this to 3,752 in daylight.
A [scripted driver](road-driver.md) brings the total to 4,028.
The [estate and fastback](road-profiles.md) retain this count.
The D-754 body used 3,196 triangles. The eight extra longitudinal
stations add 288 triangles.
The roof grows from 36 to 160 triangles. The earlier block model
used 19 draws and 724 triangles.

# Failure modes

Without daylight the panes remain opaque. With the municipal daylight dome
the [glazing](road-glass.md) reflects the photographed sky. Mirrors and roof extend beyond
the contact shape. Small details can alias at a distance.

# Alternatives

A constant extrusion is cheaper in triangles. Merging all faces
would require another way to hide the cabin and animate the wheels.

# Oracle

[Compact hatchback checks](../oracles/grenelle-route-geometry.md#compact-hatchback)
cover shape, views and live batching. The 4,096 vertical samples
in check-road-view.mjs compare with the authored crown. Peak and
RMS errors are 4.898 and 1.807 mm for cosine sampling versus
7.943 and 1.981 mm for the uniform reference. The
[daylight checks](../oracles/paris-city-passy.md#daylight-car-glazing)
also compare projected silhouettes.

# Reuse

Recompute clearances when changing the physical wheel radius or axles.

[^extrusion]: Three.js [ExtrudeGeometry](https://github.com/mrdoob/three.js/blob/r187/src/geometries/ExtrudeGeometry.js).

[^grid]: Three.js [ParametricGeometry](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/geometries/ParametricGeometry.js).
[^curve]: Three.js [QuadraticBezierCurve](https://github.com/mrdoob/three.js/blob/r187/src/extras/curves/QuadraticBezierCurve.js).
