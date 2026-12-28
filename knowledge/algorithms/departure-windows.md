---
type: Algorithm
title: Reusing departure windows
description: Precompute conflicting offsets for longer door courses and replay the exact retry sequence from a small window of starts.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle/sweep/windows.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, navigation, scheduling]
sources:
  - id: psipp
    title: Kasaura et al. on continuous-time conflict annotations
    resource: https://omron-sinicx.github.io/PSIPP-CTC/
  - id: bvh
    title: Pharr et al. on bounding volume hierarchies
    resource: https://www.pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies
  - id: runs
    title: Roaring bitmap format for arrays and runs
    resource: https://github.com/RoaringBitmap/RoaringFormatSpec
  - id: sharing
    title: String interning in Rust
    resource: https://docs.rs/string-interner/latest/string_interner/
  - id: threads
    title: Rust scoped threads
    resource: https://doc.rust-lang.org/std/thread/fn.scope.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:49:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Imposing a [walking speed](door-pace.md) can turn a short trip
into hundreds of steps. Repeated [direct sweeps](concurrent-crossings.md)
against earlier bookings can cost seconds for 512 requests.
A single mask cannot hold all relative starts or encode the
length of each conservative delay.

# Idea

Annotate the relative starts[^psipp] of each course pair. The
answer at each offset is the jump to the next start the direct
algorithm would test. Build a short array of jumps for just one
candidate's upcoming departures. Recover the final explanation
from the actual trajectories.

# Method

1. Keep the original mask for eligible short courses. Otherwise
   consider at most 1,024 directed actor courses of at most 512
   ticks each. Build a balanced tree[^bvh] over consecutive spans
   of each course. Each node stores its interval of span indexes
   and the bounding box of all the centre segments under it.
2. Take each unordered pair of trees. If their boxes on either
   axis are farther apart than the sum of half-widths, discard
   that pair of nodes. Otherwise split the larger node by span
   count. Visit its earlier child first. At a fixed relative
   departure this visits the possible contacts in time order.
   At two leaves use the direct relative sweep for a shared
   unit step. For longer spans keep the same conservative boxes.
3. For elapsed spans [i,j) and [s,e), the candidate may conflict
   for integer differences d from L = s−j+1 through U−1 = e−i−1.
   For a newly excluded d store U−d in the forward table and
   d−L+1 at −d in the reverse table. Earlier contacts keep
   priority in both tables. Each span covers at most eight
   ticks here, so every jump fits in one byte.
4. Store the nonzero runs[^runs] of each ordered pair. Share
   identical strings of jump lengths[^sharing] using a bounded
   cache of offsets. Check every byte before reusing a string.
   For larger plans, up to six scoped workers[^threads] compute
   batches of at most 64 unordered pairs. Consume results in the
   original order. Stop after the first pair taking the work
   above 1.3 billion node comparisons or the index payload above
   64 MiB. Return to direct checking if the index is unavailable.
5. [Serve a search](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/traffic/aisle.rs)
   from a window of at most 8,192 departures. Translate each
   prior booking's runs by its start tick and clip both ends.
   Write only nonzero runs. Apply bookings in increasing order
   of departure, booking and link. A later write wins at every
   offset, matching the original reverse scan.
6. On continuous access with no intervening capacity check,
   follow jumps up to the last legal start or the window edge.
   Otherwise check capacity and opening hours after each jump.
   Preserve the count and last excluded start. At that start,
   find the winning booking and reconstruct the exact witness
   with the original sweep.

# Invariants

* The earlier of two contacts at a given shift is earlier on
  both clocks. Changing the tree split cannot change that order.
* Every positive entry advances time. A zero leaves the current
  start available under the geometric rule.
* A capped build can change cost only. A cache collision can
  duplicate bytes. Neither can change a booking or its evidence.
  Build order and retained data are independent of worker count.

# Cost

For N courses of up to B spans, the trees cost O(NB). Worst-case
pair work is O(N²B²), plus encoding at most 1,024 offsets per
ordered pair. The retained payload has four bytes per ordered
pair, eight per stored run and the jump bytes. Temporary trees,
a cache of up to 262,144 offsets, worker batches and allocator
capacity add to peak memory. Workers may finish an in-flight
batch when the ordered consumer stops.

