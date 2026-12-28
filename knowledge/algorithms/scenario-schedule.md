---
type: Algorithm
title: Scheduling private actors at committed ticks
description: Preserve deterministic decisions and private checkpoints while avoiding per-tick copies and scans of inactive actors.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/residents.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, scheduling, replay]
sources:
  - id: simpy
    title: SimPy time and scheduling
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/time_and_scheduling.html
  - id: arc
    title: Rust Arc shared ownership
    resource: https://doc.rust-lang.org/std/sync/struct.Arc.html
  - id: bevy
    title: Bevy changed component queries
    resource: https://docs.rs/bevy_ecs/latest/bevy_ecs/query/struct.Changed.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:46:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A full population copy and two scans on every world tick can cost
more than the work of the few roles whose situation changed.

# Idea

Wake actors on a known cause, order them by actor within the phase,
and leave unaffected portions of the private state shared until a
write. SimPy orders events with a stable tie breaker[^simpy]. The
[reference world](../modules/osage-scenario.md) specifically requires
actor order even when two journeys end together after different
departure ticks. That order is for recording. Within a
[simultaneous phase](simultaneous-commitments.md), one arrival
cannot be the prerequisite for a peer.

# Method

Compile fixed goal openings, estimated deadline crossings and memory
expiries into a calendar. A controller change or admitted observation
can also activate a role. After delivery and fixed sights, each active
[search window](deliberate-search.md) contributes at most one candidate
to its observer's choice. Only a clear view can provide a report.
A [personal check](personal-checks.md) runs only at its
scheduled tick after all admissions. The sight that makes a comparison
possible already wakes the listener. Test
[questions](asking.md) against the resulting private information
before scheduling speech. The first attempt can set a private
[expected answer time](awaiting-an-answer.md). A due estimate wakes
the person only if that review is still needed. Include due
[reviews of competing goals](priority-wait.md) from the private
agenda clock. Sort and deduplicate the ready set once before
decisions. A report that arrives during travel remains pending for the
first free decision. Before the first crossing only, an optional
[change of intention](reconsider-wait.md) can [replace](replace-wait.md)
the wait. Settle [passage bookings](passage-capacity.md) in actor
order. Remove withdrawn arrival callbacks before adding new ones
for the same tick. Manual control pauses pending reactions. A
subsequent player trip or explicit choice to stay consumes them.
On release recheck the support of the pending reports. A satisfied
location goal can wake the next goal without an artificial arrival.
Collect arrivals by tick and process them after decisions. Update
[personal travel memory](personal-travel-time.md) only for the
surviving journey at arrival. Wake the returning person with a
pending agenda for a fresh decision on the next tick. After all
arrivals, consult the optional [first contact calendar](recipient-wait.md)
and resolve all [offers](standing-offers.md). By default a carrier
waiting for a missing recipient pauses automatic travel. With the
priority rule, arm a personal review for the tick after a wait or
standing offer begins. Cancel it when the meeting ends. No scan
of all waiting pairs is needed between changes.

Index [tracked goals](personal-contingencies.md) by review and
closing ticks. An inactive goal cannot wake the person. Close
the remaining active obligations after all arrivals and transfers
on the final eligible tick. Then admit [feedback](outcome-memories.md)
in observation ID order. New intentions and feedback can affect
the next decision phase.

Keep an immutable actor-to-row index. Store residents in shared pages of
16, sharing the directory itself. A first mutation in a transaction
copies only the directory and touched pages[^arc]. Track manual actors
separately. Custody and pending event maps are shared until changed.
With finite passages, [retire old bookings](booking-retirement.md)
before the next travel request or clear the calendar at the last
arrival. Earlier callbacks are already spent.
Keep [open messages](relay-window.md) separate from those already
in transit. Only unexpired, unsent requests need another attempt.

# Invariants

Every tick still runs. Delivery precedes perception, dispatch, decisions,
arrivals, exchanges and objective evaluation. A checkpoint retains its
own future arrivals, mailbox, evidence and manual controls. Changes to
local presentation never change membership in the ready set.

# Cost

For N people and P touched pages, a read-only transition copies a
constant number of population references. When writing, the directory
costs O(ceil(N/16)) references and copying up to 16P residents includes
the size of their minds and agendas. Lookup costs O(log N). Sorting
r activation records costs O(r log(r+1)). Copying a changed pending
map can cost its full size. The mission cursor, journal, contact
checks, path search and evidence resolution have separate costs.

# Failure modes

A policy that changes continuously needs new scheduling conditions or
regular polling. This schedule covers the current discrete rules only.
A dense update can touch every page. An isolated large mind can still
make a neighbour's write expensive.

# Alternatives

Filtering changed components may still visit all matching entities[^bevy].
A deep copy of the entire authority and full scans give an independent
baseline. Record mandatory times explicitly and keep the generic
[run contract](run-prefix.md) unchanged.

# Oracle

Run `cargo test -p osage-scenario` and
`cargo run --release -p osage-scenario --example population`.
The example measures nine runs per workload after one warm-up, excluding
construction, setup and teardown. Add `-- --trace` to print ordered
commits and ending role projections instead. The D-884 control compared
two builds under the same toolchain. The 5,160 lines agreed byte for
byte. A full scan control visits every actor in five histories and
independently reconstructs pending arrivals at every cut.

Median milliseconds per run on an i5-1335U, Rust 1.99.0 release,
2026-12-20. Each build had 36 timed samples per workload. Runs were
pinned to logical CPU 3 in alternating order on a shared host.

