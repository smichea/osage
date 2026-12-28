---
type: Algorithm
title: Learning a travel budget from completed journeys
description: Use one person's recent journeys in the same direction to reconsider a deadline and explain the choice.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, memory, missions, scheduling]
sources:
  - id: human
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
  - id: sumo
    title: Eclipse SUMO automatic routing
    resource: https://sumo.dlr.de/userdoc/Demand/Automatic_Routing.html
  - id: forecast
    title: Hyndman and Athanasopoulos on simple forecasting methods
    resource: https://otexts.com/fpp3/toolbox.html
  - id: smooth
    title: Hyndman and Athanasopoulos on exponential smoothing
    resource: https://otexts.com/fpp3/exponential-smoothing.html
  - id: selection
    title: Rust order selection on slices
    resource: https://doc.rust-lang.org/std/primitive.slice.html#method.select_nth_unstable
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:13:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A traveller can repeatedly underestimate time spent waiting.
The current route and other people's reservations can be hidden.
A simulation that consults those records when choosing a private
goal could give the traveller information they never received.

# Idea

Use only the person's [own outcomes](personal-checks.md)[^human].
Allow an author to set a memory span in completed journeys. A
past delay can make a supported destination look too far away,
even when the current trip would fit. The actual world still
arbitrates every attempted movement.

# Method

1. On confirmed arrival, supply the actor, initial anchor, final
   anchor, accepted request tick and arrival tick. Require this
   actor, different endpoints, positive duration, arrival now
   and continuity with the last completed trip. Reject overlaps,
   duplicates, a changed memory limit or a mismatched origin.
   Measure from the request that survived any
   [replacement](replace-wait.md). Include all waits on that trip.
2. Keep the last K completions, 1 ≤ K ≤ 255. Count returns and
   unrelated destinations toward the limit. In an unrestricted
   history, first find the prefix ending at the decision's
   knowledge tick, then take its last K samples. In a live
   simulation discard older entries and restore a checkpoint
   for any earlier query.
3. For each open [personal goal](private-agenda.md), resolve the
   actor's evidence, preferences, destination mapping and origin
   requirements. Use the latest reached anchor in the prefix as
   the starting point. Select only trips from there to the
   supported destination. Without a supported target or matching
   sample use the authored estimate.
4. Subtract request from arrival in each matching sample. Select
   the element at zero-based rank floor(n/2) in ascending order
   using a partition[^selection]. For an even count this chooses
   the larger middle observation. Use the greater of this value
   and the authored estimate. Require the checked sum of the
   decision tick and this duration to precede the deadline.
   For [waiting for a reply](awaiting-an-answer.md), move the
   deadline check to the expected reply time but keep the same
   knowledge cut. During a [meeting](priority-wait.md) use the
   same estimate to compute the last feasible start for a more
   important errand.
5. The [reference adapter](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs)
   learns after resolving movement and before waking the traveller
   for the next decision. A [missed personal deadline](personal-contingencies.md)
   can activate another intention during the trip. The late
   arrival still counts as a sample. During travel deliberation record the
   consulted samples, supporting observations, any preference
   and policy evidence. An author's `Cause::TravelEstimate`
   links to the earlier accepted attempts. Even an option ruled
   out by time can explain the selected alternative.
   The [role briefing](role-briefing.md) exposes the resulting
   duration and advice. It omits the private audit.

# Invariants

* A refusal, unstarted reservation, interrupted wait or decision
  to stay adds no sample. A forecast never changes a belief.
* A delayed reply cannot reveal journeys completed after the
  original decision. A future return cannot evict an older trip
  from that decision's window in the full history.
* The same estimate governs autonomous selection, an explicit
  [choice of obligation](chosen-commitment.md) and reconsideration.
  A player can still ask to travel without pursuing a goal.
* Every fork has its own memory. Sharing static geometry between
  missions grants no experience to either population.

# Cost

For a full history of H journeys, locating the prefix takes
O(log(H + 1)). The live queue has at most K entries. An update
can copy O(K) data when another checkpoint retains the same queue.
A supported goal adds O(K) time for filtering and selection and
O(K) temporary space. Each recorded estimate retains its matching
samples and consulted evidence. Archives and audit histories can
still grow with the number of decisions.

