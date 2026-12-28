---
type: Algorithm
title: Walking time through a room
description: Fit individual speed limits to reserved door paths and use their actual durations for placement, routes, access, bookings and replay.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/standing/course/pace.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, navigation, scheduling]
sources:
  - id: sumo
    title: Eclipse SUMO non-interacting pedestrian model
    resource: https://github.com/eclipse-sumo/sumo/blob/main/src/microsim/transportables/MSPModel_NonInteracting.cpp
  - id: scaling
    title: Lynch and Park on paths and time scaling
    resource: https://modernrobotics.northwestern.edu/nu-gm-book-resource/9-1-and-9-2-point-to-point-trajectories-part-1-of-2/
  - id: totg
    title: MoveIt time parameterization
    resource: https://moveit.picknik.ai/main/doc/examples/time_parameterization/time_parameterization_tutorial.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A ten-tick crossing can take two people over different distances.
A person using a longer aisle can be promised an impossible
meeting. Slowing only their displayed body would let them speak
in the destination room while still in transit.

# Idea

Use individual speeds to budget traversal time[^sumo] and
separate the geometric path from its timing[^scaling]. Keep the
[reserved approach](standing-places.md) exact at every turn.
Round the duration of each leg upward before reserving a door.

# Method

1. After applying dated restrictions, find the initial placement
   with the authored link times. A speed limit can only increase
   a duration. When a paced role has a mandatory trip, keep the
   eligible starting anchors of **all** roles, since rematching
   one role can move another. Take the union of reachable places
   from these starts at the original times. Deduplicate anchors.
   Otherwise use the assigned start. Freeze this grid.
2. Build the ordered path to each usable door. For a horizontal
   displacement (dx, dy) in centimetres, frequency f and positive
   speed v in cm/s, choose the smallest integer t ≥ 1 satisfying
   `(v t)² ≥ (f dx)² + (f dy)²`. A 64-bit distance multiplied by
   a 32-bit frequency can need 96 bits. If the squares or their
   sum overflow 128 bits, divide each absolute product by v to
   get quotients a, b and remainders r, s. The exact squared
   duration is

       a² + b² + 2(ar + bs)/v + (r² + s²)/v²

   Check the integer sum of squares. Overflow already proves
   that no duration fits. Split the cross term by v and combine
   only its remainder with the final fraction. Round the sum up,
   take its integer square root and add one for a non-square.
   Reject an unrepresentable result or total.
3. [Time the crossing](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/standing/course.rs)
   for at least the sum of those minima and at least the authored
   door time. Apportion any spare ticks by the standing plan's
   original rule. Mirror the timed path for reverse travel. A
   paced crossing requires drawable geometry.
4. Save the durations by person and directed link. Re-evaluate
   [placement](cast-placement.md) when alternative starts were
   reserved. Check all mandatory trips again. A slower leg can
   fit a later opening even when the first two are too short.
   Use the same duration in [independent routing](timed-routes.md),
   [scope](mission-scope.md), every calendar retry and the
   [continuous sweep](concurrent-crossings.md).

# Invariants

* A lower bound on travel time never shortens a crossing.
  One duration applies throughout a given search. A traveller
  arriving earlier can wait at a permanent place.
* No alternate starting point or order moves anyone's reserved
  place within the same plan. A build can reserve unused places.
* A private speed changes the actor's opportunities. It grants no
  role access to another person's attributes or booking.
* Unspecified speeds preserve the original door times. A manual
  link always keeps its own duration.

# Cost

With at most nine legs per course the calculation costs constant
work per course and one stored time per eligible paced direction.
A role with mandatory travel can require a second matching, one
reachability search per distinct possible start per role and more
standing positions. Looking up the duration costs logarithmic time.
Finding the next opening can scan all later, shorter openings.

# Failure modes

A low tick frequency can make a short leg much slower. This is a
limit on nominal horizontal speed between corners. Centimetre
rounding, tracking and rendering can alter instantaneous speed.
Turning, acceleration, gradients and foot placement are separate
problems. Allocating the union of reachable places can reject a
cramped plan even when one particular assignment would fit.

# Alternatives

A constant link time is adequate for abstract travel. Rounding
the whole length once can lose a required turn. MoveIt TOTG[^totg]
also accounts for acceleration and can alter the path within a
tolerance, which would require new clearance checks here.

# Oracle

```sh
cargo test --locked -p osage-world-build --lib
cargo test --locked -p osage-scenario --test library passages::pace
cargo test --release --locked -p osage-scenario --test library compare_door_paces -- --ignored --nocapture
```

All 32,768 small leg budgets match integer enumeration. Large
3–4–5 triangles check the quotient method at the clock limit.
The [assignment and hours tests](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths/concurrent/paced.rs)
also cover a displaced role, an infeasible cast, closing equality
and a stay ending on the arrival tick.

In the [runner trial](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages/pace.rs)
the same message at tick 4 leads to arrival at 8 without a speed
and at 11 with 90 cm/s at 1 Hz. The objective changes from met
to expired. Under shared limits one and two, replay from all 25
cuts agrees with the original. The other build refuses the save.

On the [512-person trial](departure-windows.md#oracle), the
ten-tick control exceeded the four selected speeds on all 3,432
legs. Pacing reduced violations to zero. Rounding the total
duration once would leave 511 trips short by 1,092 ticks in
aggregate. The last arrival increased from 1,102 to 13,582.
This test compares the timing choices within Osage. The speeds
are synthetic and the test supplies no external pedestrian data.

# Reuse

Set `door_speed_cm_s` on a fixed person or generated role. Keep
the space and standing plan returned by `populate_rooms` together.
Inspect the [author example](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#change-one-persons-pace)
before choosing the clock and deadline.

[^sumo]: [SUMO pedestrian timing](https://github.com/eclipse-sumo/sumo/blob/main/src/microsim/transportables/MSPModel_NonInteracting.cpp).
[^scaling]: [Modern Robotics on time scaling](https://modernrobotics.northwestern.edu/nu-gm-book-resource/9-1-and-9-2-point-to-point-trajectories-part-1-of-2/).
[^totg]: [MoveIt time parameterization](https://moveit.picknik.ai/main/doc/examples/time_parameterization/time_parameterization_tutorial.html).
