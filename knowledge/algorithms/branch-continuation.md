---
type: Algorithm
title: Branch continuation
description: Replace a recorded frame and recompute consequences through the same visible horizon.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/comparison.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, simulation, replay]
sources:
  - id: replay
    title: Missions in space and time, replay and alternative decisions
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
  - id: spiel
    title: OpenSpiel concepts and game histories
    resource: https://github.com/google-deepmind/open_spiel/blob/master/docs/concepts.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T13:13:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A partial run may end with a pending objective. Extending only its
alternative to the mission deadline can manufacture a difference even
when every decision is identical. Filling later frames with silence
can also erase a participant's orders.

# Idea

Treat a simultaneous group as a single decision[^spiel]. Fix the last
observed cut and make the continuation policy explicit[^replay].
Resubmitting later commands is a counterfactual assumption that the
participants issue the same commands despite a changed situation.
It provides no evidence that they would actually do so.

# Method

A scenario commits one frame per tick from zero. For a visible cut N
require a replacement tick T in [0, N). Restore and verify the first
T commits from the initial checkpoint. Fork the writer with a fresh ID
and reason. Submit the whole replacement frame at T, including any
concurrent controls or orders the author intends to retain.

For each remaining recorded tick through N − 1, use one of two policies.

- `Autonomous` requires an empty input and no present manually controlled
  role. The replacement can explicitly release a role.
- `Resubmit` submits the reference inputs in order, including empty
  frames. The authority rechecks control, travel and dispatch and
  computes every downstream receipt.

Compare model identity first, then equal cuts, then the common prefix,
events and objective projections. For the [first different perception](observer-comparison.md)
of each person, project the remaining ticks in pairs. An event ID orders facts within a
run. To compare a successful objective across runs, look up each
witness in its own receipt at the recorded tick. Subtract the receipt's
first event ID to locate the event in its contiguous sequence. Check
tick, actor, place, verb, recipient and object. Preserve both original
outcomes in the first difference, even when their local IDs coincide.

# Invariants

The reference stays immutable. No retained journal suffix beyond the
reference cursor supplies an input. An accepted child has exactly N
commits. A transition error exposes the failing tick and discards the
partial child. An admitted order can still produce a new travel refusal.
The first outcome difference follows authored objective order. The
separate list of changed verdicts follows increasing objective ID and
only tracks transitions among pending, met and expired.

# Cost

A successful branch executes N transitions including prefix verification.
Restoring the cursor copies references to the full retained journal,
including any hidden suffix. Forking copies T prefix references.
Allow space for a package clone, live states and the new suffix.
Autonomous checks also visit manual roles at each later tick until
finding a present one.

The final outcome pass takes expected linear time in the number of
objectives. The mapped journal slice supports direct tick access.
Each proof needs at most two event lookups. A hash set stores changed
verdict IDs for membership checks while the ordered catalogue determines
output order. No journal copy is needed for comparison.

The additional perception pass visits paired receipts from the
divergent suffix until every role has a difference or a run ends.
It checks each encountered perception against an ordered map of
up to R roles in O(log(R + 1)) time. Temporary paired streams hold
at most a single tick of each run, plus the first difference for
each role with changed perceptions.

# Failure modes

An empty run or its exclusive endpoint has no frame to replace.
A blank reason or reuse of the reference ID or its immediate parent's
ID fails. Global uniqueness remains the caller's responsibility.
The replacement can deliberately remove any part of the target frame.
The guard protects subsequent frames only.
Two identical facts can have different causes. Comparing witnesses
does not compare their full ancestry. A different proof can also yield
identical outcome records when a wildcard permits a different actor
or place at the same tick and local sequence number. Resolve each
record in its own history to explain the difference.

# Alternatives

Use `simulate_until` for independent idle simulation. A live handoff
requires an authority admitting fresh decisions. A system with several
commits per tick would need a phase and sequence cut.

# Oracle

Run `cargo test -p osage-scenario --test continuation`. The
[controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/continuation.rs)
require a matching prefix at cut 39 even with 130 stored commits.
Delaying delivery of the report sent at tick 39 must change only
objective 102's verdict.
An earlier departure must turn an accepted order at tick 2 into an
in-transit refusal. Removing control must instead reject the script at
tick 2. A replacement order without control must fail at tick 0.

Run `cargo test -p osage-scenario --test proof_comparison`. The
[proof controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/proof_comparison.rs)
insert an unrelated arrival before three proofs at tick 70. All three
IDs shift without changing any proof. Swapping the actor or place of
a wildcard arrival at fixed ID and tick must change the proof alone.
Reversing authored order checks the distinct reporting orders.

# Reuse

Call `branch_at` on an isolated reference and compare the returned
writer immediately, before any further input. Record the continuation
assumption in the reason when retaining the branch. Its commands alone
cannot identify the rationale for resubmission.

[^replay]: [Replay study](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md).
[^spiel]: [OpenSpiel concepts](https://github.com/google-deepmind/open_spiel/blob/master/docs/concepts.md).
