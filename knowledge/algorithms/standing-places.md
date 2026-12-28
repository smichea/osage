---
type: Algorithm
title: Standing places and clear aisles
description: Precompute a private endpoint per reachable room and a swept path to every usable door without moving other people when a booking changes.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/standing.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, presentation, geometry]
sources:
  - id: queues
    title: JuPedSim stages and routing
    resource: https://jupedsim.org/stable/concepts/routing.html
  - id: endpoints
    title: Ma et al. on lifelong multi-agent pickup and delivery
    resource: https://aamas.csc.liv.ac.uk/Proceedings/aamas2017/pdfs/p837.pdf
  - id: avoidance
    title: Optimal reciprocal collision avoidance
    resource: https://gamma-web.iacs.umd.edu/ORCA/
  - id: shortcuts
    title: Theta* and post-smoothed grid paths
    resource: https://arxiv.org/abs/1401.3843
  - id: ticks
    title: United States Census Bureau on Hamilton apportionment
    resource: https://www.test.census.gov/about/history/historical-censuses-and-surveys/census-programs-surveys/decennial-census/methods.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:33:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [shared passage](passage-capacity.md) can serialize 512 crossings
while showing 256 people at each of two points. Moving their endpoints
can leave a traveller walking through everyone else. A conversation,
a sighting and the schedule still use the same logical rooms.

# Idea

Reserve waiting positions[^queues] at build time. Keep a route
between endpoints clear of all the other endpoints[^endpoints].
This allows an absent actor or a cancelled booking to leave an
empty place without making anyone else move.

# Method

1. After [room construction](room-construction.md), scheduling and
   placement, run the [earliest arrival search](timed-routes.md) per
   resident from entry to departure, excluding traffic. Record every
   usable direction including those losing a route tie. Before a
   [paced rematch](door-pace.md) cover each distinct eligible start
   at base link times, even if some places remain empty. Anyone able
   to enter a selected room needs a declared [size](load-clearance.md).
2. In each nonempty room set the pitch to the largest width W there
   plus the author's positive gap. Inset the grid at least
   `floor(W/2) + 1` cm on each side. Centre the grid and reserve the
   perimeter and every third interior row as aisles. Pick the axis
   admitting more places, preferring X on ties. Fill the central rows
   in actor ID order and centre an incomplete row. A shortage stops
   the build. Store only assigned cells.
3. For each usable door connect both places via their neighbouring
   aisle, the perimeter and the midpoint of the opening. Use the
   nearer perimeter route when the aisle runs parallel to the wall.
   Generate the increasing direction once. The reverse samples that
   route in reverse time, including height and rounding ties.
4. Try shortcuts[^shortcuts] among these ordered points. A segment
   must miss both jambs and every other place, including vacant
   ones. Expand closed obstacles by the moving half-width, adding
   the other half-width for a place. A diagonal needs another
   half centimetre per axis for rounding. Round that bound up.
   For an axis-aligned segment integer distances permit rounding
   the radius down. The other walls follow from convexity and the
   perimeter inset. Keep the fewest legs, breaking ties by total
   Chebyshev length then earlier predecessor.
5. Give each leg one tick or its [walking minimum](door-pace.md)
   for a paced resident. Distribute the remainder by Chebyshev
   length and largest remainders[^ticks], preferring earlier legs
   on ties. Use exact integer centimetres and interpolate height
   over the whole crossing at each turn. The [body track](scenario-bodies.md)
   preserves these points including departures joining two links.

# Invariants

A booking, withdrawal, change of controller or audience grant cannot
change a place. The scheduled contact anchor stays fixed. Visibility
of each active link is still checked. Unavailable drawings give no
point throughout the crossing. The inventory, including absent people
and possible destinations, stays with the trusted author and host.

# Cost

