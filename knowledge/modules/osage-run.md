---
type: Module
title: osage-run
description: Keep private checkpoints and ordered alternative histories of a deterministic authority.
resource: https://github.com/smichea/osage/tree/main/crates/osage-run
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, history, replay]
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:15:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Reproduce the prefix of a simulation, change one admitted input and
recompute the future in a distinct run.

# Concepts

A model contains the immutable execution package. A transaction consumes
one group of inputs, changes state and returns a clock stamp and a
receipt. The number of committed groups defines a cut. A checkpoint
includes private state and references to its prefix.

# Architecture

The generic library uses only Rust's standard library. The world supplies
state, input, receipt and error types. The live writer keeps ordered
immutable entries. A restored cursor can verify its recorded continuation
or fork into a fresh writer. A failed operation leaves its parent intact.

# Interfaces

Implement `Model::start` and `Model::transition`. A transition consumes
an isolated trial state and returns a `Transition` containing the
stamp, receipt and resulting state. The default `Model::apply` helper
replaces a direct caller's state only on success. Use `Run::advance`,
`checkpoint`, `restore`, `fork` and `commits`. A cursor with
`is_replay()` may be verified but cannot become a live authority.
Use `fork_writer` to admit the first input later. Compare two projections
with `first_difference`. Choose a stable global run ID in the host.
For [finite author checks](../algorithms/mission-feasibility.md), use
`feasibility::search` with a horizon, transition budget, authorized
choices and a goal predicate. Replay the returned input sequence with
a fresh writer. A contradiction applies only to a closed input domain.
For [one strategy across several builds](../algorithms/common-strategy.md)
use `strategy::search` with a common menu and a private goal test
separate from the observation. Advance each witness cursor using the
participant's actual observation after each commit.
Use `strategy::delayed` to test [delayed feedback](../algorithms/delayed-observations.md).
A [delay margin](../algorithms/strategy-margin.md) applies to that
witness alone. Both searches may [look one input ahead](../algorithms/search-state-retention.md).
The menu must be pure, including at a last alternative.

# Invariants

A tick or a human revision label alone never identifies the cut.
Build equality must cover every authoritative setting. The state clone
must isolate mutable data. External answers enter as recorded inputs.
An equal-tick decision group is indivisible.

# Knowledge

[Restoring an ordered prefix](../algorithms/run-prefix.md) explains
the checks and their cost. Run `cargo test -p osage-run` and
`cargo test -p osage-scenario --test authoring`.

# Reuse

[osage-scenario](osage-scenario.md) supplies one model.
Other authorities can implement the trait without adopting its actions.
Archive access is distinct from permission to play a role.

# Limits

The initial implementation keeps checkpoints in the process. It copies
the working state per transaction and retains one entry per commit.
The [scenario archive](../algorithms/scenario-archive.md) uses
`into_replay` to seal its separately reconstructed authority.
It cannot enforce functional purity or detect an external side effect
inside a host model. Use a single logical authority.
