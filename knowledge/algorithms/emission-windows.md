---
type: Algorithm
title: Actor presence at event emission
description: Check that a compatible actor can be present during an objective and is present at the exact tick of each reported event.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/build.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, presence, simulation]
sources:
  - id: replay
    title: Mission histories and alternative decisions
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
  - id: compiler
    title: Common compiler and world responsibilities
    resource: https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T09:32:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two people can emit the same verb on different shifts. An objective
may fall entirely in the gap between them. Even if one person could
act in time, an event naming the absent person cannot serve as evidence.

# Idea

Bind every declared signature to its emitting actor's presence in the
[compiled setting](../modules/osage-scenario.md). A common check covers
different world adapters[^compiler]. Check the tick of each accepted
event independently of the point at which the journal is read[^replay].

# Method

1. Index signatures by actor, verb, optional recipient and optional
   object. Store the actor's entry and departure ticks in each row.
2. Keep the existing signature and mission checks first. For each
   objective, consider every signature matching its filters. A match
   is possible in time when `enters < end && start < leaves`. Reject
   the objective if no such signature exists.
3. For each proposed batch of accepted events, look up each exact
   signature. Record the first event outside `[enters, leaves)`.
   An undeclared signature takes precedence over that diagnostic.
4. Only pass a fully checked batch to the mission cursor. Apply the
   same check to the entire prefix used for a private diagnosis.

# Invariants

Entry is inclusive. Departure is exclusive. A wildcard allows any
single eligible actor. It never joins separate shifts across a gap.
The cursor remains unchanged on failure. A late event from a present
actor remains available for [diagnosis](objective-diagnosis.md).

# Cost

For S signatures, A actors and G objectives, indexing needs
O(S log(S + A + 1)) work and O(S) additional space. The temporal
check examines at most G times S pairs. One immutable ordered map
is shared across cursors. B new events require O(B log(S + 1))
lookup work and constant auxiliary space before mission evaluation.
An empty batch needs no signature lookup.

# Failure modes

One tick of overlap suffices. The resulting program may still have
no feasible journey, consent or successful ordering of prerequisites.
A recipient can be absent at dispatch. The world owns delivery, custody
and the specific circumstances of an action. This check cannot prove
that a producer supplied every event or that an event actually occurred.

# Alternatives

[D-873 and D-915](https://github.com/smichea/osage/blob/main/design/decisions.md)
separate the world adapter from the common program. A signature set
alone loses shift boundaries. Enumerating all ticks for each objective
is an exact reference on small schedules. Pairwise interval checks
avoid a cost proportional to the duration of a shift.

# Oracle

Run `cargo test -p osage-scenario --test emission`. On 2026-12-20 the
[direct Rust controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/emission.rs)
matched enumeration in all 216 builds covering 36 nonempty intervals,
three actor filters and two producer orders. Sixteen actor and tick
pairs agreed between diagnosis and incremental evaluation. Further
cases cover a bad event after a witness, atomic retry, diagnostic
precedence, an absent recipient and a physically infeasible trip.
These are correctness checks only.

# Reuse

Give `link` every signature a world can emit. Feed accepted groups to
`ProgramProgress::advance` and inspect a prefix with `Program::diagnose`.
The [mission evaluator](../modules/osage-mission.md) remains independent
of a particular world's population model.

[^compiler]: The compiler design assigns action arbitration to each world.
[^replay]: The historical mission study distinguishes ordered committed events from intentions.
