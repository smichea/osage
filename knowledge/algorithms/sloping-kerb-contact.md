---
type: Algorithm
title: Contact with a finite sloping kerb
description: Evaluate a rounded foot against the upper edge of a triangular kerb transition.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/street.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: rapier
    title: Rapier character controller
    url: https://rapier.rs/docs/user_guides/javascript/character_controller/
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:44:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A foot can overlap a triangular transition well before its axis
reaches a [flat lip](passy-kerb-step.md). The centre ray then
underestimates support by up to the kerb height.

# Idea

Maximize the foot height required to clear a finite straight edge.
Compare against an independent browser capsule sweep[^rapier].

# Method

Project the axis onto the edge's horizontal direction. Let u be
longitudinal distance, v perpendicular offset, g the vertical grade
and r the foot radius. Reject offsets outside the radius. The sphere
section at the edge has radius R = sqrt(r² − v²). At station t the
required height is h + gt + sqrt(R² − (t − u)²) − r. Its maximum
occurs at u + gR / sqrt(1 + g²), clamped to the segment. Reject a
negative radicand after clamping. Take the maximum with existing
support only when the rise is within the step limit.

On the D-621 browser path, `followPassy` enables the paired strips
and both tapers. Project the destination onto the finite taper and
interpolate its upper height for the existing three capsule sweeps.
Cap the lift at 17 cm. On an uphill avenue face try the tangent with
0.2 mm downward bias before the existing half-skin retry. Keep only a
grounded improvement in forward progress. A half-skin bias alone lost
67 mm along the surveyed approach at walking speed.

D-622 handles authoritative resets on the inclined avenue. A sphere
with a centre directly above a point on a plane of unit normal n
requires vertical clearance (radius + skin) / n.y. If a grounded
stride loses over 5% progress and the contact normals permit walking,
require matching normals and heights on that plane at both ends.
Limit the upward displacement to the skin plus 1 mm. Sweep upward and
along the tangent with the capsule. Reject either obstruction.
This adds two rays and up to two casts on a stalled step.
D-630 includes level avenue faces. D-631 also accepts steep contact
normals on a shared seam when every witness lies within 1 mm of
the same walkable avenue plane, uses the same collider and has a
positive vertical normal. Keep the complete sweep. The
[grid replay](../modules/paris-street-prediction.md) checks a blocked
control on the same initial placement. D-634 admits inclined road
faces (normal y below 0.99999) for this retry and requires both rays
to hit the same collider. Later level-road retries are described below.

The D-623 exporter writes `passy_kerbs: tapered-v1` on the route only
with `--tapered` or its superset `--apron`. The shared walker constructor selects the local lift
and slope retries from that field. Existing routes retain their defaults.

D-644 allows a partial recovery of skin clearance on the level
avenue when the foot penetrates by at most one skin. Keep the 9 mm
lift cap and both capsule sweeps. On the delayed Rue des Eaux
correction this recovers 66.66 mm without motion through the test
wall. The incline still requires the complete lift.

D-646 permits a second check when the controller loses grounding,
deflects upward by over one skin and loses over 5% progress on the
tapered visit. Require a horizontal road directly under the axis
within 1 mm and test all witnesses including normals that would
ordinarily pass the climb test. Each must have an upward component
and belong to that same plane and collider. Require both end rays
on the horizontal road and sweep the capsule upward and forward.
Keep the controller result when either sweep is blocked. The added
cost in this branch is a floor ray plus the tangent queries above.

D-648 admits the quay when both rays agree on a walkable plane.
For a grounded level road with less than 10% progress and a failed
ordinary witness check, bound the horizontal reach of the capsule
by radius plus requested stride plus skin. A second bridge contact
in the pinned run reported a point over 100 m away. Ignore such
out-of-reach positions only after confirming the road collider,
positive vertical normal and finite coordinates. Require at least
one local walkable contact, all local witnesses on the plane, the
foot within 1 mm and both D-646 casts. This is a separate retry.
Airborne deflections still require every witness on the plane.

D-649 also checks a grounded, collision-free downward request
greater than one skin while moving on the tapered visit. If the
foot starts within 1 mm of the horizontal road, try the same
two-ray and two-cast tangent before the foot becomes embedded.
On the reverse deck run the prior sweep dropped 12.725 mm
through the plane, too far to recover in the next 9 mm lift.

D-651 applies the reachable-witness test below half-stride
progress on a grounded road. Only this branch admits initial
positive separation up to the skin. Retain the 1 mm limit for
penetration and for the D-646 and D-649 branches. The filtered
chain reset check replays four strides, then repeats the last
stride with a wall.

On the same ordered links and contact mesh, the largest horizontal
target error on each of the 4–47 and 4–19 chains fell from 49.746
to 25.507 mm. Both passed all eight schedules before and after.
All 176 individual grid schedules still passed. This measures
tracking accuracy only. Additional cast time was not isolated.

D-656 also tests a downward request greater than a skin when
every collision is a walkable contact on the same level road.
Use the D-646 plane checks without dropping distant witnesses.
The delayed D-652 input 8096 previously dropped 12.725 mm
through the deck with one such witness. The new reset test
restores the skin and checks the same stride against a wall.
D-667 uses the same witness test for a grounded rise above one
skin. On reverse input 14186 in the Passy to Cygnes trial the
initial 11.453 mm lift preceded a 23% stride. The revised sweep
restores the skin and the following step ends within 1 mm of
its grid sample. With a wall the first stride stops at 22.22 mm.
The separate [avenue check](passy-axis-support.md) cannot replace
a required level road ray.

# Invariants

A missing cell stays missing. Reversing the endpoints preserves
the contact. The browser still requires a cast against actual
geometry. Edge proximity only selects where to try the cast.

# Cost

One projection per edge and up to two square roots per nearby
candidate. The experimental Passy header adds two endpoint pairs.
The browser option adds a floor normal query during movement and an
extra controller sweep on ascending avenue faces.

# Failure modes

The model covers the upper line of a vertical triangle. It cannot
establish support on an entire pavement, verify headroom or represent
multiple floors. The parser rejects a zero horizontal span and
grades steeper than one in magnitude.

# Alternatives

The flat-strip control misses the taper. Sampling at millimetre
intervals provides an independent test at higher cost.

# Oracle

The [Passy crossing trial](../oracles/grenelle-route-geometry.md#passy-kerb-crossings)
compares both directions and speeds. Rust tests check both endpoint
orders, sampled contacts, radius, holes and step limits.

# Reuse

Export only measured upper edges next to an existing walk surface.
Check the ground and the capsule trajectory independently.

[^rapier]: [Rapier character controller](https://rapier.rs/docs/user_guides/javascript/character_controller/).
