---
type: Algorithm
title: Paris swept capsule separation
description: Compare finite-radius grade offsets with static collision casts along an island survey line.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-clearance.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: replay
    title: Static controller and grade replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
  - id: controls
    title: Static obstacle controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:54:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A vertical floor offset loses normal clearance on a slope. A shape
cast can also report contact where the input surfaces appear separate.

# Idea

Compare the existing [capsule replay](paris-capsule-tracking.md)
with a candidate path accounting for the round foot. Check each swept
segment against the original triangles independently of Rapier.

# Method

For grade g, add (radius + skin) times (sqrt(1 + g²) − 1) to the
reference height. Use the maximum of incident lifts at each station,
including duplicate seam endpoints. Reject vertical jumps and offsets
beyond the existing 90 mm band.[^replay]

An upright capsule swept along a segment is the sum of its axis
parallelogram and a ball. Expand the parallelogram box by the radius
plus 1 µm and discard disjoint triangle boxes. Project both cores on
face normals, edge cross products, vertex differences and components
perpendicular to incident edges. One interval gap larger than the
expanded radius times the axis length certifies separation for a pair.
Check the initial pose as a degenerate segment.

D-663 uses the same slope correction for a separate controller
retry on the tapered island visit. A grounded, collision-free
downward move can fall more slowly than the floor drops. Require
the initial clearance between zero and the tangent sphere height
including skin. Confirm the same walkable island plane on the
target ray, within 0.1 mm height and 0.0001 normal distance.
Sweep toward the measured drop plus half a skin. Require grounded
progress of at least 95%, descent between the original and requested
drops and horizontal travel within the stride plus 0.1 mm. This
adds one ray and at most one controller query on a qualifying step.
The delayed stop on 28–26 improved from 20.86 to 15.12 mm height
error. A wall limited the isolated 66.67 mm stride to 22.01 mm.
Run `check-passy-reset.mjs "$MANIFEST" --island` on D-660.

D-664 adds 1 mm to the upper bound on initial clearance only.
The fixed input at step 80 starts at 17.304 mm. Pass the rounded
float32 descent to Rapier and compare against that same request.
A double-precision bound rejected the exact float32 displacement
by 0.26 nanometres. The fixed delayed height error fell from
20.74 to 15.46 mm. The 20 mm endpoint gate stays unchanged.

D-669 failed to recover the delayed 4–1 run. The controller had
already lost grounded contact after an upward impulse from the
bridge lip. D-670 keeps the D-664 clearance band. For a grounded
upward impulse on the road, check a descending island target with
clearance between the nonnegative starting gap and two skins.
Only a clear full horizontal capsule sweep can replace that lift.
On the ramp a grounded zero displacement can also request the
D-663 retry despite contacts. Accept unchanged height only in this
stalled case with the same grounded progress and speed checks.
The island reset oracle covers both commands with and without
a wall 330 mm ahead of the capsule axis.

# Invariants

Keep all static faces, the original XZ route and the two controller
directions. Missing separation is inconclusive. The extra witness
cannot override a failed fixed cast or confer pedestrian access.

# Cost

The [contact hierarchy](paris-contact-bounds.md) rejects disjoint groups before individual box and projection tests. The adjusted island witness had 115 candidate pairs
over 296 segments plus the initial pose. A diagnostic road copy grew
from 292 to 1,394 triangles after longest-edge bisection to 16 m.
Each diagnostic cast stops on first contact.

# Failure modes

Longitudinal grade omits cross slope. Float32 contact vertices are
tested with double arithmetic and a numerical guard. This check covers
linear translation and fixed orientation only. The refined mesh is
diagnostic and can introduce rounding at shared edges.

# Alternatives

The [uphill retry](cygnes-uphill.md) changes controller input. The
independent test holds the candidate trajectory fixed. Shorter casts
and a refined road mesh isolate two sources of sensitivity.

# Oracle

Use the [street walk commands](../modules/paris-city-walk.md) with
nodes 28 and 1. Check narrow, low, initial overlap, flat and inclined
corridors, a wall on the incline and deck area after subdivision.[^controls]

On the 701.578 m scene path the original witness lacked separation
on the ramp. An 8.655 mm maximum lift separated all candidates. Rapier
reported road contact at 5.270 m originally and 5.258 m after adjustment.
Splitting into 1,395 segments of at most 0.6 m gave the same first hit.
Refining the road moved the first hit to the ramp at 12.537 m. The
combined check still fails. The chain also needs the relaxed seam
tolerance and a tracking retry on return.

# Reuse

Use this offline diagnostic to investigate a disagreement before
changing collision geometry. Moving obstacles need a separate check.

[^replay]: The replay retains all original results and adds the offset field.
[^controls]: The fixtures use the same capsule dimensions as the visit.
