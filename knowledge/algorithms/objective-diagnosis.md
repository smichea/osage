---
type: Algorithm
title: Diagnosing missed objectives from accepted events
description: Distinguish an early or late event from the absence of an earlier prerequisite witness.
resource: https://github.com/smichea/osage/blob/main/crates/osage-mission/src/diagnosis.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: history
    title: Missions in space and time, replay and alternative decisions
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
  - id: replay
    title: PM4Py token replay variants
    resource: https://pm4py-source.readthedocs.io/en/latest/pm4py.algo.conformance.tokenreplay.variants.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T10:03:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A traveller reaches a platform after boarding closes. Did they have a
ticket at that moment? A later ticket purchase can obscure the difference
between a late arrival and an unmet prerequisite. Both can occur together.

# Idea

Use only the accepted event prefix at the requested cut[^history].
[Mission evaluation](../modules/osage-mission.md) preserves the first
witness of each objective. Compare its ID with the first ID of the
candidate's [group](simultaneous-commitments.md). An earlier group
may share the same tick.

# Method

1. Resolve the requested objective. Validate and evaluate the full supplied
   prefix through the requested tick, including any suffix after success.
2. Keep the outcome, interval and direct prerequisites still unmet at the
   cut. Preserve the author's prerequisite order.
3. Scan the prefix in commit order, stopping before the first successful
   witness. Retain only events matching all specified filters, including
   place. Omitted filters accept every value.
4. For each such event, return its ID, tick and position relative to
   the interval. A tick before the start is early. A tick at or beyond
   the end is late. For every direct prerequisite whose witness is absent
   or has an ID at or after the group start, include its objective ID.
   After the last admissible tick is sealed, an unsatisfied objective
   is expired even if later objectives remain open.

# Invariants

A prerequisite event cannot simultaneously satisfy its dependent objective.
Each reported event inside the window lacks at least one prerequisite.
A later witness never repairs an earlier miss. The author query leaves
the live cursor, accepted facts and recorded outcomes unchanged.

# Cost

One ordinary full evaluation plus O(G + E + (C + 1)P) inspection work
for G objectives, E events, C reported candidates and P direct prerequisites.
The query holds one outcome per objective and the returned evidence.
Output takes O(1 + P + C + M) space for M missing prerequisite entries.
Tied events can produce many entries. No diagnostics accumulate during
live simulation.

# Failure modes

A missing match says nothing about a person's intent or an action the
authority rejected. A different place or actor can exclude an event.
A matching event may be incidental. A missing witness can still become
available later. The result cannot prove that a change would have
succeeded or that a supplied journal is complete.

# Alternatives

[PM4Py token replay](https://pm4py-source.readthedocs.io/en/latest/pm4py.algo.conformance.tokenreplay.variants.html)
can enable transitions by supplying missing tokens[^replay].
[D-895](https://github.com/smichea/osage/blob/main/design/decisions.md)
requires preserving actual omissions. Evaluating every strictly earlier
group prefix gives the same answer at a quadratic event cost on dense histories.

# Oracle

Run `cargo test -p osage-mission diagnosis -- --nocapture`.
The [direct Rust controls](https://github.com/smichea/osage/blob/main/crates/osage-mission/src/tests/diagnosis.rs)
on 2026-12-20 checked 256 histories at nine cuts each. All 2304 diagnoses
agreed with repeated prefix checks and the incremental outcomes. For 256
matching events without their prerequisite, the reference inspected
32,640 earlier events. After the same final evaluation the query scanned
256 candidates. These are event counts, with no latency claim.
Further cases cover nonmatching fields, a shared candidate and prerequisite event,
expiry, early and late events, and invalid input after success.

# Reuse

Call `mission.diagnose(objective, events, now)` in a private author tool.
Supply only accepted commits from the correct branch and check any
world-specific event signatures. Compare `unmet` at the cut with
`missing` at each candidate. Keep private evidence out of player views.

[^history]: The mission history study distinguishes decisions, observations and accepted facts.
[^replay]: See the documented operation for adding missing tokens.
