---
type: Algorithm
title: Admission to shared passages
description: Route around a full opening and reserve each crossing across all directions on the same calendar.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [navigation, scheduling, missions]
sources:
  - id: silver
    title: David Silver on cooperative pathfinding
    resource: https://www.davidsilver.uk/wp-content/uploads/2020/03/coop-path-AIWisdom.pdf
  - id: w9
    title: w9 pathfinding reservation table
    resource: https://w9-pathfinding.readthedocs.io/stable/mapf/ReservationTable.html
  - id: cumulative
    title: Google OR-Tools scheduling and cumulative constraints
    resource: https://github.com/google/or-tools/blob/stable/ortools/sat/docs/scheduling.md
  - id: sipp
    title: Phillips and Likhachev on safe interval path planning
    resource: https://publications.ri.cmu.edu/sipp-safe-interval-path-planning-for-dynamic-environments
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:33:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A messenger and a visitor can each fit through a narrow doorway.
Individual [clearance](load-clearance.md) and [opening hours](scheduled-links.md)
say nothing about whether they can use it at the same time.
A straight wait for the nearest door may miss an earlier detour.

# Idea

Plan each trip around the commitments already granted[^silver].
Use a capacity shared by several directed links[^cumulative].
Skip saturated time intervals[^sipp] during the route search.
Compare to explicit time and edge constraints[^w9].

# Method

1. Give each constrained link a passage ID and positive integer
   capacity. Both links of a generated door inherit the same pair.
   Reject different capacities on active links for one ID.
2. Keep two ordered maps per used passage. The first maps a
   boundary tick to the set of occupants from there until the next
   boundary. The second maps the start of each maximal interval
   at capacity to its exclusive end. Two touching full intervals
   merge even if every occupant changes.
3. Gather the actors' decisions privately. Resolve them in the
   world's chosen order. The reference authority orders requests
   first by tick, then actor ID. Each search sees a fixed calendar.
4. During [timed routing](timed-routes.md) find the next legal
   crossing [d, a) under the link's own schedule. Find the last
   full interval [s, e) starting before a. If absent or e ≤ d,
   accept this candidate. Otherwise try the schedule again from e.
   Every departure in [d, e) would overlap [s, e) because duration
   is constant and positive for this actor on this link. Other
   actors can have [different durations](door-pace.md). Check
   the same actor's duration on every retry.
5. For each jump record the attempted link, passage, d, s, e and
   the bookings occupying e − 1. This private boundary witness
   can come from an evaluated alternative. Earlier parts of the
   interval may have different occupants. The reference world's
   [audit](scenario-supports.md) cites the corresponding requests.
6. Only after finding a complete route, reserve its crossings.
   For each crossing split both endpoints in the first map,
   copying the preceding occupant set or using an empty set.
   Insert the actor and request tick into each covered span. On
   reaching capacity insert the span into the second map, joining
   adjacent neighbours. On release erase that occupant, subtracting
   newly freed spans from the second map. Remove redundant boundaries.
7. For [a changed order](replace-wait.md) check the actor, original
   tick, origin and first departure. Remove only that journey during
   the query. On failure put it back unchanged. Staying at the origin
   releases it without an arrival event. Other travellers keep their
   slots. [Retire](booking-retirement.md) completed journeys.

# Invariants

Each actor occupies one unit throughout [departure, arrival).
An arrival can coincide with another departure. Waiting at an anchor
is unrestricted. There is no charge for a zero-length itinerary.
The same route cannot overlap itself. Earlier arrival still dominates
later arrival. A full passage cannot create an earlier opportunity.
[Scope](mission-scope.md), placement and required trips remain
independent bounds before decisions. Occupants and future departures
are private to the authority.

# Cost

For B occupancy boundaries, U full intervals, C capacity and K
covered spans, an edit costs O((K + 1) log(B + 2) + K log(C + 1) + C)
including boundary copies and merges. Storage can reach O(BC).
An availability probe costs O(log(U + 2)). Each jump additionally
requires a schedule probe, O(log(B + 2) + C) witness work and
O(C) receipt space. A link without a limit needs no capacity
calendar. [Movement reservations](concurrent-crossings.md) can
apply independently.
The [512-person comparison](booking-retirement.md#oracle) includes
the authority, snapshots and retirement.

# Failure modes

A traveller may have no route within their stay. A request can occupy
a later slot ahead of someone who reaches the opening earlier. The
reference priority can disadvantage higher IDs. The method reserves
the entire link even if the opening is only one part of it. It cannot
model overtaking or changing speed during a reservation.
Use a separate [standing
plan](standing-places.md) for the visual positions of people at rest.
A capacity of one protects a shared aisle only when all journeys
using it participate in the same reservation. For [concurrent
room crossings](concurrent-crossings.md), use `Traffic::with_standing`
with the corresponding space and plan. Each geometric delay
requires a fresh check of the hours and available capacity.

# Alternatives

Static independent routes suit unrestricted crossings. A joint
constraint solver can change many future itineraries together.
A time-expanded table is an exact small control. It grows with
the represented time. Unsafe waiting anchors require more states.

# Oracle

On 20 December 2026 run

```sh
cargo test -p osage-world-build --lib tests::traffic -- --nocapture
cargo test -p osage-scenario --test library passages::
cargo test -p osage-server --lib two_way_reservations
```

All 36,864 queries agreed with an independent expansion over
12 ticks, three capacities, two pass sets, two widths and all 256
eight-tick saturation patterns. Compared with travelling alone,
9,972 arrivals were later, 1,344 trips became impossible and 7,314
routes changed links. The last count can overlap the first.
Another 10,125 combinations of three short intervals and three
capacities check removal and rebuilding at every boundary.
A separate interval spanning almost the full unsigned tick range
takes one jump before rechecking a later opening.

In the [two-room authority](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages.rs)
the same report reaches a runner at tick 4. With opposing traffic
the runner arrives at 8 with capacity two and at 12 with capacity
one. The order and perceptions agree. The deadline at 9 changes
outcome. All 25 archive cuts resume to the same ending and reject
the other capacity. A longer crossing yields arrival 16 by detour
versus 18 by waiting. A [regional test](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/body.rs)
checks four seats at 7, 30 and 60 Hz with accepted and refused
changes. The time-expanded check compares semantics. It gives no
speed ranking against the cited planners.

# Reuse

Set `passage` on a link or door, for instance
`{"id":8,"capacity":1}`. Inspect `Space::passages`. Create one
`Traffic` per run from the shared space. Supply requests in
nondecreasing tick order and call `finish` on arrival. Use
`pending_from(t)` to retain exact trips still due at or after t.
The caller authorizes the role and provides its actual origin.

[^silver]: [Cooperative pathfinding](https://www.davidsilver.uk/wp-content/uploads/2020/03/coop-path-AIWisdom.pdf).
[^w9]: [ReservationTable](https://w9-pathfinding.readthedocs.io/stable/mapf/ReservationTable.html).
[^cumulative]: [Cumulative constraints](https://github.com/google/or-tools/blob/stable/ortools/sat/docs/scheduling.md).
[^sipp]: [Safe Interval Path Planning](https://publications.ri.cmu.edu/sipp-safe-interval-path-planning-for-dynamic-environments).
