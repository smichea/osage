---
type: Algorithm
title: Several openings on one link
description: Find a complete traversal across shifts without duplicating a passage or expanding every tick.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/openings.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [navigation, time, authoring]
sources:
  - id: hours
    title: Opening_hours.js
    resource: https://github.com/opening-hours/opening_hours.js
  - id: sipp
    title: Safe Interval Path Planning for Dynamic Environments
    resource: https://publications.ri.cmu.edu/sipp-safe-interval-path-planning-for-dynamic-environments
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A gate closes between shifts. Travellers may wait for the next one.
Duplicating the gate for every shift can change the link ID, evidence
or itinerary when the author only changes the departure time.

# Idea

Work with a finite union of intervals[^hours]. Unlike a problem with
unsafe waiting locations[^sipp], access changes here affect traversal.
An early arrival can still wait for every crossing a later one could use.

# Method

Retain the original half-open envelope. Omission of the optional
`openings` admits continuous access inside it. An explicit empty list
admits none. Validate each input, clip it to the envelope, sort and
merge disjointly, joining adjacent openings too. Discard intervals
shorter than the base travel time only after merging. To apply another
restriction, walk the two canonical unions together, keeping each
intersection long enough for a full crossing. Advance the interval
that ends first, or both on equality.

For a traveller reaching the origin at tick t, find the first closing
at or after t plus the duration d. All earlier closings fail.
If the [individual duration](door-pace.md) exceeds the base
duration, also skip intervals shorter than d. Within
the selected interval [a, b), both a + d and t + d are at most b.
Depart at max(a, t). Admit arrival exactly at closing. Preserve
the [routing](timed-routes.md) checks on passes and presence.

# Invariants

Only the immutable result of construction uses binary search. Every
opening has positive length, fits the base duration and
is disjoint from all others. Additional restrictions cannot create
a new through route. Membership in several author-supplied intervals
does not duplicate a crossing. Unknown anchors, an invalid envelope
or an invalid interval fail even on an excluded link.

# Cost

Sorting m intervals takes O(m log(m + 1)) time. Intersecting two
normalized sets is linear in their lengths. Store at most one pair
of ticks per remaining opening. The search costs O(log(m + 1) + k)
per scheduled link, skipping k intervals too short for this person.
A continuous link takes constant time.

# Failure modes

The model assumes constant duration and permissions for the same
traveller. Waiting may take the whole remaining visit. A link can
continue to exist even if no complete crossing is available. The
opening itself supplies no inventory, pass or proof of visibility.

# Alternatives

Keep parallel links with distinct IDs when they represent different
routes, different requirements or different evidence. Use safe
interval states when stations themselves can become hazardous.

# Oracle

`cargo test -p osage-world-build` checks every eight-tick calendar,
four durations and all nine departure boundaries. It also compares
all 4,096 pairs of six-tick calendars at three durations, verifies
maximum ticks and asks which starting slot can meet a deadline.

The [CPU comparison](https://github.com/smichea/osage/blob/main/crates/osage-world-build/examples/openings.rs)
checks each departure against the parallel-link graph, then times
4,096 full route queries per sample. On 2026-12-20, release build,
Core i5-1335U, logical CPU 3, 36 alternating pairs after two warmup
pairs. Values are median nanoseconds per query.

| Openings | Parallel links | Single scheduled link | Ratio |
| ---: | ---: | ---: | ---: |
| 1 | 88.27 | 89.27 | 0.99 |
| 4 | 128.74 | 121.30 | 1.06 |
| 16 | 242.06 | 129.82 | 1.86 |
| 64 | 748.78 | 131.28 | 5.70 |
| 256 | 3078.81 | 134.89 | 22.82 |

Run `cargo run --release -p osage-world-build --example openings`.
Each opening lasts five ticks out of eight, travel takes three.
The two-anchor graph isolates the work on a single passage. There
is no demonstrated advantage with a single opening. Construction,
a real network, crowd competition and rendering are outside this
measurement.

# Reuse

Set `Link::openings`, use `Link::restrict_openings` on an author
plan or `Construction::restrict` on the selected topology before
population. A [civil schedule](civil-access.md) is one source of
these windows. `Space::scope` and `Space::route` use the same test.

[^hours]: Opening_hours.js supports interval queries over opening hours.
[^sipp]: Phillips and Likhachev use safe intervals for time-dependent planning.
