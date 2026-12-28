---
type: Algorithm
title: Visual paths through dated openings
description: Guide one approved crossing through the selected wall opening and preserve its turn between clock rates.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/path.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, navigation, animation, timing]
sources:
  - id: recast
    title: Recast Navigation dtNavMeshQuery
    resource: https://recastnav.com/classdtNavMeshQuery.html
  - id: detour
    title: Detour v1.6.0 portal and edge midpoint queries
    resource: https://github.com/recastnavigation/recastnavigation/blob/v1.6.0/Detour/Source/DetourNavMeshQuery.cpp
  - id: funnel
    title: Mikko Mononen on the funnel algorithm
    resource: https://digestingduck.blogspot.com/2010/03/simple-stupid-funnel-algorithm.html
  - id: godot
    title: Godot physics interpolation
    resource: https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html
  - id: split
    title: A* Pathfinding Project FunnelModifier
    resource: https://arongranberg.com/astar/documentation/stable/funnelmodifier.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:43:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A route through two rooms is possible when a pass and an opening
permit it. The straight segment between the anchors may hit the
wall. Even a route with a bend can cross a panel when a faster
regional clock interpolates its committed positions and skips the
turn.

# Idea

Derive the passage from the same opening as its [three opaque
panels](room-construction.md). Detour uses portal geometry and
midpoints in its search[^detour]. Give a necessary turn its own
committed instant. Preserve it in the regional output, much as an
explicit portal split[^split] retains a crossing in the spatial
path. Do not add a room, a possible meeting or a new decision.

# Method

For each admitted opening store two directed paths keyed by link.
Both room anchors are fixed and strictly inside their rectangles.
The point's vertical coordinate is the one authored for the room.

1. Keep the chord when both endpoint projections lie strictly inside
   the opening. Otherwise test the chord against the three closed
   panels with [exact segment clipping](sight-segment.md). Expand
   them by one centimetre to cover the rounding error at any two
   consecutive samples. A one-tick chord has exact endpoints.
2. When that fails, require two or more ticks, a strictly interior
   integer tangent and both endpoint heights below the lintel.
   Otherwise record `Withheld` and the first failing limit. Never
   manufacture a crouch.
3. Choose the horizontal midpoint, rounding down. Let A and B be
   the larger of the two absolute horizontal axis displacements
   from each anchor to this point. For N ticks, allocate
   `floor((N A + floor((A+B)/2)) / (A+B))` ticks to the first leg,
   clamped to 1 through N−1. Use the same height as linear travel
   at this tick. Reverse travel uses the same point at N minus
   that tick. The canonical direction starts on the lower side.
4. Sample each leg with the integer interpolation of
   [body positions](scenario-bodies.md). Rounding onto the wall
   before or after the turn moves the normal coordinate one
   centimetre back inside that room.
5. The [regional track](../modules/scenario-host.md) uses the
   current and previous committed points[^godot]. For regional
   rate R, local rate L and remainder P, the weight of the second
   point is P/R. If the first point is required and 2P < L use
   weight zero. If the second is required and 2(R−P) ≤ L use
   weight one. Thus the nearest sample preserves the point. Ties
   go to the earlier sample. At equal rates use each current
   point. A missing read clears the interval.

# Invariants

Only the aperture point can lie on the plane of a bent path.
Segments in one convex room remain in that room, and a segment
ending at the turn can touch the shared plane only there. For
uninterrupted samples on the faster clock, successive phases
advance by L units. Exactly one sample within half a regional
interval represents each turn. No interpolated segment then skips
across it. Both endpoints are already committed. A point on the
path neither confers contact nor allows a sighting at an anchor.

# Cost

Constant additional work per generated link and per sampled
leg. An ordered lookup takes logarithmic time in the number of
door links. Each directed link stores a course. Each regional
endpoint retains one flag. The correction moves one interpolated
position by at most half a regional time step. There is no extra
message or queue.

# Failure modes

Use [a fitted path](loaded-doorways.md) for a declared load.
The default result covers a point at the authored height, static adjacent
rectangles and the panels of that opening. It provides no swept
body clearance, collision response, speed limit or test of other
obstacles in the rooms. A one-tick blocked chord has no interior
committed instant. A very narrow aperture can have no interior
centimetre. Withhold the crossing in either case. A receiving
client that drops a turn or interpolates across missing samples
can still cut a corner. A world needs its own visibility grants.