The extra build includes layout validation and one reachability
search per resident and candidate start. For a door with P possible
travellers and S places across its rooms, at most 45 candidate segments per person
scan up to S places. Construction can take quadratic time in the
population. Store one point per reachable room and resident, at most
ten timed points per crossing shared between directions, and ordered
indices. Each live projection uses ordered lookups with no crowd scan.

# Failure modes

A lintel below or level with the drawing reference, no whole
centimetre inside the inset opening or too few ticks withholds a
course. Without a speed limit a long detour can require implausible
speed. To protect moving
travellers too, enable [concurrent room crossings](concurrent-crossings.md)
or use a common passage of capacity one. Manual links, extra
obstacles, skipped observations
and lost network samples fall outside the sweep guarantee. Static
allocation can waste space and can reveal aspects of a population
through the pattern of gaps. Authorize the drawing accordingly.

# Alternatives

A queue can advance as people leave. Reciprocal velocity control[^avoidance]
can handle interacting movers. Both require additional motion or
schedule decisions. A general shortest path search may improve on the
chosen aisle corners. The comparisons below measure the simpler direct
and unsmoothed controls on the same fixtures.

# Oracle

On 20 December 2026 run

```sh
cargo test -p osage-world-build paths::reserved -- --nocapture
cargo test -p osage-scenario --test library waiting_places
cargo test -p osage-server --lib standing_places_clear
cargo test --release -p osage-scenario --test library compare_standing_places -- --ignored --nocapture
```

The [independent sweep](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths/reserved.rs)
uses separating axes for occupants and a wall slab test for the
jambs. With 56 people, three gaps, three offsets and both axes,
all 1,008 direct chords would hit something. All 13,104 rounded
segments were clear and all reverse samples matched. No drawing
was withheld at 13 ticks. Shortcuts reduced 8,064 legs to 6,433
and 20,381 m to 20,000 m in total. Straight chords would cover
10,080 m. Tests also cover a shortage, a short crossing, odd widths,
low lintels and sparse rooms near both integer limits.

The four-person control restored the places at all 24 committed
cuts. Accepted and refused changes of wait kept the relative sweeps
clear at 7, 8, 11, 30 and 60 Hz with a 7 Hz authority.

The [512-person control](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages.rs)
reverses request order and alternates directions through one gate.
It checks each moving segment against all 511 stationary people.
The 5,121 commits matched, with 512 distinct endpoints in place of
two at both ends of the run. One local release run gave the following
CPU costs for the build and each complete batch of 512 projections.

| Plan | Build | Median | p95 | Mean journey |
| --- | ---: | ---: | ---: | ---: |
| Shared anchors | 1.82 ms | 14.7 µs | 15.5 µs | 39.83 m |
| 6 cm standing gap | 19.32 ms | 22.6 µs | 27.3 µs | 54.41 m |

The deliberately short ten-tick crossings stress the scheduler.
These measurements exclude rendering and network delivery. They
give no evidence of plausible walking speed or frame pacing.

# Reuse

Set `layout.standing_gap_cm` before compiling a fixed population.
Inspect `Reconstruction::door_reports`. For a paced population
use `Construction::populate_rooms` to obtain the space and plan
together. `Layout::standing` also works after unpaced placement.
Read only authorized samples during play. Leave the field absent
to retain the [anchor courses](loaded-doorways.md).

[^queues]: [JuPedSim routing and stages](https://jupedsim.org/stable/concepts/routing.html).
[^endpoints]: [Well-formed endpoints in lifelong pickup and delivery](https://aamas.csc.liv.ac.uk/Proceedings/aamas2017/pdfs/p837.pdf).
[^avoidance]: [ORCA](https://gamma-web.iacs.umd.edu/ORCA/).
[^shortcuts]: [Any-angle planning and post-smoothing](https://arxiv.org/abs/1401.3843).
[^ticks]: [Hamilton's method](https://www.test.census.gov/about/history/historical-censuses-and-surveys/census-programs-surveys/decennial-census/methods.html).