# Failure modes

One trip can dominate a short memory. An upper median can lag
a genuine improvement or turn an alternating pattern into poor
predictions. Different paths between the same endpoints share
samples. Waiting, movement and missed connections within a trip
are inseparable. A lower bound set too high cannot be corrected
by experience. No claim is made about historical behaviour.

# Alternatives

SUMO[^sumo] supports moving and exponentially weighted traffic
estimates. Using its network measurements directly would require
an observation channel. Compare the same personal samples with
the latest observation[^forecast], a moving mean and a fixed
weight smoother[^smooth]. The [design review](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1004--let-a-traveller-budget-time-from-completed-journeys)
also keeps the previous fixed duration as a control.

# Oracle

```sh
cargo test --locked -p osage-minds --lib travel::tests
cargo test --locked -p osage-scenario --test travel_memory
cargo test --locked --release -p osage-minds --lib travel::tests -- --include-ignored --nocapture --test-threads=1
```

[Check the decisions](https://github.com/smichea/osage/blob/main/crates/osage-minds/src/travel/tests.rs)
against independent sorting and live prefixes at 600 arrivals
for eight limits. The [two-errand control](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/travel_memory.rs)
also checks two roles with identical goals, a changed future
opening, withdrawal, restoration at 21 cuts, archive identity,
a controller's orders and the author's evidence chain.
In the autonomous [inspection example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#remember-how-long-a-journey-took)
both first arrivals occur at tick 8. The next estimates are 8
and 3 ticks. The two decisions lead to arrival at different
anchors at ticks 14 and 19. Saving and reloading each 130-tick
history reproduced its complete printed timeline. The other
input rejected the archive.

On 21 December 2026 the following totals measured absolute error
in ticks over 36 synthetic outward trips per series. Forecast
each trip before recording it. Keep ten completions including
returns, hence at most five matching samples. All methods begin
at three ticks. Round means to nearest with halves up. Restart
the smoother at the oldest available sample and round each
half-weight update upward.

| Actual outward durations | Fixed | Last | Mean | Half weight | Upper median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Always 8 | 180 | 5 | 5 | 5 | 5 |
| Five trips of 8 then one of 23, repeated | 270 | 170 | 170 | 175 | 95 |
| Eighteen of 8 then eighteen of 3 | 90 | 10 | 20 | 17 | 20 |
| Alternating 3 and 9 | 108 | 210 | 140 | 156 | 210 |

Three release trials on an i5-1335U with Rust 1.99.0 evaluated
512 private agendas with one supported goal each. Rotate the
three conditions across 101 batches per trial. Median time per
batch ranged from 0.11 to 0.20 ms with memory off, 0.33 to
0.76 ms at K = 10 and 2.40 to 4.79 ms at K = 255. Corresponding
95th percentiles were 0.14–0.33, 0.60–1.51 and 3.61–7.12 ms.
These include allocating decisions and personal sample lists.
They exclude recording causal edges, actual movement, rendering
and network delivery. Host load varied. The comparison uses local
estimators and synthetic data. No external simulator was timed.

# Reuse

Call `Mind::remember_trip` for full histories or
`Mind::remember_trip_live` for forward use. Inspect one goal
through `Agenda::appraise` or obtain all consulted estimates
through `Agenda::deliberate`. See the [authoring example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#remember-how-long-a-journey-took).

[^human]: [Human decisions review](https://github.com/smichea/osage/blob/main/research/17-human-decisions.md).
[^sumo]: [SUMO automatic routing](https://sumo.dlr.de/userdoc/Demand/Automatic_Routing.html).
[^forecast]: [Simple forecasting benchmarks](https://otexts.com/fpp3/toolbox.html).
[^smooth]: [Exponential smoothing](https://otexts.com/fpp3/exponential-smoothing.html).
[^selection]: [Rust slice order selection](https://doc.rust-lang.org/std/primitive.slice.html#method.select_nth_unstable).
