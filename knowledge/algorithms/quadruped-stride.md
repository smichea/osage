---
type: Algorithm
title: Four-foot crawl from a recovered stance
description: Reserve a repeatable level stride with three planted contacts throughout swing.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/recovery/quadruped.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, recovery, contact]
sources:
  - id: stanford
    resource: https://github.com/stanfordroboticsclub/StanfordQuadruped/blob/master/src/Controller.py
    title: Stanford Quadruped gait controller
  - id: dwb
    resource: https://github.com/ros-navigation/navigation2/blob/main/nav2_dwb_controller/dwb_core/src/dwb_local_planner.cpp
    title: Nav2 DWB local planner
generated: { by: "OpenAI/Codex", at: "2026-12-18T04:30:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

After [righting](quadruped-rise.md) a mechanical quadruped
alongside a vehicle, begin moving while keeping the loaded
feet stationary and staying clear of the chassis.

# Idea

Separate the contact schedule, swing targets and joint solve
as in the Stanford controller [^stanford]. Shift weight along
the heading before lifting one foot. This profile has only
sagittal hinges and cannot shift its trunk laterally with
all feet fixed.

# Method

Use the standing cap bottom as the height datum. Lower the trunk
18 mm for reach during the first transfer and restore it during
the last. Advance 140 mm in 208 intervals at 60 Hz. Over each
16-tick transfer use cubic smoothstep to reach successive fractions
0.23, 0.27, 0.73, 0.77 and 1 of the stride. In the first four
beats hold that position for a 32-tick swing. Move rear left,
front left, rear right and front right in order. For reverse
travel exchange front and rear and negate the distance.

During a swing advance the distal cap with quintic smoothstep
and raise it by 40 mm times 16 t² (1 − t)². Keep all other cap
centres in world space. Apply the cosine law to the thigh and
knee-to-cap vectors. Keep the bind knee branch. Rotate the hip
to align the resulting reach with the sagittal target.
Reject unreachable or out-of-range solutions.

## Departure direction

Use bounded trajectory scoring [^dwb] when both directions are
allowed. Preview up to the requested number of consecutive cycles
in the preferred direction, using a standing entry followed by
rolling entries. Stop the count at the first infeasible cycle.
Score by count with preference breaking ties. If the preferred
direction reaches the horizon, offer it immediately. If its first
cycle fails, the other direction only needs a valid first cycle.
Otherwise compare both counts before offering a reservation.

Check both the frozen hull and the [moving hull](recovery-chassis-forecast.md).
Start successive forecasts 192 ticks apart at touchdown, even
though each plan includes a 16-tick stopping transfer. Only the first
cycle in either direction can reach the reservation callback.
A refusal allows the other feasible direction to be offered once.
A zero horizon makes no request. Discard preview extensions and
repeat all geometry checks at the actual touchdown.

## Rolling continuation

At tick 192 all four feet have reached the new footprint.
The root is still 23% of a stride behind that footprint.
Plan the next cycle there with an entry fraction of −0.23.
Keep the trunk 18 mm below standing height and move through
a single transfer to +0.23. This is the same 0.46-stride
displacement as the middle transfer. Keep the final 16-tick
standing exit on every candidate.

# Invariants

Check the road below low endpoints. Sweep each capsule against
the current hull, predicted hull and nearby walls before calling the reservation
callback. The terminal stance includes the new floor centre and
the original yaw. The vehicle remains under caller control.
On a successful replacement discard the old tail and advance
to frame one of the new plan. On rejection or requested stop,
play the original tail unchanged. Once stopped the pose holds.

# Cost

209 samples of nine poses per candidate. For each obstacle
intersecting the path bounds, up to 1,872 capsule casts.
The moving hull adds up to 1,872 casts per path after box filtering.
A blocked forward stride can require a second plan in reverse.
A preview of H cycles checks at most 2H paths against the current
geometry. It retains up to two first cycles and one temporary path.
The rolling player retains one plan and builds at most one more
per 192 ticks. Each additional 140 mm takes 3.2 s instead of
3.47 s. Stop requests take effect at the next cycle boundary.

# Failure modes

No turning or uneven terrain. Only the associated car is
extrapolated, at constant linear and angular velocity. The host must
keep the reservation clear throughout playback. The pressure
check assumes adequate friction and does not bound motor effort.

# Alternatives

Constant trunk speed leaves positive static margin but misses
the support polygon under [segment acceleration and spin](rise-hand-load.md).
Longer transfers reduce peak acceleration at a cost in travel time.

# Oracle

The [side trial](../oracles/quadruped-side.md#departure-after-cooldown)
compares static margins and checks inferred pressure, continuity,
clearance, support and drift after recovery.

# Reuse

After Recovery::finish call Stance::try_stride with a fixed direction
or Stance::try_departure to rank both directions. Stride::travel
reports the chosen direction.
Display frame zero at the same tick as the preceding end pose.
For continuous travel consume the first plan with Stride::into_crawl.
Advance Crawl::step once per tick with the car at the start of the
tick, before advancing its physics. Supply a level
signal requesting further travel and a callback that replaces
the remaining reservation only on success. Use Crawl::parts for
the displayed pose. Crawl::stopped returns the next standing
stance once the exit transfer has finished.

[^stanford]: [Stanford Quadruped controller](https://github.com/stanfordroboticsclub/StanfordQuadruped/blob/master/src/Controller.py).

[^dwb]: [Nav2 DWB local planner](https://github.com/ros-navigation/navigation2/blob/main/nav2_dwb_controller/dwb_core/src/dwb_local_planner.cpp).
