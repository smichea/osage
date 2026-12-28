---
type: Algorithm
title: Sagittal pressure from moving rigid segments
description: Estimate the pressure required by a sampled articulated motion, including spin about each segment centre.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, contact, animation]
sources:
  - id: caron
    title: Zero-tilting moment point
    resource: https://scaron.info/robotics/zero-tilting-moment-point.html
  - id: passive
    title: Passive rig collider masses
    resource: https://github.com/smichea/osage/blob/main/crates/osage-dynamics/src/rapier.rs
generated: { by: "OpenAI/Codex", at: "2026-12-17T07:06:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a [rise](grounded-rise.md) the torso rotates while its centre
moves. Estimating ground support from the acceleration of segment
centres alone omits the torque needed to rotate each segment.

# Idea

Project the Newton–Euler moment balance onto the horizontal axis
normal to the plane of motion.[^caron] Keep the centre accelerations
and add the derivative of each segment's spin momentum. Use the same
body-fixed inertia as the passive simulation.[^passive]

# Method

Let f be the horizontal unit heading, y the upward unit vector and
n = f × y. Place the origin on the floor beneath the pelvis. Work
with world positions for all differences. For each centre p, compute
the centred second difference at 60 Hz. The required contact force
contribution is F = m(a + 9.81y). Sum F · y to obtain the normal load.
The orbital moment contribution is (p × F) · n, with p now measured
from the chosen floor origin.

For consecutive normalized orientations a and b, choose the sign
of b so that a · b is nonnegative. Convert a⁻¹b to a rotation vector
and divide by the sample period. This angular velocity is in local
coordinates. Multiply by the local inertia tensor, then rotate the
result into the world with the normalized sum a + b. This approximates
the spin momentum midway between samples.

Difference consecutive midpoint momenta divided by the period.
Add their projection along n to the orbital moment sum. Divide by
positive normal load to get the required pressure location along f.
Measure its distance outside the projected span of supported capsule
ends. For the rise trial a cap qualifies within 5 mm of the floor.
Report unloaded samples separately.

# Invariants

Equivalent quaternion signs give the same result for turns below
half a revolution. Changing the horizontal origin translates the
pressure location and the support interval equally. Under constant
orientation the spin contribution is zero. At constant angular
velocity it can remain nonzero for an anisotropic shape.

# Cost

For B bodies and T samples the work is O(BT). Cache B local tensors.
Three consecutive poses suffice for one estimate.

# Failure modes

A nearly zero normal load amplifies noise. Centred differences
magnify sampling and rounding errors. A rotation beyond half a
turn per sample aliases to a shorter turn. The comparison assumes
a level floor and gravity as the only external force besides support.
It cannot establish lateral balance, available friction, joint
strength or whether a sliding contact can supply the reaction.

# Alternatives

Static mass projection needs one pose. A point-mass approximation
also captures centre acceleration. Both remain useful controls
when interpreting sensitivity to spin.

# Oracle

The [segment rotation trial](../oracles/pedestrian-impact.md#segment-rotation-results)
checks constant and accelerating turns, rotated headings, quaternion
signs and an oblique axis with nonuniform inertia.

# Reuse

Use uniformly spaced simulation poses before packet quantization.
Adapt both difference operators if the rate changes. Supply mass
centres and tensors in the same local frames as the orientations.

[^caron]: [Stéphane Caron, Zero-tilting moment point](https://scaron.info/robotics/zero-tilting-moment-point.html).
[^passive]: [Rapier collider construction](https://github.com/smichea/osage/blob/main/crates/osage-dynamics/src/rapier.rs).
