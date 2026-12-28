---
type: Module
title: Replaying a group of Paris residents
description: Restore coordinated walkers during a short interruption of an avoidance manoeuvre.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster/checkpoint.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, replay]
sources:
  - id: live
    title: Paris live steering loop
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
  - id: restart
    title: Detour and expiry tests through the public SDK
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T13:13:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Resume a pedestrian who was walking around another resident when the
region stopped. Preserve the interaction on the first visible update.

# Concepts

The unit of recovery is the active group on one [resident roster](paris-residents.md).
All bodies in a decision share a [coordinator release](../algorithms/shared-region-tick.md).
The digest of each route covers the exact reconstructed corner coordinates.

# Architecture

Capture the group at startup, after 30 releases since the previous
capture or on a corrected arrival. The same record commits the clock,
positions, orientations, velocities, goal indices, waiting and yielding
state, refuge paths and arrival corrections. At startup restore the
group when the gap is at most 30 ticks. Run the same ordered steering
loop [^live] twice for each missing tick. Commit once before admission.
After a longer gap sample the [cold timetable](../algorithms/cold-patrol.md).

# Interfaces

Use `--visit-resident-checkpoints` with a dedicated roster,
`--visit-fixed-walk` and `--region-tick-file`. Keep that mode and
clock path on every restart.

# Invariants

Check the roster binding before replay. Check active membership, route
digest, supported positions, disjoint footprints, valid goal indices and
refuge peers before advancing. Never publish intermediate replay poses.
No replay writes are necessary at the exact saved release.

# Knowledge

Run `cargo test -p osage-paris-server --test visit_region_ids resident_`
for the public comparison [^restart]. At tick 67 the walker is over
30 cm off the original line. The file contains both bodies at tick 60.
After replay the observer checks both horizontal coordinates from tick
68 and the same delayed departure as uninterrupted walking. The expiry
test jumps 900 releases and checks the timetable instead.
Run `cargo test -p osage-world-paris --lib roster::checkpoint` for JSON
round trips during retreat and rejection of changed route corners.

## Indexed recovery with 512 residents

Run the process test[^restart] three times from the workspace root.

```sh
cargo test -p osage-paris-server --test visit_region_ids resident_index -- --nocapture --test-threads=1
```

D-561 uses 512 parallel six-metre routes on a flat 272 by 148 cell
fixture. Kill the process after the tick 30 checkpoint. Compare an
uninterrupted run with replacement at tick 30 and replacement at tick
60 after the maximum 30-tick replay. All nine tick 60 groups produced
the same SHA-256 over the reserialised JSON group keyed by resident ID.

```text
0aa6c43cd5e0ad5414eabdf0d9dd487f70d3cb4d92b12a9c8007ff12893d3f3b
```

Time from launching the replacement through the SDK observing the
target tick and finding the first authored passer on loopback. The
clock file releases an entire batch at once.

| Debug run | Restart at 30 through tick 60 | Restart at 60 through tick 61 |
| --- | ---: | ---: |
| 1 | 1,092 ms | 510 ms |
| 2 | 1,044 ms | 822 ms |
| 3 | 1,101 ms | 1,003 ms |

The two columns cover different amounts of live simulation. The test
includes process boot, roster recovery and observer admission. It
does not measure failure detection, player interaction or recovery
under the four-worker S7 load.

# Reuse

Keep the same ordered IDs, body radii, grid and steering code during
the interruption. One snapshot stores linear state plus refuge paths.
Check restored footprints with the [reservation index](../algorithms/resident-reservations.md). Recovery
runs at most 60 steering substeps.

The [four-worker restart](../oracles/paris-district-restart.md) adds interacting residents, returning players and a durable door.

# Limits

The default checkpoint write is synchronous. The optional
[background writer](resident-writer.md) permits 30 ticks of lag. The cadence limits writes on a
quiet route but frequent corrections can cause one save each tick.
The replay assumes autonomous residents and an unchanged street.
Departed players, their intervening commands and external obstacle
changes are outside the group. A short gap does not guarantee exact
reconstruction in their presence.

[^live]: [Steering](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs).
[^restart]: [Restart tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs).
