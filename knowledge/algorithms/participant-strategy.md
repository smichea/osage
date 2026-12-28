---
type: Algorithm
title: A participant strategy across mission builds
description: Check one role's decisions using the information actually returned to that player.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/strategy.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: host
    title: Scenario player controls
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario.rs
  - id: memory
    title: OpenSpiel information state contract
    resource: https://github.com/google-deepmind/open_spiel/blob/master/open_spiel/spiel.h
generated: { by: "OpenAI/Codex", at: "2026-12-20T13:58:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A common plan that depends on a mission verdict, an author's explanation
or the build ID cannot be followed by the person playing the role.
Consider the same appointment in two rooms. An answer arriving on the
choice tick can already be too late.

# Idea

Bind [common strategy search](common-strategy.md) to one occupied
seat[^host]. One hypothesis is one independently compiled authority.
Compare a shared fixed sequence with decisions that use only the
participant's own inputs, retaining earlier distinctions[^memory].

# Method

Require the same role ID and name, continual playability, cadence,
duration, destination IDs, selected event predicates and transitive
prerequisites. Windows may vary. Start with one common group. At tick
zero request control for that role. Admit only optional travel orders
to listed destinations. An unlisted tick has one empty order choice.

Use the role's [view and briefing](role-briefing.md), the current
tick's [perceptions](role-perceptions.md) and their own order result.
The actual route, reason graph, timing of future messages and others'
inputs stay private. A controller submits an order before the first
perceptions of its tick. A fixed strategy projects every step to the
same empty value.

Verify a witness with a fresh writer for each build. Check the original
menu before every input and the actual goals at the stopping cut. Read
only one seat after each committed frame to advance the strategy.

# Invariants

There is no signal adjustment, order for another role, automatic
release or advance warning. An ordinary refusal is an observation.
A hidden early success never stops a branch on its own. Names and
numeric checks cannot guarantee identical meaning across unrelated
worlds. The author vouches for consistent IDs and an authorized menu.

# Cost

Each search has its own transition budget. In addition to
[search costs](common-strategy.md), each trial step checks the current
outcomes. The participant mode also constructs the view and briefing,
scans input rows and checks order results. A witness retains possible
observations, including briefings, across branches. Each independent
verification replays at most one full horizon per build.

# Failure modes

A role with intermittent access, local control gaps, input latency or
a different feedback channel requires a different experiment. Ordinary
travel excludes explicit goal selection and redirection of a pending
departure. The proof covers one role, known menus and a finite author
selection. An unmodelled branch can produce a new observation, which
must stop the test.

# Alternatives

[Author trials](mission-feasibility.md) can vary messages and several
roles at once. They ask whether some history can achieve the objective.
An editor comparing source material without playing it should use a
[proposal comparison](proposal-changes.md).

# Oracle

Run `cargo test --offline -p osage-scenario --test strategy`.
The [two desks](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#can-one-participant-solve-both-versions)
give 180 combinations of message receipt and choice time. All agree
with an independent calculation. The player can choose after receipt
only. A 70-tick journey must end before 120. At choice 41 the fixed
search exhausts 438 transitions. With a distinct report at 40 the
participant search finds a witness in 258 transitions. Both paths
replay, accepted at 56 and 111. Changing private IDs and evidence
alone cannot authorize different choices.

Run `cargo test --offline -p osage-server --lib scenario::tests::strategy`.
Two message timings at four clock ratios replay the same 111 commits
as their direct controls, including a refusal in transit. Each
strategy cursor receives only the assigned view, briefing, perception
page and resolution. A seat sees no strategy tree.

# Reuse

Prepare independently approved drafts or recipes. Compare
`strategy::Study::search` in `Fixed` and `Participant` modes. Replay
with `Study::replay`. Test [delayed feedback](delayed-observations.md)
with `Information::Delayed` or `Study::tolerance`. Treat a budget
shortfall as inconclusive.
Never send the plan or the author's comparison to a session.

[^host]: In-process player assignment and projection.
[^memory]: OpenSpiel, perfect recall.
