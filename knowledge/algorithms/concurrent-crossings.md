---
type: Algorithm
title: Concurrent room crossings
description: Reserve safe departure times for moving squares on fixed room paths and index the forbidden time differences on short courses.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, navigation, scheduling]
sources:
  - id: psipp
    title: Kasaura et al. on prioritized planning with continuous-time conflicts
    resource: https://omron-sinicx.github.io/PSIPP-CTC/
  - id: cbs
    title: Andreychuk et al. on multi-agent pathfinding with continuous time
    resource: https://arxiv.org/abs/1901.05506
  - id: sweep
    title: Hamaluik on swept boxes in relative coordinates
    resource: https://blog.hamaluik.ca/posts/swept-aabb-collision-using-minkowski-difference/
  - id: ratios
    title: Rasmussen on comparing rational numbers without overflow
    resource: https://janmr.com/posts/comparing-rational-numbers-without-overflow/
  - id: prune
    title: Sweep and prune for bounding boxes
    resource: https://mathweb.ucsd.edu/~sbuss/ResearchWeb/EnhancedSweepPrune/SAP_paper_online.pdf
  - id: clock
    title: Fiedler on fixed steps and interpolation
    resource: https://gafferongames.com/post/fix_your_timestep/
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:49:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two people can keep clear of every [standing place](standing-places.md)
yet walk through each other between two samples. Even different
doors can share part of an approach. A common [passage](passage-capacity.md)
of capacity one prevents every overlap, including safe ones.

# Idea

Use the prioritized planning idea of excluding incompatible starts
on a fixed path[^psipp]. Earlier grants stand. An actor can wait
at any reserved endpoint. The question at each directed door is
when the entire crossing can start. Short courses can reuse a
table of forbidden differences between departure times.

# Method

1. Build one trace for each eligible actor and directed door.
   Keep every turn. Divide a straight leg of length T ticks into
   min(T, 64) consecutive spans as evenly as possible, giving each
   extra tick to an earlier span. Sample their endpoints with the
   actual centimetre rounding. Require every eligible course to
   be drawable when the rule is active. Inspecting the plan
   stops here. [Prepare the pair tables](traffic-preparation.md)
   when selecting the program or opening a calendar directly.
2. Store accepted crossings in departure order with the booking
   and link as tie breakers. Extend the search up to the proposed
   arrival. Scan earlier starts backwards until even the longest
   course must have ended. Skip finished crossings. Test all doors.
3. [Merge the two traces](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle/sweep.rs)
   over their common time. For a pair of unit spans subtract the
   moving centres and double each coordinate. On each axis clip
   the relative segment to the closed interval from minus to plus
   the sum of widths[^sweep]. If the two time intervals intersect,
   even at one instant, exclude this start. Compare the rational
   times by cross products, falling back to repeated quotient
   and remainder comparisons on overflow[^ratios].
4. If either span lasts several ticks, compare the two full swept
   rectangles. Monotone coordinates bound every intermediate
   rounded point. For a candidate interval [d+i,d+j) against
   [s,e), integer starts d from s−j+1 through e−i−1 overlap.
   When excluded, retry at e−i. Check opening hours, capacity and
   geometry again. Keep the final geometric witness per evaluated
   link and the number of exclusions in the private audit.
5. For at most 1,024 courses of at most 32 ticks each and at most
   12,288 movements overall, [index the differences](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle/sweep/masks.rs).
   Group movements by ordered endpoints and width. Sweep by the
   leftmost extent on the first axis[^prune], filter by the second
   and apply the same exact test. For a conflicting pair at offsets
   x and y, mark bit 31+y−x in the ordered course pair and the
   reverse bit in the transposed pair. A candidate departing at d
   against a booking at h consults bit 31+d−h. Each hit delays the
   attempt by one tick. Recover the final witness by direct scan.
6. On the [regional clock](scenario-bodies.md), align **all**
   committed points to the nearest sample, ties going to the
   earlier sample. Interpolate between them[^clock]. For region
   rate H, scenario rate L and phase p, the two weights are
   `floor((H−p+floor((L−1)/2))/L)` and
   `floor((p+floor(L/2))/L)`. Normalize by their sum. Aligning
   turns alone can put two actors at different phases of the same
   crossing and lose the clearance.

# Invariants

* Every accepted route reserves its capacity and motion together.
  A [failed replacement](replace-wait.md) restores both. A
  [rebuild](booking-retirement.md) shares the immutable plan.
* Starting a search earlier can only increase the set of starts
  available to that traveller. Waiting preserves the arrival
  ordering needed by [timed routes](timed-routes.md).
* The index is optional. Its presence cannot affect the chosen
  start, the exclusions or the explanation. Other travellers'
  bookings remain private to the authority.

