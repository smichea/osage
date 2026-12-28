---
type: Algorithm
title: Positions supporting a sight or exchange
description: Recover the spatial evidence at each authority phase without replaying later journeys.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/explanation/audit.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, provenance, replay]
sources:
  - id: asof
    title: DuckDB temporal joins
    resource: https://duckdb.org/2023/09/15/asof-joins-fuzzy-temporal-lookups.html
  - id: prov
    title: PROV data model
    resource: https://www.w3.org/TR/prov-dm/
  - id: rust
    title: Standard library collections
    resource: https://doc.rust-lang.org/std/collections/index.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T13:43:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A message can cause someone to travel. Earlier travel can also be the
reason two people could exchange that message. A person's final position
cannot explain an encounter earlier in the day.

# Idea

For each role keep changes in the order already supplied by the
authority. Find the last applicable change[^asof] when a private
explanation needs a position. Keep the recorded decision inputs
and the additional spatial evidence separate[^prov].

# Method

Build `Audit` on a borrowed visible prefix. Record each accepted
journey with its tick, destination, route and previous settlement.
A replacement can introduce a different route or restore the same
settlement without a trip. A refusal cannot replace a journey.
An arrival changes the settlement to its event and place.

At tick T, find the last change strictly before T for a sight, question,
dispatch or accepted travel instruction. For an offer or acceptance,
include changes at T. Search the current route for the first unfinished
crossing. During a wait, the anchor is the start of that crossing. On
the arrival tick the route already supplies its destination when sampled
before the arrival event. A later lookup refers to the event itself.

Look up a fixed view by its tick and ID. Index a conditional view under
its opening because the actual sample may happen later. Use the inquiry
calendar to find questions even when their reply opens beyond the cut.
The internal hash maps serve only equality lookups[^rust]. Return
ordered results.

# Invariants

A position includes the actor, anchor, their placement assertions
and an optional event or attempt that supplies it. Initial placement
has no earlier movement. Follow the spatial supports when building
[the explanation](scenario-supports.md), leaving the decision's
original parent list intact. No observation can cite an arrival event
from a later phase. No lookup can see beyond the borrowed cut.
The adapter emits only arrival events without a recipient.

# Cost

For T visible ticks, N supports, A attempts, E events and P roles,
scan T ticks and build the private index in expected O(T + N + A +
E + (A + E) log(P + 1)) time plus the cost of indexing opening
memories and declarations in scope. Movement storage follows accepted
changes. A position query uses ordered lookup by role, binary search
in that role's changes and binary search in the active crossings.
Also allow for copying and sorting the evidence IDs. Each requested
explanation copies only its reachable supports into ordered maps.

# Failure modes

No result represents an unknown, absent or travelling person, or an
uncommitted tick. The proof does not claim that a person in transit
has vanished. The reference adapter allows these contacts only at an
anchor. This query cannot infer a missed opportunity or an unrecorded
motive. A different world must supply its own phase and event rules.

# Alternatives

Replaying to a cut recovers the actor's current state after the step.
Using final event timestamps alone would conflate the earlier and
later phases. D-953 pre-indexed both possible outcomes of future views.
D-954 restricts setup to the selected history and relevant declarations.

# Oracle

Run `cargo test --offline -p osage-scenario --test positions`.
The [controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/positions.rs)
trace two independent journeys, a sight, question, reply and handover
at all 131 cuts. They also cover an intermediate wait and 30 changes
of destination, including failures. On 2026-12-20 a local comparison
against the D-953 index agreed for 98,304 positions and 61,440
explanations including absent keys over four population schedules.

Run `cargo run --offline --release -p osage-scenario --example population -- --audit`.
Compare index construction per question with one index for the batch.
Both include index setup and disposal. Each full result is checked
outside the timer. The paired run used 512 people, 32 scheduled views
each, four blocks per version with nine samples per block, alternating
version and method order on logical CPU 3. Times below are medians in ms.

| Cut | Questions | D-953 fresh | D-953 shared | D-954 fresh | D-954 shared |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 5.669 | 5.720 | 0.193 | 0.211 |
| 1 | 16 | 97.687 | 5.396 | 2.752 | 0.195 |
| 32 | 1 | 13.149 | 13.325 | 6.460 | 6.396 |
| 32 | 16 | 246.016 | 14.316 | 102.856 | 6.517 |

For one question at cut 1 the shared times ranged from 5.233 to 9.844
ms and 0.168 to 0.504 ms. For 16 at cut 32 the ranges were
11.755–20.269 ms and 4.592–11.124 ms. Median process peak RSS over
four launches was 37,370 and 37,210 KiB, including setup and simulation.
These measurements concern private queries on one shared machine.
There is no demonstrated gain from sharing a single query.

# Reuse

Call `Audit::new(&run)` once per prefix, then `position` with
`BeforeTravel` or `AfterArrivals` and `explain` per selected cause.
Use `Explanation::positions` for the endpoints. Never expose this
index to the participant.

[^asof]: DuckDB, temporal joins.
[^prov]: W3C PROV data model.
[^rust]: Rust standard library collections.
