---
type: Algorithm
title: Animated pedestrian clearance
description: Bound displayed skin separation from each car in the regional crossing test.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-clearance.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, geometry, testing]
sources:
  - id: skin
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js
    title: Three.js r187 SkinnedMesh
  - id: box
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Box3.js
    title: Three.js r187 Box3
generated: { by: "OpenAI/Codex", at: "2026-12-18T02:06:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A root disc misses a hand reaching toward the side of a moving car.
World-axis boxes can overlap on a diagonal avenue despite a clear gap.

# Idea

Bound displayed triangles in the chassis frame. A positive distance
between enclosing boxes[^box] is a lower bound on surface separation.

# Method

After the main render, visit visible meshes under the passer root.
Group whole triangles by the dominant bone of their first vertex.
Cache referenced indices per mesh and detail level. Evaluate the
current skin[^skin] once per referenced vertex. For each car, move
the points into chassis space and enclose each group in a box.

Transform the fourteen part boxes with the same relative transforms
as the [convoy](passy-convoy.md). Skip a group for a part if its box
distance cannot improve the group's minimum. Otherwise transform each
local triangle box once and test all remaining groups. Measure the
Euclidean length of the three nonnegative axis gaps.

## Consecutive frames

Use the first chassis frame for both endpoints. Enclose the entire
skin at each end. Build one local vehicle envelope from the panel
vertices and each wheel's full radial extent about its axle, including
the rim. Add 0.1 mm for rounding. Transform its corners to the same
fixed frame at both ends.

Assume linear world trajectories for skin vertices, linear chassis
translation and constant-speed shortest-arc chassis rotation. For each
of the three axes take both directed gaps between the endpoint boxes.
Each linearly interpolated gap bounds the separation of the straight
chords in its direction. Minimize the maximum of zero and these six
lines by evaluating both endpoints and all pairwise intersections
inside the interval. This keeps both bodies on the same clock.

For a rotation of θ radians about the chassis centre, a corner within
radius R has second derivative bounded by Rθ² on normalized time.
Subtract Rθ²/8 from the minimum for the interpolation remainder and
clamp at zero. The result is a conservative lower bound on Euclidean
distance for this motion model.

# Invariants

Include all three vertices even across a joint. Never reuse posed
positions between frames. Rebuild membership on index, geometry or
draw range changes. Require the refined minimum to equal or exceed
the whole-part bound within one micrometre. Pair consecutive main
renders only for the same passer root, lead, batch and full queue slot.
An incomplete fleet breaks history.

# Cost

For each car, project the skin groups once and in the worst case
compare every vehicle triangle box with every group. Cache static
triangle boxes by geometry. The browser test injects this work only
in its own page. The interval check retains one previous skin per
passer and projects both poses once per vehicle. The six gap lines
have at most fifteen pairwise intersections.

# Failure modes

Zero means the boxes cannot prove separation. Bone attribution is
approximate. The test samples discrete frames, assumes rigid car
parts, immutable indices and the installed rig's bone names. It
does not cover nonlinear joint trajectories between frames, hidden
motion during missing observations or GPU-only vertex displacement.
Long render stalls can make the linear interpolation assumption poor.
A zero interval bound can also come from the full vehicle envelope.

# Alternatives

The root disc is cheaper and can run on every authoritative substep.
Exact triangle distances would resolve some overlapping boxes.

# Oracle

[Passy skin comparison](../oracles/grenelle-route-geometry.md#animated-passy-clearance)
includes a reaching hand and a live eight-car crossing.

# Reuse

Recheck the follower part order, transform scale and bone labels
before applying this probe to other vehicles or skeletons.

[^skin]: Three.js [SkinnedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js).
[^box]: Three.js [Box3](https://github.com/mrdoob/three.js/blob/r187/src/math/Box3.js).