| 512 actors | Ticks | Full copy and scans | Scheduled pages |
| --- | ---: | ---: | ---: |
| Idle | 1,024 | 85.158 | 0.237 |
| One new departure per tick for 512 ticks | 1,024 | 88.988 | 2.216 |
| One simultaneous departure | 1,024 | 86.674 | 1.289 |
| Observation attempt for everyone every tick | 32 | 40.887 | 39.839 |

In the last row the sample ranges overlap and the initial unpinned
run was slower than the baseline. No gain is established there.
The CPU test measures a simple headless model, excluding rendering,
network latency and frame pacing.

The D-900 integration check repeated the original full copy baseline
and the current adapter including [memory compaction](decision-memory.md)
in a fresh set of 36 alternating samples per workload. Median times
are milliseconds for the whole loop on this shared i5-1335U.

| Workload | Full copy | D-900 |
| --- | ---: | ---: |
| Idle | 71.624 | 0.170 |
| Staggered | 74.870 | 1.732 |
| Burst | 71.828 | 1.014 |
| Sustained | 20.225 | 15.360 |

The two complete traces matched byte for byte (10,916,716 bytes).
The two measurement sessions have different baseline timings. Compare
only the paired builds within each session. These controls do not
measure 512 rendered bodies, input delay or a frame budget.

D-925 repeated the paired CPU control against the D-883 full-copy
baseline after adding report checks, handover goals and grouped
evidence. Medians in milliseconds per complete simulation from
36 samples per build on logical CPU 3 on 2026-12-20 follow.

| 512 people | Ticks | D-883 | D-925 |
| --- | ---: | ---: | ---: |
| Idle | 1,024 | 72.457 | 0.183 |
| Staggered | 1,024 | 74.981 | 1.774 |
| Burst | 1,024 | 71.628 | 1.050 |
| Sustained | 32 | 20.725 | 15.781 |

All 5,160 lines of the control traces match after removing just the
1,536 newly recorded group fields. The original byte streams differ.
The controls contain no objectives or handovers. The grouped witness
and standing offer oracles exercise the changed semantics separately.

With D-928 the same paired control used 36 samples per build on
logical CPU 3 on 2026-12-20. The following times in milliseconds
include the new fields on receipts and proposals. No assessments are
scheduled in this particular workload.

| 512 people | Ticks | D-883 | D-928 |
| --- | ---: | ---: | ---: |
| Idle | 1,024 | 72.825 | 0.250 |
| Staggered | 1,024 | 75.592 | 1.855 |
| Burst | 1,024 | 72.569 | 1.099 |
| Sustained | 32 | 21.432 | 16.095 |

All 5,160 lines match after excluding the 1,536 group labels, 16,384
absent preferences and 3,104 empty assessment lists.

With D-932 the paired control on logical CPU 3 on 2026-12-20
included a choice of goal on each travel order. This workload still
uses plain visits and relative time. Medians in milliseconds per
complete simulation over 36 samples per build follow.

| 512 people | Ticks | D-883 | D-932 |
| --- | ---: | ---: | ---: |
| Idle | 1,024 | 76.106 | 0.251 |
| Staggered | 1,024 | 77.874 | 1.901 |
| Burst | 1,024 | 75.270 | 1.142 |
| Sustained | 32 | 19.769 | 16.665 |

All 5,160 lines match after excluding 1,536 group labels, 16,384
absent preferences, 3,104 empty assessment lists and 16,384 absent
order goals. The measurements do not cover the cost of checking
reports, pursuing explicit goals or resolving clocks.

With D-937 the D-932 trace and current trace were both 11,535,238 bytes.
Comparing against the D-883 full-copy control after the same field
exclusions still matched all 5,160 lines. On 2026-12-20 the paired
simulation medians on logical CPU 3 over 36 samples were as follows.

| 512 people | Ticks | D-883 (ms) | D-937 (ms) |
| --- | ---: | ---: | ---: |
| Idle | 1,024 | 89.937 | 0.295 |
| Staggered | 1,024 | 93.504 | 2.357 |
| Burst | 1,024 | 89.947 | 1.502 |
| Sustained | 32 | 43.561 | 22.876 |

The sustained full-copy control ranged from 30.859 to 65.849 ms.
These samples describe the paired run on a shared machine.
[Reading perceptions](shared-perception-pages.md) was measured separately.

D-944 added optional wait replacement. All 5,160 lines still matched
D-937 after removing 34,816 absent waiting fields. Over another
36 samples per build on CPU 3, the four medians for D-883 were
89.841, 93.036, 89.870 and 42.281 ms. D-944 took 0.246, 2.433, 1.479
and 22.686 ms respectively. The separate search measurements include
a workload with many opportunities per actor.

After D-949 the same four controls still matched all 5,160 lines
of D-944 after removing 3,104 empty question, hearing and deferral
groups and 17,408 absent inquiry labels. Another 36 samples per build
on CPU 3 gave the following medians in ms on 2026-12-20.

| Authority | Idle | Staggered | Burst | Sustained |
| --- | ---: | ---: | ---: | ---: |
| D-883 | 96.428 | 98.801 | 96.441 | 33.851 |
| D-949 scheduling | 0.324 | 2.445 | 1.433 | 21.469 |

The sustained control ranged from 23.679 to 93.975 ms and the
scheduled version from 19.651 to 25.055 ms. The latter includes
the new optional mechanisms without activating the questions.
These are authority timings on a shared machine, without rendering.

# Reuse

Only reuse the schedule when every change of decision eligibility has
an explicit cause. The region host can enumerate manual roles without
traversing the cast.

[^simpy]: SimPy event time and order.
[^arc]: Standard-library shared ownership and copy on write.
[^bevy]: Bevy changed component query cost.