A search needs at most 8 KiB for the current departure window.
A refill looks up the earliest relevant booking, scans possible
overlaps and copies their clipped runs. Each jump is then a
single array read. Final evidence needs a reverse scan and one
direct contact test. [Prepare the index](traffic-preparation.md)
when a selected program has passed validation. It can be shared
across runs and between live selections of identical geometry.

# Failure modes

A dense plan can spend substantial preparation time and reach
a cutoff. A single course longer than 512 ticks disables this
index. Sparse requests may never recover the cost. Prepare and
reuse the selected plan before live admission. A conservative
interval still excludes some starts where the bodies might pass.

# Alternatives

A moving proxy tree such as [Box2D's](https://box2d.org/documentation/group__tree.html)
can query changing geometry. Here every future local trajectory
is fixed. A union of blocked intervals alone loses the exact
sequence of attempts and the private witness.

# Oracle

```sh
cargo test --locked -p osage-world-build --lib
cargo test --release --locked -p osage-world-build --lib compare_long_departure_windows -- --ignored --nocapture
cargo test --release --locked -p osage-scenario --test library compare_door_paces -- --ignored --nocapture
```

Compare 12 × 12 × 1,024 offsets and both ends of a clipped
window with direct sweeps. Check identical pair order and early
termination with one, two, three and six workers. On 156 requests
at two clock origins, including one near the end of the clock,
all admissions match the direct control. These include 60 with
motion delays, 68 with capacity delays and 36 refusals.

On 20 December 2026 the [paired test](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests/paths/concurrent.rs)
compared all 512 admissions including probes and witnesses.
The [full step](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages/pace.rs)
used the same two 30 m rooms, 100 cm opening, 54 cm bodies and
6 cm standing gap at 7 Hz. Alternate the direction per actor
and cycle speeds of 90, 120, 150 and 180 cm/s per pair. Reverse
the order of input on alternate trials. The 138–499 tick trips
gave 1,839,622 exclusions. There were 335 conservative final
witnesses. At most 32 people moved simultaneously and all
moving pairs stayed clear. The last arrival was at 13,582.

| Release trial on i5-1335U, Rust 1.99 | Preparation | Requests after preparation | Index bytes |
| --- | ---: | ---: | ---: |
| Plain runs, raised ceiling for diagnosis | 22.33 s | 39.63 ms | 166,345,141 |
| Shared runs, one worker on logical CPU 4 | 23.91 s | 21.90 ms | 29,114,407 |
| Ordered batches, up to six workers | 5.24 s | 10.99 ms | 29,114,407 |
| Ordered batches after the workspace tests | 3.85 s | 8.80 ms | 29,114,407 |

The two paired direct scans took 22.08 s and 11.11 s respectively.
All 512 results matched. Including the index build, both batches
finished sooner with the index. The earlier unshared and serial
versions lost on a single batch.

The indexed full step took 12.84–15.31 ms over four runs after
5.01 s of preparation. A second series after the workspace tests
took 8.15–8.79 ms after 3.81 s of preparation. Earlier direct full
steps took 10.53–11.09 s with a 27 ms build. The ten-tick control
without pace limits took 3.46–3.92 ms in the second series.
Host conditions varied. The table measures the retained index
payload for one CPU workload. No GPU or end-to-end frame rate
was measured. External planners were not timed.

# Reuse

Ask for [concurrent crossings](concurrent-crossings.md) on a
selected plan. The optimization requires no world or client flag.
Keep its windows inside the calendar search. A new search can
see different bookings at the same tick.

[^psipp]: [PSIPP/CTC](https://omron-sinicx.github.io/PSIPP-CTC/).
[^bvh]: [Bounding volume hierarchies](https://www.pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies).
[^runs]: [Roaring bitmap format](https://github.com/RoaringBitmap/RoaringFormatSpec).
[^sharing]: [String interner](https://docs.rs/string-interner/latest/string_interner/).
[^threads]: [Rust scoped threads](https://doc.rust-lang.org/std/thread/fn.scope.html).
