---
type: Algorithm
title: Predict chassis clearance during recovery
description: Sweep a translating and rotating hull against scheduled limb motion before accepting a rise or a stride.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact]
sources:
  - id: parry
    resource: https://docs.rs/parry3d/0.31.1/parry3d/query/fn.cast_shapes_nonlinear.html
    title: Parry nonlinear shape casting
  - id: approach
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/sweep.rs
    title: First patrol contact
generated: { by: "OpenAI/Codex", at: "2026-12-18T04:50:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A vehicle that clears a standing pose now may cross a limb
before the actor can return to physical control.

# Idea

Extend the [patrol cast](road-patrol-sweep.md) [^approach] to
the scheduled body samples. Continue the chassis at constant
linear and angular velocities about its centre of mass while
each limb follows the segment between its two known poses.

# Method

Scale chassis velocities to a 60 Hz tick. Evaluate its transform
at the start of each interval from the original pose and the
absolute tick offset. Expand its oriented hull's world bounds by
the signed translation and by min(2, |ω|) R plus 10 micrometres
on each side. R is the greatest vertex distance from the local
centre of mass. A vertex's rotational displacement is bounded
by both the arc length and the diameter. Enclose each limb's centre segment
with its radius plus half-segment. For overlapping boxes, cast
both moving shapes over the same unit interval [^parry]. Use the
short quaternion arc for the limb. Reject hits and unsupported casts.

# Invariants

Check all 120 rise intervals and hold the final pose for the
30 cooldown intervals. For a [crawl](quadruped-stride.md) test
208 intervals per candidate. Start each additional preview cycle
192 ticks later because the last transfer can be replaced.
Restart from the observed car pose on each live continuation.
No prediction advances the vehicle or reserves space.

# Cost

One hull bounds calculation per interval, one box comparison
per part and interval, and a nonlinear cast for each survivor.
At most 2,250 casts for a human rise, 1,350 for a machine rise
or 1,872 per stride in addition to fixed geometry checks.

# Failure modes

A turn, suspension motion, braking, acceleration or another
contact can invalidate the forecast. Longer previews compound
the error. The host still needs to keep the reservation clear.
Only the associated chassis is extrapolated.

# Alternatives

A frozen hull alone misses approaches. Endpoint checks can
miss a swept corner during a turn. The machine retains the
frozen hull exclusion as well as the forecast.

# Oracle

See the [moving hull checks](../oracles/quadruped-side.md#moving-hull-forecast)
for a half turn, a delayed arrival and departure timing.

# Reuse

Apply before the world reservation callback with each collision
shape centred on its scheduled pose. Include the standing hold
only while the actor still lacks physical control.

[^parry]: [Parry nonlinear casts](https://docs.rs/parry3d/0.31.1/parry3d/query/fn.cast_shapes_nonlinear.html).
[^approach]: [First patrol contact](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/sweep.rs).
