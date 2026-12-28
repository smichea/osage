---
type: Algorithm
title: Moving a load through an opening
description: Guide a standing square around the jambs and start alignment early enough to tolerate a missed turn where possible.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/path/fitted.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [motion, clearance, navigation, presentation]
sources:
  - id: shape
    title: Box2D collision documentation on shape casts
    resource: https://box2d.org/documentation/md_collision.html
  - id: funnel
    title: Mikko Mononen on the funnel algorithm
    resource: https://digestingduck.blogspot.com/2010/03/simple-stupid-funnel-algorithm.html
  - id: split
    title: A* Pathfinding Project FunnelModifier
    resource: https://arongranberg.com/astar/documentation/stable/funnelmodifier.html
  - id: snapshot
    title: Glenn Fiedler on snapshot interpolation
    resource: https://gafferongames.com/post/snapshot_interpolation/
generated: { by: "OpenAI/Codex", at: "2026-12-20T21:37:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A point may pass an offset doorway with a sudden change in
direction. A person's load can hit the wall well before the
centre reaches this point. A second interpolation can also
cut a corner even when all received points are safe.

# Idea

Sweep an axis-aligned square against the static panels[^shape].
Two inset portals bound a strip inside the opening[^funnel].
When possible, start the alignment before reaching the first
portal and keep it through the far side.

# Method

Use the [selected door](doorway-paths.md), [load dimensions](load-clearance.md)
and existing local duration N. Work in the direction of increasing
wall normal. Mirror the turn order and elapsed times for travel
in the opposite direction.

1. Check both room margins and the door. Require the reference
   point heights below the lintel for this drawing. The separate
   load height starts at the floor.
2. With width W use the smallest integer r strictly exceeding W/2.
   The safe strip starts at the low jamb plus r and ends at the
   high jamb minus r. Its two portals lie r before and r after
   the plane. Keep a chord in a single inset room or inside
   the strip. Otherwise test it against both jambs expanded by r
   with [segment clipping](sight-segment.md). For a single tick
   the endpoints are exact and padding of ceil(W/2) suffices.
3. For each end, clamp its tangent coordinate into the strip.
   Combine it with that end's portal normal. Omit a turn if the
   longer chord still passes the test. For a two-tick trip also
   try one safe bend at the opening centre. Withhold an unsupported
   drawing when the remaining turns cannot fit or the interval
   has no integer centre.
4. Allocate ticks in proportion to each leg's larger horizontal
   displacement, rounding to nearest and reserving at least one
   per leg. For three legs first assign the two outside durations
   individually. Clamp the first to [1, N−2] and the last to
   [1, N−1−first]. A single length times the duration plus half
   the sum fits in 128 unsigned bits.
5. The initial fit is the D-991 control. For D-992 let the leg
   inside the strip span d normal centimetres in m ticks. Move
   each of its turning endpoints outward by g = ceil(d/m) and
   extend its time by one tick at each such end. Require enough
   space before the anchors and at least one remaining tick per
   outside leg. For a single turn extend only when the opposite
   anchor lies inside the strip. Otherwise keep the first fit.
6. Assign heights from the original time interpolation. Mark both
   turns for the [regional track](scenario-bodies.md). The host
   emits only the authorized position.

# Invariants

A linear segment in an inset room or in the strip remains safe
when each axis rounds between integer endpoints. For a general
chord the rounding error on either axis is at most 0.5 cm, also
between consecutive samples. The expanded-jamb test covers
that error even for an odd width. The original drawing and the
extended one use the same permission, departure and arrival.

With k extended ends, (d + kg)/(m + k) ≤ g. An integer step
next to an extended turn advances no more than g along the
normal. Its nearest neighbour inside the strip therefore still
lies in the same inset room. Omitting that one turn leaves the
chord between its adjacent samples clear.

# Cost

Constant additional space per opening and constant integer
work per sample. No additional transmitted field or interpolation
delay. The author report evaluates every distinct size against
each door. The extra travel can increase speed on a fixed clock.

# Failure modes

Motion is visual, with a square footprint, fixed world axes and
no other obstacles inside the rooms. No allowance is made for
swinging arms, carried objects changing hands or people blocking
each other. Some short approaches have no spare time or space.
Losing consecutive points, variable delay, a long draw or float
precision far from the local origin can defeat the margin.

# Alternatives

A continuous shortest path turns at reflex vertices of the
expanded obstacle. The oracle enumerates them with contact
allowed as a lower bound. Keep explicit turns[^split] in the
authoritative samples. Increasing the [client buffer](walking-poses.md)
can absorb delivery jitter[^snapshot] but cannot restore a turn
which never arrived. D-991 and D-992 target fewer contacts on
the same input without changing the schedule.

# Oracle

On 20 December 2026 run

```sh
cargo test -p osage-world-build --lib rooms::tests::paths::fitted -- --nocapture
cargo test -p osage-server --lib scenario::tests::body:: -- --nocapture
npm run build
cargo test -p osage-server --lib the_client_interpolates_a_loaded_doorway -- --ignored --nocapture
```

The [independent sweep](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths/fitted.rs)
tests 36,000 directed paths through 80 cm openings, two axes,
widths 1, 40, 59, 78 and 79 cm and durations 1, 2, 3, 4, 7 and
30 ticks. The point course displayed 30,540 and would hit a
jamb on 22,912 with the load. Both fitted versions displayed
26,244 with zero hits on 268,300 segments. They repaired 18,616
of the collisions. The rest were withheld. In total 5,812
one-tick and 3,944 two-tick paths were withheld. All longer
paths in the sweep were shown. Additional tests cover odd gaps,
equality at the lintel, reverse height rounding, extreme origins
and maximum duration.

| Measure | Initial fit | Earlier alignment |
| --- | ---: | ---: |
| Clear paths with all turns | 26,244 | 26,244 |
| Contacts after removing one turn at a time, 45,036 trials | 40,822 | 28,212 |
| Mean excess over the continuous bound | 4.276 cm | 13.987 cm |
| Maximum excess | 75.611 cm | 211.430 cm |

The extension changed 8,068 paths. The largest extra travel
against the first fit was 209.821 cm on the stress grid. These
fixtures exercise geometry, with no speed constraint.

The [host](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/body.rs)
keeps two adjacent turns with a 60 cm load on all 642 clock
pairs of the point test. Commits match the point run. The
[SDK oracle](https://github.com/smichea/osage/blob/main/packages/sdk-ts/bench/doorway.mjs)
uses a 46-tick crossing at 7 Hz on a 30 Hz region with load
widths 40, 60, 70, 76 and 79 cm. The two-tick interpolation
buffer has a five-tick gap limit. For each k from zero to four
drop k consecutive samples at each turn, starting floor(k/2)
samples before it. Test 20 equally spaced phases at 20, 30 and
60 draws/s. All other arrivals are punctual.

With the initial fit 73 of the 300 intact sequences cut a
corner between draws. Dropping the turn sample at both ends
gave 300 contacts in 300 sequences. With earlier alignment all
1,500 sequences cleared the opening, minimum margin 0.5 cm.
These are simulated sample times. The larger sweep above rules
out a general loss guarantee.

# Reuse

For a layout with [reserved places](standing-places.md), use the
actor's aisle course, including its omissions. For a journey
between the anchors call `DoorPath::for_size`. Check
`position_cm` and `is_turn` for the current elapsed time.
The reference authority handles a declared size automatically.
Treat a missing position as a withdrawal of the drawing.

[^shape]: [Box2D shape casts](https://box2d.org/documentation/md_collision.html).
[^funnel]: [Portal funnel](https://digestingduck.blogspot.com/2010/03/simple-stupid-funnel-algorithm.html).
[^split]: [Portal splits](https://arongranberg.com/astar/documentation/stable/funnelmodifier.html).
[^snapshot]: [Snapshot interpolation](https://gafferongames.com/post/snapshot_interpolation/).
