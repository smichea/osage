---
type: Algorithm
title: Fitting trunk rotation to a four-step pivot
description: Calibrate an angular correction per skeleton and test it on additional idle phases.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/pivot.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, recovery]
sources:
  - id: pressure
    title: Zero-tilting moment point
    resource: https://scaron.info/robotics/zero-tilting-moment-point.html
  - id: support
    title: ZMP support area
    resource: https://scaron.info/robotics/zmp-support-area.html
generated: { by: "OpenAI/Codex", at: "2026-12-18T05:25:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Even when a [pelvis estimate](pivot-pressure.md) passes laterally,
the legs, arms and trunk can require a pressure point [^pressure]
outside the supporting shoe in the ground plane.

# Idea

Use the [segment moments](rise-hand-load.md) of the displayed
[turn](recovery-pivot.md). Fit a rotation around the first spine
joint while preserving pelvis and leg poses. Validate against the
convex support area [^support] on unseen idle phases of both bodies.

# Method

Invert the regional binding. Apply the animated world rotation
times the inverse bind rotation to the offset from the bind joint
to the capsule centre. Add the displayed joint position and remove
the landing origin. Apply the same rotation delta to the capsule
bind orientation. Use the 15 Paris masses and Rapier inertia tensors.
At 30 Hz use 900 for second differences and one quarter of the
60 Hz [spin rate](segment-spin-pressure.md).

Use the same [extension reserve](../oracles/pedestrian-impact.md#extension-reserve-during-the-pivot)
as the client. A change to knee bend affects the segment moments
even when the supporting shoes remain fixed. Refit both rates.
Fit each sign separately at the origin with the mixer. Sample the
idle loop near quarter turns on looks 0, 33, 56, 45 for the first
body and 5, 28, 22, 113 for the second.
Use the 15 interior poses of a 128° pivot. Hold both ends fixed.
Rotate the torso, head, arms and hands together about spine_01.
At each sample subtract the arithmetic mean of low sole points
times the normal force from the two pressure numerators. Divide by
735 N for scale. Use four linearizations with 0.001 radian forward
differences. Within each, run 5,000 coordinate sweeps with a squared
angle penalty of 0.005 and bounds of ±0.30 radians per component.

Then perform twelve further linearizations with 1,200 sweeps each.
At the start of each pass scale the sole polygon to 35% about the
mean contact point. Project the current pressure to the nearest
point of that smaller polygon. Retain the mean for a nonpositive
load. Freeze the resulting targets while computing derivatives and
updating the angles. Evaluate against the original full polygon.
This lets a double support share the correction with nearby samples
that have only one shoe available.

For the [60 Hz replay](../oracles/pedestrian-impact.md#pivot-pressure-between-fitted-poses)
use 3600 for second differences and the full spin rate. Keep the
displayed even samples fixed. Undo the trunk rotation at odd samples
and fit 32 components against the 31 interior pressure targets.
Use the same passes with 32 sweeps per pass and bounds of ±0.32 rad.
The second body adds looks 87, 47, 70 and 64 between the four
original examples. Retain the 30 Hz entry positions where available.

Store the X and Z components in the root frame. At turn entry
measure head and wrist positions from the pelvis in root axes.
Project those nine coordinates onto each segment of the closed
four-pose loop, clamping the fraction to [0,1]. Keep the nearest
projection by squared distance. Use this fraction for the even rotations.
For each intermediate pose subtract the average of its neighbouring
even rotations, wrapping around at the end. Project the incoming
posture onto the finer loop to blend these differences and add
them to the incoming average. Cache both directions until release.
Interpolate periodically by angular travel and apply one world
rotation after the pelvis correction. Blend from the actual pose
when walking resumes. The browser export also undoes this rotation
on a copy of the capsule frames to recover the control.

# Invariants

The starting correction is identity. Each of the two district body indices
has separate tables for both turn directions. Looks 1, 3, 6 and 8
supply no fit samples. Rotation
of the upper body leaves the displayed shoe vertices unchanged.

# Cost

The offline fit uses 30 variables per direction and posture.
The display stores 16 knot curves and 24 midpoint curves of 16 X,Z
pairs with twelve postures. It constructs two 32-pair curves once
at entry and samples one curve per draw.
The oracle sorts C low points and builds a convex hull in O(C log C)
time per sample. It checks every edge and handles a point or line.

# Failure modes

Similar postures can correspond to opposite idle velocities.
The four steps are tuned to 240°/s at 30 and 60 Hz. The controller does
not measure real contact forces. The profile uses common masses
and capsule offsets for both bodies. The check omits friction,
yaw torque limits and the two boundary accelerations. A support
miss rules out the estimated load distribution. A pass cannot
establish full dynamic feasibility.

# Alternatives

The shorter two-step fit pins the middle pose and misses the target
on more frames. A pelvis-only correction ignores upper-body inertia.
The [full comparison](../oracles/pedestrian-impact.md#rendered-pivot-pressure)
reports both.

# Oracle

Use the [rendered pivot replay](../oracles/pedestrian-impact.md#rendered-pivot-pressure)
before changing the table, body assets, turn rate or clip sampler.

# Reuse

Regenerate coefficients for another gait. Compare held-out poses,
head and hand travel, shoe contact and the full support polygon.

[^pressure]: [Zero-tilting moment point](https://scaron.info/robotics/zero-tilting-moment-point.html).
[^support]: [ZMP support area](https://scaron.info/robotics/zmp-support-area.html).
