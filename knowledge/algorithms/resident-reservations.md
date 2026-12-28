---
type: Algorithm
title: Resident footprint reservations
description: Check ordered starts and restored pedestrians against nearby reserved positions.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/schedule.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, recovery]
sources:
  - id: spawn
    title: Paris patrol startup
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
  - id: restore
    title: Short interruption replay
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster/checkpoint.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:38:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a [cold start](cold-patrol.md), each pedestrian must clear both
earlier arrivals and the fallback positions of later pedestrians.[^spawn]
[Checkpoint replay](../modules/resident-checkpoints.md) also checks
all restored footprints before advancing the group.[^restore]

# Idea

Use the ordered slot array as the source of truth. Limit overlap tests
to occupants of nearby metre cells when the group is large enough.

# Method

For a manifest or checkpoint with at least 512 entries, index each
accepted slot by the floor of its X and Z coordinates. With radii at
most 0.5 m, an overlap implies a difference strictly below one metre on
both axes. Cell indices then differ by at most one. Check all nine
cells including diagonals. Use saturating integer bounds at the limits.

Ignore only the moving slot. Require both a vertical gap below eye
height and squared horizontal distance strictly below the squared sum
of radii to reject a candidate. For a larger radius scan all slots.
On accepting such a body discard the index for the rest of the batch.

# Invariants

Check before mutating. A failed move retains the previous reservation.
A successful move across a boundary removes its old bucket entry and
inserts the same slot number into the destination. Bucket order cannot
affect the yes or no answer. Only accepted starts consume slots.
Authored resident IDs stay with their original routes.

# Cost

The temporary index adds one slot number per accepted body plus a hash
table and a vector per occupied cell. Release it after placement or
checkpoint validation. At bounded density each query takes nine expected
constant-time lookups plus exact tests on local occupants. Removal scans
one bucket. The linear path adds no bucket allocation.

# Failure modes

Stacked floors and arbitrarily small bodies can put many residents in
one bucket. In the worst case the batch still takes quadratic time.
Many rejected routes can make the manifest count overestimate demand.
This check cannot establish ground support or a collision-free path.

# Alternatives

The full scan has low overhead for small groups. The [live encounter
strips](pedestrian-encounters.md) use a fixed set of starting positions
throughout one step. Here each successful move can change both sorted
orders before the next test.

# Oracle

From the repository root run

```sh
cargo test --release -p osage-world-paris --lib passers::schedule
cargo test --release -p osage-world-paris --lib reservation_cost -- --ignored --nocapture --test-threads=1
```

Compare every admission and final position against an independent scan
for 4,096 deterministic attempts. Include negative cell boundaries,
tangency, distinct floors, rejected large bodies and accepted large
bodies. The release comparison places a 64-column grid at one metre
spacing with radii of 0.2, 0.35 and 0.5 m. Try one move per person,
including blocked targets, within-cell moves, distant moves and floor
changes. Check both decision sequences and final slots before timing.
Alternate the first method across eleven pairs. Force both paths even
below the production threshold.

Local release results in microseconds, median with minimum and maximum
over eleven pairs on 2026-12-18.

| Residents | Scan | Forced index |
| ---: | ---: | ---: |
| 128 | 130 (129–142) | 328 (315–352) |
| 256 | 254 (253–498) | 335 (312–672) |
| 512 | 975 (971–1,020) | 634 (618–650) |
| 4,096 | 60,409 (60,172–62,776) | 5,217 (5,134–5,602) |

The two smaller groups favour the scan. Use the first measured winning
size as the threshold. At 4,096 the median ratio is 11.58. These times
include building and dropping the index. They do not measure memory in
bytes or the cost of restoring a complete region.

# Reuse

Keep the index local to one batch. Time measurements exclude route
search, snapshot decoding, live steering and network publication.

[^spawn]: Placement follows the order of valid authored routes.
[^restore]: The checkpoint path uses insertion alone and rejects any overlap.
