---
type: Algorithm
title: Retiring completed bookings
description: Share a finished prefix until the next movement decision and rebuild sparse remainders without changing the timetable.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, scheduling, replay]
sources:
  - id: arc
    title: Rust shared ownership and clone on write
    resource: https://doc.rust-lang.org/std/sync/struct.Arc.html#method.make_mut
  - id: queue
    title: Python priority queue implementation notes
    resource: https://docs.python.org/3/library/heapq.html#priority-queue-implementation-notes
  - id: timers
    title: CPython event loop timer cleanup
    resource: https://github.com/python/cpython/blob/main/Lib/asyncio/base_events.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:01:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A [finite passage](passage-capacity.md) can spread 512 arrivals
across 512 different ticks. The writer clones the shared state
before each transition so a rejected step can roll back. Removing
each arrival immediately copies both ordered maps and the changed
passage's calendar[^arc] on each of those ticks.

# Idea

The clock itself marks the retired prefix[^queue]. Read each due
group on time and defer the physical deletion. If most entries
have expired, reconstruct just the useful part[^timers].

# Method

1. Keep a calendar per run and the [actor schedule](scenario-schedule.md)
   grouped by arrival tick. Each accepted trip has one appointment.
   Even a trip using only unrestricted links has an appointment.
2. Before resolving a nonempty batch of travel requests at t,
   count the appointments with times strictly less than t.
   Leave the indexes alone if this number is zero.
3. When more than a quarter of the journeys remain, remove the
   prefix and release its exact holds. Otherwise copy only the
   arrival groups due at or after t. Create an empty calendar on
   the same map. Insert every leg of the surviving journeys from
   their existing bookings, preserving actor, original request
   tick, crossing times and direction. Include completed legs of
   each surviving trip to preserve the same boundary evidence.
4. Process requests in the reference order. After movement decisions
   read just the group at t. Resolve the arrivals and transfers at
   t even if no requests occurred. When this is the last group,
   replace both indexes with empty ones. No later transition can
   read an earlier group as due.

# Invariants

A tick advances once per accepted input. The writer cannot book a
trip through the retained prefix. A new request sees the same
availability, conflicts and route times as after immediate cleanup.
Rollback, branching and restart cannot modify an earlier calendar.
The same retirement rule covers [concurrent crossings](concurrent-crossings.md).
Rebuild their movement reservations from the same surviving legs.
Worlds with neither constraint use the previous arrival schedule.

# Cost

A quiet arrival reads one group in O(log G + A) time before
sorting A actors from G groups. Dropping the last references can
still take time proportional to the retained data. A prefix can
retain at most one trip per actor and never survives a new request.
A write can copy both indexes and the changed calendars. Rebuilding
scans all indexed trips, copies the remaining groups and pays the
insertion cost of the retained legs. It does no route search.

# Failure modes

A new request can inherit work after a long gap. The quarter rule
is a heuristic for the measured case. Long journeys, high overlap
and frequent requests may change the crossover. Final disposal
can make one arrival slower than an immediate release.

# Alternatives

Release each trip on arrival when the calendar is uniquely owned.
A persistent ordered map could share changed paths at finer
granularity. The reference adapter uses the existing standard
library maps.

# Oracle

On 20 December 2026 run

```sh
cargo test -p osage-scenario --lib delayed_retirement_matches
taskset -c 4 nice -n 15 ionice -c3 cargo test --release -p osage-scenario --test library passages::compare_passage_traffic -- --exact --ignored --nocapture --test-threads=1
taskset -c 4 nice -n 15 ionice -c3 cargo test --release -p osage-scenario --lib authority::travel::tests::late_request_cost -- --exact --ignored --nocapture --test-threads=1
```

The [state test](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel/tests.rs)
reconstructs pending arrivals from the residents and checks
immediate release against the active remainder on every step.
Four capacities, 32 travellers and 193 ticks each include renewed
travel and successful and rejected changes.

The [authority trial](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library/passages.rs)
uses 512 unique manual roles starting together at two anchors,
alternating opposite directions. Each trip lasts four ticks.
Compare D-994's immediate release against D-995 and D-996 together.
Run the two release binaries in A B B A order on an i5-1335U,
Rust 1.99, logical CPU 4. Each invocation rotates the capacity
order and reverses the order of the player inputs on alternate
rounds. Every run checks occupancy, order, all arrivals and
their exact times over 2,049 ticks. Each cell gives immediate
then batched retirement. Report medians of 16 trials and the
largest single arrival step. Timing includes the writer and
receipts. Compilation, scenario setup and drawing are excluded.

| Capacity | Peak | Conflicts | Order tick ms | All arrival ticks combined ms | Per-run p95 arrival µs | Max µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Omitted | 512 | 0 | 0.629 / 0.615 | 0.276 / 0.267 | 276 / 267 | 457 / 466 |
| 1 | 1 | 511 | 1.120 / 1.096 | 21.249 / 1.871 | 79.3 / 4.2 | 142 / 89 |
| 4 | 4 | 508 | 1.059 / 1.023 | 2.706 / 0.515 | 38.1 / 4.9 | 76 / 50 |
| 512 | 512 | 0 | 0.765 / 0.766 | 0.388 / 0.279 | 388 / 279 | 419 / 299 |

For capacity one the arrival sums ranged from 21.088–22.859 ms
and 1.851–2.193 ms. An earlier paired trial gave a 750 µs worst
batched step versus 269 µs immediate. The aggregate reduction
repeated. A maximum reduction did not. The omitted limit and
capacity 512 each have just one arrival tick. With either
implementation capacity one costs more to grant than unrestricted
movement. These are CPU measurements on a small map.

A second trial requests another crossing one tick after the first,
256th or 511th arrival. Each of five alternating runs uses 64
copies of the same state and alternates the order against an
already cleaned control. Median request times in µs follow.

| Arrivals | Already cleaned | Always remove prefix | Quarter rule |
| ---: | ---: | ---: | ---: |
| 1 | 47.1 | 48.0 | 47.6 |
| 256 | 27.1 | 119.5 | 121.4 |
| 511 | 2.8 | 186.2 | 5.9 |

Rebuilding at exactly half had cost 136.5 µs against 120.8 µs
for removing the prefix in a separate trial. With 384 arrivals
the final rule took 58.9 µs against 14.9 µs already cleaned.
After 511 the five medians ranged from 185.6–186.8 µs and
5.8–5.9 µs. A request still costs more than with a clean index.
All versions reserved the return journey to arrive at tick 2,052.

# Reuse

Use this strategy when an authoritative clock strictly advances,
an arrival can be projected from its committed trip and no other
reader requires an eagerly pruned calendar. Keep the due group
at the current tick until its events have been produced.

[^arc]: [Rust Arc::make_mut](https://doc.rust-lang.org/std/sync/struct.Arc.html#method.make_mut).
[^queue]: [Priority queue removal](https://docs.python.org/3/library/heapq.html#priority-queue-implementation-notes).
[^timers]: [CPython event loop](https://github.com/python/cpython/blob/main/Lib/asyncio/base_events.py).
