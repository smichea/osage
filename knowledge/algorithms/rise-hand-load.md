---
type: Algorithm
title: Bounds on hand load during a rise
description: Determine whether a scripted pose can distribute its required normal force over level supports.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/pressure.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact]
sources:
  - id: pressure
    title: Zero-tilting moment point
    resource: https://scaron.info/robotics/zero-tilting-moment-point.html
  - id: support
    title: ZMP support area
    resource: https://scaron.info/robotics/zmp-support-area.html
  - id: pymanoid
    title: Humanoid robotics prototyping environment
    resource: https://github.com/stephane-caron/pymanoid
generated: { by: "OpenAI/Codex", at: "2026-12-18T03:12:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A hand can touch the road without carrying any weight. A pressure
point between the hands and feet along the walking direction can
still lie outside the supports to one side.

# Idea

Recover the pressure point[^pressure] in both floor coordinates.
On a level floor with unlimited friction, use convex combinations
of contact locations[^support] to bound each hand's possible
fraction of the total normal reaction.

# Method

Use the [segment spin](segment-spin-pressure.md) model at 60 Hz.
Set the origin directly below the current pelvis. For each segment
multiply its centred acceleration minus gravity by its mass. Sum
these forces and their moments about the origin. Add the rate of
change of spin angular momentum to the moment. For positive total
vertical force F and moment M, the required floor point in XZ is
(M.z / F, −M.x / F). Count other samples separately.

Project each capsule endpoint within 5 mm of touching the floor
onto XZ, retaining its part label. Seek nonnegative fractions with
sum one and weighted mean equal to the required point. A linear
extremum has a solution on at most three points because there are
three equality constraints. With more positive weights a nonzero
null direction preserves all constraints. Move along that direction
without worsening the objective until one weight vanishes.

Enumerate single points, segment projections and triangle barycentric
coordinates. Skip duplicate endpoints within a basis and determinants
below 1e−14 square metres in magnitude. Reject weights below −1e−10
and reconstructed positions more than 1e−7 m away. Across accepted
bases take extrema for both hands together and each hand separately.
Count a required contribution when the combined minimum exceeds 1e−6.

For a point outside the hull, measure the least distance to the
witnesses and their connecting segments. Every boundary edge occurs
in this set. Interior chords cannot improve on the boundary distance.
Multiply by F to get the smallest missed tilting moment in Nm.
For feasible samples use zero. Report the mean over positive loads
and the peak. The [comparison](../oracles/pedestrian-impact.md#upward-acceleration-and-moment-error)
keeps the original pass counts.

# Invariants

Independent extrema need not be simultaneous. Coincident contacts
can have different labels. Reordering contacts preserves the bounds.
A feasible point passes the [sagittal check](segment-spin-pressure.md)
on the same witnesses and moment.

# Cost

For B segments and C contacts per sample the diagnostic takes
O(B + C³) time and O(B + C) working space. It runs only in tests.

# Failure modes

The narrow band approximates support with points. A small motion
can add or remove a witness. Second differences amplify noise.
The model omits friction limits, yaw torque, strength, other external
forces and the area of each patch. Feasibility alone cannot establish
that a motion is physically achievable.

The [pivot check](pivot-trunk.md) reuses the tensors at 30 Hz with a convex hull of displayed shoe points.

# Alternatives

Use a constrained wrench distribution as in humanoid robotics[^pymanoid]
for friction limits, or read impulses from a simulated trajectory.
The scripted clip supplies poses without solver reactions.

# Oracle

The [ground-plane trial](../oracles/pedestrian-impact.md#ground-plane-hand-load)
checks lateral misses, ambiguous shares and reflected hand loads.

# Reuse

Supply uniformly spaced poses before quantization, a level floor at
zero and the same segment order as the physical rig. Update the hand
labels for other profiles.

[^pressure]: [Stéphane Caron, Zero-tilting moment point](https://scaron.info/robotics/zero-tilting-moment-point.html).
[^support]: [Stéphane Caron, ZMP support area](https://scaron.info/robotics/zmp-support-area.html).
[^pymanoid]: [pymanoid](https://github.com/stephane-caron/pymanoid).
