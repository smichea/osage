---
type: Algorithm
title: Balance and vertical acceleration at foot transfer
description: Adjust pelvis translation to reduce pressure error and vertical acceleration with fixed hand and foot plants.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/matching.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact, animation]
sources:
  - id: pendulum
    title: Linear inverted pendulum model
    resource: https://scaron.info/robotics/linear-inverted-pendulum-model.html
  - id: walking
    title: Walking controller based on linear inverted pendulum tracking
    resource: https://github.com/jrl-umi3218/lipm_walking_controller
  - id: links
    title: Simple Two Joint IK
    resource: https://theorangeduck.com/page/simple-two-joint
  - id: plant
    title: Footskate cleanup for motion capture editing
    resource: https://graphics.cs.wisc.edu/Papers/2002/KSG02/
  - id: fit
    title: OSQP solver
    resource: https://osqp.org/docs/solver/index.html
generated: { by: "OpenAI/Codex", at: "2026-12-18T03:12:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Grounding each sampled pose on the lowest capsule can yield local
mass height peaks that would require the floor to pull downwards.
A positive normal load can still require a pressure point well
outside the support polygon.

# Idea

Clip mass heights to a band around the mean of adjacent samples.
Shift the pelvis horizontally towards the translation that would
cancel the missed moment. Preserve hand and foot plants[^plant] with
a two-link reconstruction[^links]. Keep the corrected path subject
to the existing wall and reservation tests.

# Method

After [entry matching](recovery-entry.md) and horizontal correction,
try the stance extension below. Then compute mass-weighted centre
heights relative to the level road.
Use the matched suffix only. Keep both ends. At each interior sample
with spacing dt seconds, use the average height of its two neighbours
plus or minus 8 dt² / 2 metres. This targets accelerations between
−8 and +8 m/s², leaving some margin below gravity.

Visit samples in order up to six times. Skip samples where the
height excess, free-leg lift and horizontal step are all below 10 μm.
Use the signed distance from the interval to update the pelvis drop
relative to the unmodified pose. Skip a total lowering above 4 mm
or lift above 6 mm. Require at least one foot within 5 mm of the
road. Reject contacts outside the hands and feet before or after
translation. Rebuild any limb whose endpoint starts in that band
or would enter it, always
from its unmodified pose.

## Final stance

Look for the last airborne interval of either foot, bounded by two
plants at least 24 samples apart. Require continuous support by
the opposite foot after the first plant, with no other body contacts.
Estimate the shift direction by summing horizontal steps from
the unmodified airborne interval. Skip if there is no direction.

Keep the trailing foot at its last planted transform until 18
samples before landing. For normalized swing time t, interpolate
towards the current authored foot pose using cubic smoothstep
for the centre and spherical interpolation with the same weight
for the orientation. Add 32 sin(πt) mm of clearance so the
foot lifts before it moves appreciably. Keep every landing and
post-landing foot pose. For normalized time u from the initial
plant to the end of the sequence, offset the body along the
estimated direction by 65 sin²(πu) mm. This returns the body to
the original endpoint with zero derivative of the added shift.

Rebuild both legs as below with angular change limits of 15°
for the stance leg and 32° for the trailing leg relative to the
source links. These bounds apply to the preparatory edit. The
local sweeps keep their three-degree limit. Reject the entire
edit on failed reconstruction, contact during the new swing or
excessive adjacent steps including the final join. The envelope
and timing are empirical and assume a 60 Hz rise. A deliberate
long kick would need a separate motion classification.

## Horizontal step

Use one to three active hand or foot cap endpoints within 5 mm of the floor.
Skip the horizontal step outside this count. With the origin on the
road under the current pelvis, let r be each segment centre and f
its mass times centred acceleration minus gravity. Sum vertical
forces to get F. For F positive, compute the two-component moment
numerator P as the sum of r.xz f.y − r.y f.xz. Project P/F onto
the [support area](rise-hand-load.md) to obtain q. Use the single
point, the nearest point of the segment, or the triangle. For three
points a consistent strict orientation around P/F means the target
is inside. Otherwise use the nearest projection onto the three
edges. This also handles a degenerate triangle.

Translating the whole middle pose by horizontal d moves the normal
lever by d and subtracts 2d/dt² from horizontal acceleration.
Approximate the corresponding change in P by (F + 2H/dt²)d,
where H is the sum of segment mass times height. Take a damped
step 0.85(Fq − P)/(F + 2H/dt²). Clamp accumulated horizontal offset
from the original pose to 12 mm. If either forearm was in contact
at the preceding sample, use 1.6 mm to limit the acceleration at
that fixed sample. Recompute after each sweep because
the planted links move differently and neighbours also change.
The controller ignores spin. The independent measurement includes it.

## Limb reconstruction

Apply the same construction at the elbow with shoulder, elbow
and wrist replacing hip, knee and ankle. Keep the end segment
pose fixed. Let d be the distance from the new
hip to the ankle, and u and v the old thigh and shank lengths between
joint anchors. Require |u−v| < d < u+v. Put the knee at distance
a = (d²+u²−v²)/(2d) along that axis plus sqrt(u²−a²) towards the
old knee projected perpendicular to it. Reject a missing pole.
For each link with old and new unit directions b and c, use the
normalized quaternion (b cross c, 1 + b dot c) to preserve small
rotations. Reconstruct the centre from its proximal anchor.
Then [align the hinge and check ankle rotation](rise-hinge.md).

Skip changes above three degrees per link, upper or lower link
contacts, steps reaching 50 mm for the pelvis or 100 mm for any
segment, and candidates whose height error reaches the larger of
the original excess and 0.2 mm. If the combined edit fails, retry
a significant vertical correction at the previous horizontal position,
requiring strict improvement in height. Update the accepted height
immediately so later passes see the redistribution.

## Forearm or hand support

When translation fails and a hand or forearm is within 5 mm of
the road, consider a hip rotation. Select the foot with greater
clearance three samples ahead to avoid lifting a landing foot.
Require the whole selected leg to clear the contact band before
and after the edit.

With original vertical acceleration a, target at most the smaller
of 21 and a + 0.4 m/s². The second term spreads the impulse into
neighbouring samples. Subtract half this target times dt² from
the current neighbour mean. Let h be the resulting height above
the original mass centre. For positive h, sum mass times offset
from the hip over this leg, then cross that vector with world up.
This is the gradient of vertical mass moment under hip rotation.
Rotate all three segments about the hip along that gradient by
total body mass times h divided by the gradient magnitude, capped
at four degrees. Reject a zero gradient, a height gain of 1 μm
or less, or a violation of the adjacent step limits. Six sweeps
can leave accelerations above the target.

# Invariants

Retain planted hand and foot centres and rotations, joint lengths, the
procedural prefix, landing pose and sequence duration. A foot
already within the contact band stays fixed during extension.

# Cost

For T samples and B segments, O(TB) time with a six-pass cap.
The stance trial stages a suffix of O(TB) transforms. The local
sweeps store initial and current heights and retain the original
pose only at edited samples.

# Failure modes

A nearly straight knee can reject the correction. A hand on the
ground, a large acceleration, or an adjacent step limit can also
leave residual peaks. This does not solve lateral pressure, friction,
strength limits or complete joint range constraints.

# Alternatives

Linear inverted pendulum tracking[^pendulum][^walking] assumes
constant height and ignores changes of angular momentum. During
the rise the mass centre moves vertically and limbs rotate quickly.
A quadratic trajectory fit[^fit] could distribute corrections across
the full sequence. Body height is linear in translation only before
the nonlinear leg adjustment. Tilting the trunk also moves the hands.

# Oracle

See the [foot transfer trial](../oracles/pedestrian-impact.md#vertical-foot-transfer),
the [horizontal trial](../oracles/pedestrian-impact.md#horizontal-foot-transfer),
the [first push](../oracles/pedestrian-impact.md#first-push-with-arm-support)
the [palm release](../oracles/pedestrian-impact.md#last-palm-plant),
and the [final stance](../oracles/pedestrian-impact.md#trailing-foot-release).
Compare the [two-sided trial](../oracles/pedestrian-impact.md#upward-acceleration-and-moment-error) with [pressure bounds](rise-hand-load.md).

# Reuse

Supply ordered, evenly spaced poses of the city human profile before
quantization, the mass and anchor data, and the level road height.

[^links]: [Daniel Holden, Simple Two Joint IK](https://theorangeduck.com/page/simple-two-joint).
[^plant]: [Kovar, Schreiner and Gleicher, Footskate cleanup](https://graphics.cs.wisc.edu/Papers/2002/KSG02/).
[^fit]: [OSQP solver](https://osqp.org/docs/solver/index.html).

[^pendulum]: [Linear inverted pendulum model](https://scaron.info/robotics/linear-inverted-pendulum-model.html).
[^walking]: [LIPM walking controller](https://github.com/jrl-umi3218/lipm_walking_controller).
