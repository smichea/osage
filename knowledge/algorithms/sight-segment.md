---
type: Algorithm
title: Sight along a closed segment
description: Determine whether a fixed opaque box blocks two moving anchors at a tick.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/sight.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [geometry, simulation, authority]
sources:
  - id: pbrt
    title: Physically Based Rendering, fourth edition, section 6.1.2
    resource: https://pbr-book.org/4ed/Shapes/Basic_Shape_Interface
  - id: barnes
    title: Tavian Barnes on boundary cases for ray and box intersections
    resource: https://tavianator.com/2022/ray_box_boundary.html
  - id: acoustic
    title: Finite segment clipping in the Osage acoustic reader
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/paging/channels.rs
  - id: cgal
    title: CGAL on outer and inner offsets
    resource: https://doc.cgal.org/latest/Minkowski_sum_2/index.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:54:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A lookout may see a target only after passing an obstruction.
Range alone cannot distinguish a clear path from a blocked one.
The authority needs the same answer when replaying a tick.

# Idea

Clip a closed segment against three pairs of parallel planes[^pbrt].
Treat a single shared point as contact[^barnes].
Compare rational parameters exactly for integer centimetre positions.
Bound uncertain positions with an outer and inner offset[^cgal].

# Method

Look up both [moving anchors](moving-anchors.md) at the same tick.
Require both positions and check their inclusive three-dimensional range.
Visit fixed world boxes by ascending ID.

For each box, start with the parameter interval [0, 1].
Along each axis intersect the closed coordinate span of the segment
with the box span. An empty intersection rejects the box.
If the coordinate is constant, continue to the next axis.

Order the clipped coordinates by distance from the start.
Divide each distance by the absolute difference between the two
endpoint coordinates, keeping the quotient as a fraction.
Intersect this interval with the running one by taking the later
entry and earlier exit. Compare fractions by cross multiplication.
If the exit precedes the entry, reject the box.
A surviving interval after all axes establishes contact. The same
`intersects_box` helper clips sight lines in three dimensions and
[loads against jambs](loaded-doorways.md) in two.

For uncertain endpoints take the larger error radius e. At parameter t
the displacement is (1 − t) times the first error vector plus t times
the second. Each component lies in [−e, e]. A nominal intersection
with a box shrunk on every face by e therefore proves a block at that
same parameter for every allowed segment. A miss against every box
expanded by e proves a clear path. Otherwise return `Uncertain`.
Use signed 128-bit bounds until clipping to the nominal segment.
Reject empty insets before narrowing to the coordinate type.

# Invariants

Every numerator and denominator fits in an unsigned 64-bit integer.
Each cross product fits in an unsigned 128-bit integer.
For exact inputs, endpoint, edge, point and face contacts block sight.
The lowest ID with a proven block wins even if another obstacle is
nearer or a lower ID has a possible block.
Reversing the segment preserves the result.

# Cost

For B boxes and E evidence references, construction uses O(B log(B + 1) + E)
time and O(B + E) storage. The exact visibility query reads both positions
twice through the shared range check. Occlusion takes one segment test
per visited box for exact inputs and at most two for uncertain endpoints.
Both use constant scratch space.

# Failure modes

Construction rejects duplicate IDs, reversed bounds and empty evidence.
The caller resolves the evidence. Missing positions yield `Unavailable`.
Distance failure yields `OutsideRange` before testing obstacles.
`Clear` says nothing about light, attention or atmospheric conditions.
An exact target on its own opaque panel is blocked.
With a positive error a thin panel has an empty inset. The result can
remain undecided even when all segments actually cross the panel.
The test assumes the barriers themselves have exact bounds.

# Alternatives

The [acoustic reader](paged-acoustic-rays.md) widens floating-point
intervals to retain candidates for a later triangle test[^acoustic].
Here a false positive would suppress a direct observation.
D-869 trades a linear scan for an exact decision on small box lists.
A hierarchy could accelerate large scenes if it preserves ID priority.
D-892 uses a cube containing the positional error ball. This avoids
curved offsets but can leave more cases undecided near corners.

# Oracle

Run `cargo test -p osage-world-build sight::tests`.
The [grid comparison](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/sight.rs)
found zero disagreements over 173,089 segment and box pairs.
An intersection contains an endpoint or a face crossing. When axis
differences are at most two, every crossing lies on a half step.
For differences up to four, sampling every twelfth step suffices.
Other tests cover the full signed coordinate span, a one-centimetre
miss, a moving observer, ordering and malformed input.

For 2,187 configurations with one centimetre of error, the test
enumerates 27 integer displacements at each end independently.
None of the 1,594,323 perturbed segments contradicted a definite answer.
The grid produced 324 clear, 132 blocked and 1,731 undecided cases.
The grid includes displacements outside a unit ball and inside the
bounding cube. The continuous guarantee follows from the convex bound.
No throughput comparison was made.

# Reuse

Build `SightLines` once for a fixed set of opaque barriers.
Query `visibility` with observer and target anchor IDs, tick and radius.
For [uncertain points](place-binding.md), classify range separately
and call `occlusion` with both positions and their larger error.
Only a definite range pass and clear path jointly establish visibility.
A caller can record the blocking ID or separately decide which
observations reach a character.

[^pbrt]: [PBRT ray and bounds intersections](https://pbr-book.org/4ed/Shapes/Basic_Shape_Interface).
[^barnes]: [Barnes on ray and box boundaries](https://tavianator.com/2022/ray_box_boundary.html).
[^acoustic]: [Acoustic segment test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/paging/channels.rs).
[^cgal]: [CGAL Minkowski sums and insets](https://doc.cgal.org/latest/Minkowski_sum_2/index.html).