# Alternatives

Detour's straight path[^recast] and a funnel[^funnel] support
longer polygon corridors. For a single opening at equal height,
clamping the chord intersection to the inset opening gives a
shorter or equal continuous path. The centre trades distance for
space on both sides. The split uses maximum coordinate distance
for exact range and bounded cost. It need not minimize peak
Euclidean speed.

# Oracle

Reproduce the controls from 20 December 2026.

```sh
cargo test --locked -p osage-world-build --lib rooms:: -- --nocapture
cargo test --locked -p osage-scenario --test library
cargo test --locked -p osage-server --lib scenario::tests::body:: -- --nocapture
```

The [geometry sweep](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths.rs)
uses 80 cm openings, two normal axes, two directions, four wall
distances and five tangential positions per room, four spans and
five durations. The unrestricted anchor chord hit a panel in
28,200 of 32,000 cases. Of these paths 5,640 had only one tick and
were withheld. The 26,360 displayed paths comprised 3,576 direct
and 22,784 bent paths. None of their 269,560 segments touched
a closed panel. Additional cases include thin openings, lintels,
translation near both integer limits and the largest duration.

On bent paths the centre added a mean 44.262 cm and at most
78 cm against the shortest continuous route with one centimetre
of horizontal inset. The mean of the larger of the two leg speeds
fell from 400.365 cm/tick for an even split to 356.684 cm/tick.
The sweep deliberately includes very short durations. These are
geometric costs, independent of walking plausibility.

The [two-room control](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library.rs)
selects an earlier closed wall and a later opening. Player travel
through the offset door agrees with a restored run at every cut
from departure through arrival. Moving the opening on the same
side preserved every commit. Across the line of sight the blocker
ID changed. All roles' projected perceptions, attempts, events and
outcomes stayed equal.

In the [regional control](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/body.rs)
a correction arrives at tick 1. The copyist turns at 3 and reaches
the other room at 5. For each local rate from 2 to 13 Hz test
every regional rate from that rate through 60 Hz. Ordinary
interpolation missed 397 turns and clipped 47 panels across
642 pairs. The constrained output kept every turn on the nearest
sample, including 26 ties, with zero clips. Every run had the
direct commits through tick 6. A separate 7 to 30 Hz test removes
a grant and skips a read at the turn.

A separate SDK spot check used the same `room_walk(7)` with a
46-tick crossing. Feed the 211 samples of a 30 Hz `BodyTrack`
through float32 transforms into `World.apply` and `WalkingPoses`
(3 m/s, two ticks of delay, maximum gap five ticks). For each
k from zero through four, omit k samples starting at regional
index `107 - floor(k/2)`, with the first sample indexed zero.
Draw at 20, 30 and 60 Hz with 20 equally spaced subframe phases.
All 300 projected paths ended at the target. Straight segments
between draws crossed the wall between 3.318 and 3.401 m along
the opening (3.0 to 3.8 m). This one synthetic trajectory assumes
on-time delivery of the remaining samples. It does not bound
arbitrary loss, jitter or the clearance of a body with width.

# Reuse

Inspect `Reconstruction::door_paths` or `Program::door_paths()`
in the trusted world. Path keys are the existing directed link IDs.
Check the active link's evidence in the program dependencies.
Use `body_position` on committed ticks or sample the host's
`BodyTrack` continuously. Approve only geometry safe in the full
world. Keep the route and waypoint flag out of public transforms.

[^recast]: [Recast Navigation dtNavMeshQuery](https://recastnav.com/classdtNavMeshQuery.html).
[^detour]: [Detour v1.6.0 portal and edge midpoint queries](https://github.com/recastnavigation/recastnavigation/blob/v1.6.0/Detour/Source/DetourNavMeshQuery.cpp).
[^funnel]: [Mikko Mononen on the funnel algorithm](https://digestingduck.blogspot.com/2010/03/simple-stupid-funnel-algorithm.html).
[^godot]: [Godot physics interpolation](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/physics_interpolation_introduction.html).
[^split]: [A* Pathfinding Project FunnelModifier](https://arongranberg.com/astar/documentation/stable/funnelmodifier.html).
