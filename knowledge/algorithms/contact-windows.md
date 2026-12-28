---
type: Algorithm
title: Exact proximity along two trajectories
description: Find every tick of contact between separately rounded moving anchors without expanding a long visit.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/frames/contact.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [geometry, navigation, scheduling, motion]
sources:
  - id: mobility
    title: MobilityDB temporal distance
    resource: https://mobilitydb.github.io/MobilityDB/master-dev/group__meos__geo__rel__temp_gad4ea353a41bc88ef38264425958f8556.html
  - id: gis
    title: PostGIS ST_3DDWithin
    resource: https://postgis.net/docs/ST_3DDWithin.html
  - id: dda
    title: University of Illinois CS 418 on DDA and Bresenham
    resource: https://courses.grainger.illinois.edu/cs418/fa2025/text/dda.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:06:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A quay and a moving deck may come into reach, separate and meet
again. Testing only at the two ends of a visit can miss an entire
opportunity. Checking every elapsed tick can dominate construction.

# Idea

Synchronize the segments as in temporal distance predicates[^mobility].
Use a bounding box test[^gis] to accept or reject a whole span
whenever the rounding bounds prove one answer. Resolve difficult
short spans with exact integer stepping[^dda].

# Method

Partition time at the union of both tracks' key ticks. Each tick
belongs to exactly one common span. In each axis, each rounded
coordinate stays between the corresponding endpoint positions.
Subtract the two coordinate bounds to enclose the relative offset.
Within this span the ideal relative displacement is linear.
Each rounded displacement differs from the ideal by at most half
a centimetre. The difference of two rounded displacements has
at most one centimetre of error. Interpolating two rounded
differences costs at most one more centimetre. Intersect the first
enclosure with the extrema of the endpoint differences expanded
by two centimetres. Where both key times and both offsets on an
axis agree, use the exact constant difference of the bases.

Compute the distances of the nearest and farthest points of the
box to zero. If the nearest point is outside the inclusive radius,
discard the span. If the farthest is inside, append it. Otherwise
bisect, or examine each tick for a span of at most 64 ticks. Merge
touching ranges as they are emitted.

For a short scan, store the exact signed displacement as a floor
and a nonnegative remainder. Split its per-tick change the same way.
Add the two floors and carry one unit when the incoming remainder
reaches the complement of the current remainder. This avoids
overflow when the denominator is close to 2⁶⁴. Round to the nearer
integer. On equality choose the upper one iff the floor is
nonnegative. Add the base coordinate only after rounding.

# Invariants

Every answer is identical to `Frames::within` at each tick.
The work limit counts tested ranges and individual scan samples.
An incomplete search never returns an interval list. A shared
translation or two static anchors need one distance check.
Different trajectories with the same rounded endpoint distances
can still separate in the middle.

# Cost

For K common segments, N classified spans or scan samples and R
output intervals, construction takes O(K log(A + K + 1) + N)
time for A anchors. The recursion depth is at most 64 and extra
storage is O(R + 1). In the worst case N and R grow linearly
with the number of ticks.

# Failure modes

A missing anchor or insufficient work budget fails explicitly.
The predicate is about integer ticks in a local Cartesian frame.
It cannot certify continuous contact between ticks, permission
to board, low relative velocity or accurate source coordinates.

# Alternatives

MobilityDB solves distance equations for synchronized continuous
segments. The rounded positions of [Osage frames](moving-anchors.md)
can differ at the threshold. D-940 subdivided all the way down
to one tick and cost more than a scan for dense alternation.

# Oracle

`cargo test -p osage-world-build frames::contact` compares 20,000
short pairs and radii to point queries, including separate rounding.
It also tests independent three-dimensional turns, 88,064 steps
from different positions in a segment, full-width coordinates,
the maximum horizon, equal translations and exact budget boundaries.

`cargo run --release -p osage-world-build --example contact`
compares a public point query per tick to the complete interval
query after checking every interval for equality. Median times
in microseconds, Core i5-1335U, logical CPU 3, 2026-12-20, 65,536
ticks, 36 alternating pairs after two warmup pairs. Each fast query
under 512 checks ran 128 times per measurement.

| Motion | Intervals | Checks | Scan | Interval query |
| --- | ---: | ---: | ---: | ---: |
| Passing a fixed anchor | 1 | 167 | 1667.433 | 2.868 |
| Converging | 1 | 167 | 2875.019 | 3.834 |
| Equal movement on one axis at the threshold | 1 | 1 | 3020.469 | 0.089 |
| Alternating due to rounding | 32,768 | 67,583 | 3034.974 | 817.276 |

In separate exploratory builds the last case took 9,947 µs with
full subdivision and 2,102 µs with direct interpolation over short
spans. These are CPU comparisons on four synthetic curves, with
no claim about the speed of a whole scene or an external database.

# Reuse

Call `Frames::contact(from, to, radius_cm, max_tests)`. Include a
separate bound on endpoint uncertainty when selecting the radius.
Translate the result to [traversal windows](scheduled-links.md)
only after defining which ticks of the trip must be in reach.

[^mobility]: MobilityDB temporal within-distance relationship.
[^gis]: PostGIS 3D within-distance predicate and box filtering.
[^dda]: CS 418 rational stepping using integer arithmetic.