# Cost

For N courses with at most B spans each, traces take O(NB) space.
A crossing insertion or removal can shift O(P) held entries. For
direct sweeps and the one-word index the frontier visits at most
P starts once per link search. Each retry
may check A entries within the longest crossing window, up to P.
A direct pair test costs O(B), a table probe O(1). The final
witness can cost another O(B). For M movement occurrences index
construction takes O(N² + M²) worst-case work and O(N² + M)
space. The retained table uses 8N² bytes, at most 8 MiB.
For longer [walking times](door-pace.md), try [departure
windows](departure-windows.md) up to 512 ticks per course.
The direct method covers plans outside both limits. No pair
test runs on display.

# Failure modes

Long spans can reject a safe departure. The audit marks that
witness conservative. Other exclusions can involve different
people. Fixed priorities can disadvantage later actors. This
covers the declared horizontal squares on generated courses with
uninterrupted grants and samples. Manual links, missing samples,
extra scenery and character animation need separate checks. Test
walking speed when choosing a duration or declare a limit per person.

# Alternatives

A joint planner such as continuous conflict-based search[^cbs]
could revise earlier commitments. The [PSIPP/CTC implementation](https://github.com/omron-sinicx/PSIPP-CTC)
is a reference for precomputation on a roadmap. Here each actor
can have different dimensions, endpoints and rounded motion.
The measurements compare Osage policies and implementations.

# Oracle


```sh
cargo test --locked -p osage-world-build --lib
cargo test --locked -p osage-scenario --test library passages
cargo test --locked -p osage-server --lib scenario::tests::body
cargo test --release --locked -p osage-world-build --lib compare_departure_index -- --ignored --nocapture
cargo test --release --locked -p osage-scenario --test library compare_concurrent_crossings -- --ignored --nocapture
```

The [small control](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths/concurrent.rs)
compares 1,440 requests against an independent enumeration of
starts with a separating axis test. All matched, including 820
with geometric exclusions and 327 refusals. The shift test
compares 24 × 24 × 63 table entries with direct sweeps.
The [host trial](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/body.rs)
checks four moving people over four durations and regional rates
from 7 through 60 Hz with a 7 Hz scenario. All 216 runs stayed
clear between samples. The previous clock rule failed this test.

On 20 December 2026 the [authority trial](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages.rs)
sent 512 opposing requests through one opening between two 30 m
square rooms. Width was 54 cm and the standing gap 6 cm.
The ten-tick trip stresses scheduling at an artificial speed.
Count each touching pair once per affected step. Rotate the
controls and alternate the input order across six release runs
on an i5-1335U with Rust 1.99.

| Rule | Peak moving | Last arrival | Wait ticks summed | Pair contacts per step summed | First step in ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent | 512 | 10 | 0 | 199,187 | 0.57–0.81 |
| Capacity one | 1 | 5,120 | 1,308,160 | 0 | 1.07–1.35 |
| Separate travellers | 14 | 1,102 | 255,441 | 0 | 3.56–6.05 |

The indexed program took 121 ms to construct once, against 26 ms
for the independent control. In a separate paired trial of just
the 512 requests, all admissions and witnesses matched. Across
six alternating runs, direct scans took 74.76–80.83 ms and table
lookups took 3.14–5.63 ms, including witness recovery. Preparing
the 8 MiB table added 69.22–98.40 ms. Including preparation,
five of six single batches took longer. Two identical batches
at the measured rates cover that cost in every pair. These are
CPU timings for one congested layout. Sparse traffic, longer
courses and other machines require their own measurements.

# Reuse

Set `layout.standing_gap_cm` and `layout.separate_travellers`.
Use `Program::traffic` or construct `Traffic::with_standing` from
the same selected space and standing plan. See the [author
control](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#check-opposing-journeys)
for two travellers and both kinds of delay.

[^psipp]: [PSIPP/CTC](https://omron-sinicx.github.io/PSIPP-CTC/).
[^cbs]: [Multi-Agent Pathfinding with Continuous Time](https://arxiv.org/abs/1901.05506).
[^sweep]: [Swept AABB collision using the Minkowski difference](https://blog.hamaluik.ca/posts/swept-aabb-collision-using-minkowski-difference/).
[^ratios]: [Comparing rational numbers without overflow](https://janmr.com/posts/comparing-rational-numbers-without-overflow/).
[^prune]: [Sweep and prune](https://mathweb.ucsd.edu/~sbuss/ResearchWeb/EnhancedSweepPrune/SAP_paper_online.pdf).
[^clock]: [Fix your timestep](https://gafferongames.com/post/fix_your_timestep/).
