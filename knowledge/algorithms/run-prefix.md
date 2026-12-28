---
type: Algorithm
title: Restoring an ordered decision prefix
description: Validate a checkpoint and recompute a continuation without a second writer on the same history.
resource: https://github.com/smichea/osage/blob/main/crates/osage-run/src/lib.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, replay, causality]
sources:
  - id: study
    title: Mission history and alternative decisions
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T08:16:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fixed tick and the positions visible to a client omit private memories,
pending work and the order of simultaneous actions.

# Idea

Bind a complete checkpoint to its build and input history. Keep one
writer and make each resumed alternative explicit.[^study]

# Method

Clone the live working state for an admitted group. Run the transition
on the clone, check nondecreasing (tick, phase) and assign a one-based
ordinal. Commit the new state only on success. A world refusal can
itself be a valid receipt. Save private state and immutable entry
references when checkpointing.

For a requested cut, check structural model equality, the bounds of
the cut and all prefix entries. Restore the private state. Reapply the
recorded inputs in order and compare receipts and stamps exactly. When
restoring the current cut also compare final state. A restored cursor
cannot append beyond the original end. A fork keeps only entries through
its cut, names its parent, records a reason and applies the intervention
as the first new transaction. With `fork_writer` the first transaction
can wait for a live controller. No later input is carried forward.

# Invariants

No transition mutates the original state before acceptance. A branch
can use a compatible ancestor checkpoint only where the complete prefix
agrees. Model code must explicitly include every pending cause in state.

# Cost

One transition clones the working state. A checkpoint takes one clone
and O(n) references for n included commits. Restoration keeps a vector
of references to the original history, verifies the saved prefix and
recomputes every intervening transaction. The cost of comparing a
receipt depends on its size.

# Failure modes

A conflicting input needs a fork. A backward clock, incompatible
build, bad cut, mismatched prefix or changed receipt stops verification.
The host owns ID uniqueness among independently created runs.

# Alternatives

[Ordered door records](paris-door-events.md) reproduce one domain's
commits. This generic mechanism accepts other deterministic models
without assuming a persistence format or deduplication policy.

# Oracle

`cargo test -p osage-run` includes equal stamps, receipt corruption,
rollback and refusal of a second writer at the tip. The
[authoring controls](../modules/osage-scenario.md) compare all 131
cuts of a 130-tick history including in-flight messages and journeys.

# Reuse

Keep external effects outside transition code. Use an explicit new
intervention when replacing a human decision.

[^study]: Comparison of OpenSpiel histories and the local ordered journal.
