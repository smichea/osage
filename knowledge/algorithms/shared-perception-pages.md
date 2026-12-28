---
type: Algorithm
title: Share a receipt scan across authorized role windows
description: Send each reader a separate page while reading overlapping intervals of the private journal once.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/perceptions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [performance, privacy, region, simulation]
sources:
  - id: coalesce
    title: itertools coalesce
    resource: https://docs.rs/itertools/latest/itertools/trait.Itertools.html#method.coalesce
  - id: merge
    title: PostgreSQL query plans and merge joins
    resource: https://www.postgresql.org/docs/current/using-explain.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T11:40:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Repeated [perception queries](role-perceptions.md) for a crowd can
scan hundreds of other people's reports for each assigned role.
Two players may also start or resume at different cuts. Returning
the same pages to everyone would expose private information.

# Idea

Merge sorted requests as with adjacent iterator elements[^coalesce].
Use the delivery order already available inside each tick to merge
its related inputs[^merge]. Keep the individual window around for
the final audience check.

# Method

The [region host](../modules/scenario-host.md) checks each assignment
and cursor. Create one half-open range of included commit offsets
for each valid actor. The first possible offset is when this assignment
began. A page stops at the smaller of the requested limit and the
current cut. Keep an empty reply for each valid but silent recipient.

The scenario projector rejects reversed windows and requests past
the included prefix. For one role use the single-reader pass.
Otherwise remove empty intervals, sort by start, and merge
intersecting or touching intervals by retaining the furthest end.
Read each merged span in order. Within a tick admit a report for
processing only if its recipient requested that particular offset.
Append each resulting perception to that recipient's vector.
The host associates each vector with the requesting session.

# Invariants

* The union controls which ticks to read. Only an individual range
  can authorize its role's data.
* An invalid assignment or stale cursor yields no page and cannot
  change another seat's progress.
* Replies stay private to their own sessions. A role, an actor ID
  and a session identifier are never interchangeable credentials.
* Reads do not mutate a run, a cursor or a role's knowledge.

# Cost

For R readers, T distinct ticks in their union and E candidate inputs
on those ticks, projection takes O((R + E) log(R + 2) + T) time
plus the lookup of admitted sight evidence. Temporary storage is
O(R) plus the replies. The host also checks the seat index for each
requested session. There is no standing per-player event index.

# Failure modes

The readers may have no common ticks. The indexes then have a cost
with no reduction in scanned receipts. A single tick can still contain
a very large burst. The world must keep responses separate even if
the authority read them together.

# Alternatives

Issue one query for one player, particularly for a short page.
Indexing a full reverse list per recipient could benefit repeated
isolated queries at a greater retention cost.

# Oracle

Run `cargo test -p osage-scenario --lib perceptions::` for all
21,952 triples of nonempty windows within seven ticks. The merged
scan visits the independently enumerated set once and in order.
The [host tests](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/perceptions.rs)
compare 2,025 pairs of windows against separate role queries,
reject access beyond each of 131 restored cuts and check concurrent
players, idle pages, controller changes and borrowing another cursor.

Run `cargo run --release -p osage-scenario --example population -- --perceptions`.
The [CPU control](https://github.com/smichea/osage/blob/main/crates/osage-scenario/examples/population.rs)
checks the exact output vectors every time. On 2026-12-20, four
alternating runs of nine samples per method on logical CPU 3 of
the i5-1335U gave the following medians in microseconds per complete
projection. The single-query and grouped cases use the same release
binary and identical inputs. There are 512 simulated people throughout.

| Activity | Ticks | Readers | Delivered inputs | Separate | Grouped |
| --- | ---: | ---: | ---: | ---: | ---: |
| Idle | 1,024 | 512 | 0 | 1,885.70 | 16.75 |
| Staggered | 1,024 | 512 | 512 | 2,207.99 | 61.64 |
| Burst | 1,024 | 512 | 512 | 2,107.26 | 81.28 |
| Sustained | 32 | 1 | 31 | 30.39 | 30.62 |
| Sustained | 32 | 4 | 124 | 118.13 | 62.31 |
| Sustained | 32 | 32 | 992 | 912.71 | 155.51 |
| Sustained | 32 | 512 | 15,872 | 17,287.13 | 1,741.18 |

For the last row, the initial D-936 implementation measured 16,575.16
microseconds in the same paired comparison. The grouped pass took
about one tenth of either separate pass. No advantage is established
for one reader. The workloads use overlapping full ranges and direct
sights. They exclude simulation, session checks, transport, rendering
and frame pacing. They say nothing about 512 concurrent connections.

# Reuse

Call `ScenarioHost::perception_pages` with a map from active sessions
to their individual optional cursors. A trusted adapter with another
session model can validate its own ranges and call `project_perceptions`
directly. Never send the aggregate map to an individual player.

[^coalesce]: itertools coalescing of adjacent elements.
[^merge]: PostgreSQL merge joins over ordered inputs.
