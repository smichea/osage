---
type: Algorithm
title: Comparing the inputs of each role
description: Find the first different perception per person without confusing the private journal with an observation.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/perceptions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [agency, perception, replay]
sources:
  - id: study
    title: Mission design and replay
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A different report ID can leave the listener with the same claim.
A traveller can change what two observers see at different ticks.
A verdict or a list of dispatches cannot answer when either
observer first experienced a difference.

# Idea

Project each branch through the same observation boundary as an
authorized role[^study]. Compare the tick and the inputs in that
role's delivery order. Keep the author's private comparison separate
from any one player's view.

# Method

Require the same compiled package and cut on both sides. Skip the
common prefix of equal commits. For each subsequent tick, merge
sounds, interpretations, addressed questions and admitted sights
as for [individual perceptions](role-perceptions.md). Collect two
vectors for each recipient encountered at this tick, excluding roles
whose first difference is already known. Compare them in order.

Keep the earliest difference for this observer. Its index is local
to this tick and role. A missing item on one side means the paired
vector ran out. At a later tick the observer could still experience
the same input. Discard both vectors, then advance. Stop after the
last tick or after finding a difference for every role.

# Invariants

* Only experienced inputs count here. Hidden motives, unanswered
  attempts, private signal IDs and evidence never cause an entry.
* A sound heard without interpretation counts as an input.
* Two otherwise equal admitted answers with different [cited names](citing-an-account.md)
  are different inputs for the recipient. The author sees this
  distinction even if a legacy client omitted names on the wire.
* Equal observations need not imply identical positions, commitments
  or outcomes. Compare the [event and witness](branch-continuation.md)
  separately.
* The complete cross-role report is for the author. Network and
  session code cannot return this map to a player.

# Cost

For a suffix of T ticks with R perception records and A actors,
the batched pass costs O(T + R log(A + 1)) plus the usual checks
for admitted sightings. Memory holds one entry per changed person
and one tick of paired inputs. Checking model equality, finding
the shared prefix and comparing objective proofs have separate costs.

# Failure modes

The comparison describes experienced inputs. It does not infer a
mental cause, measure the rendering of a sight or compare what a
player saw on a screen. Rebuilding the setting requires a new
package comparison.

# Alternatives

An independent reread of both runs for each role gives the same
reference result and revisits other people's inputs. The
[batched reader](shared-perception-pages.md) can return every item
over a range when further context is needed.

# Oracle

`cargo test -p osage-scenario --test observer_comparison` compares
the grouped pass with individual inspection at every prefix in
six pairs of histories. Ignoring and missing an unspoken semantic
report are indistinguishable to the role. An unrecognized form
can change the projection without changing a belief. Two witnesses
see the traveller at ticks 13 and 14. A delayed question can leave
the answer unchanged.

# Reuse

Compare `first_feedback` separately to find the first difference
in the author's [personal result records](outcome-memories.md).
A self-attributed claim can change the current briefing without
adding a transient input. A later delivery to somebody else can
appear in that listener's `first_perceptions`.

Read `compare(&left, &right)?.first_perceptions` in the private
author tool. Each `PerceptionChange` has a tick and a zero-based
difference. The command-line report counts inputs from one.

[^study]: The replay study compares ordered observations and committed actions.
