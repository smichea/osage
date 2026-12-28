---
type: Algorithm
title: A strategy across possible worlds
description: Find choices that work in every listed world using only the supplied observations.
resource: https://github.com/smichea/osage/blob/main/crates/osage-run/src/strategy.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: belief
    title: Contingent Planning as AND/OR forward Search with Disjunctive Representation
    resource: https://www.cs.nmsu.edu/~sto/ICAPS11.pdf
  - id: aima
    title: AIMA Python graph search
    resource: https://github.com/aimacode/aima-python/blob/master/search.py
  - id: memory
    title: OpenSpiel information state contract
    resource: https://github.com/google-deepmind/open_spiel/blob/master/open_spiel/spiel.h
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:15:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A different route can work in each of two reconstructions. The role
making the choice might have no way to tell them apart. Conversely,
requiring the same route even after a visible sign rules out a useful
strategy.

# Idea

Search over the set of authorities compatible with one observation
history[^belief]. The person chooses one input. All resulting
observations need a valid continuation[^aima]. Preserve distinctions
already made even if later observations agree[^memory].

# Method

1. Start a private trial state per model. The first menu is common.
   Each choice represents a whole group of simultaneous actions.
2. Charge one attempt for each model transition. Use an isolated
   state, [copying only with a sibling](search-state-retention.md).
   Check the stamp against this model's preceding stamp and
   project the allowed observation. Evaluate the private goal separately.
3. Group successors of this action by observation equality. Stop a
   branch if every member meets the goal at this cut. Otherwise push
   the group on the search stack. Every member continues, including
   one whose own objective is already met.
4. Save solved decisions in postorder. On a disproven action discard
   all decisions since its starting offset and try the next action.
   An unresolved child makes that alternative uncertain unless another
   child refutes it. A later successful alternative still suffices.
5. The policy cursor yields the next input. Advance it by the observed
   value. An unknown observation leaves it unchanged and reports an error.

# Invariants

There is no merge across histories, no hidden build ID at an action
choice and no conditional stop based on private success alone. Exact
equality of observations is part of the world contract. The proof
requires deterministic isolated trials, a truthful menu and an
authorized projection. End markers are free at the transition limit.
An empty build set is invalid. Every witness commits at least one group.

# Cost

For W models, horizon H and A attempts, the number of transitions is
at most A. Each accepted transition incurs one projection and at most
W observation comparisons. If B ancestors have another alternative
pending, at most O(W (B + 1)) states are live. Pending observation
groups on the same path hold disjoint sets of models. A decision
can buffer one next input. The policy forest under construction
holds at most O(W H) decisions and
edges, including solved siblings, with no recursive drop. Actual state
and observation sizes are world dependent. Exhaustive search may take
exponentially many calls in H. A transition limit alone does not bound
wall time or memory.

# Failure modes

A hidden ID, future event, unmet objective or source reference in the
observation can make an impossible strategy appear feasible. Suppressing
a legitimate cue can hide a strategy. An incomplete menu, backward
clock, invalid action or exhausted budget can produce unknown. A
committed refusal can itself be informative. A solution assumes
knowledge of the possible worlds and perfect recall of the declared
inputs. It makes no claim about how a person would solve the exercise.

# Alternatives

[Independent trials](mission-feasibility.md) establish existence in
each world. A constant projection gives a common fixed sequence.
The [comparison](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md#one-strategy-for-several-plausible-worlds)
discusses symbolic planning. No speed comparison with a symbolic
planner has been made.

# Oracle

Run `cargo test --offline -p osage-run strategy`. The
[controls](https://github.com/smichea/osage/blob/main/crates/osage-run/src/strategy/tests.rs)
enumerate 32,768 experiments with three worlds, two binary choices
and one binary cue dependent on the first action. Each world accepts
an arbitrary subset of the four action sequences. The reference tries
the eight complete policies independently. The 18-call budget covers
the full tree. On 2026-12-20 all answers agreed and each success replayed
through three fresh writers, 50,616 replays in total.

| Feasible in each world separately | One strategy using the cue | One fixed sequence | Cases |
| --- | --- | --- | ---: |
| Yes | Yes | Yes | 13,560 |
| Yes | Yes | No | 3,312 |
| Yes | No | No | 10,128 |
| No | No | No | 5,768 |

The controls also check masked successes, backtracking, time reversal,
incomplete coverage and a 20,000-decision path on a 256 KiB stack.
[Delaying the feedback](delayed-observations.md) preserves the
objective clock. A [margin](strategy-margin.md) identifies how
long the same decisions can survive missing recent observations.

# Reuse

Call `osage_run::strategy::search` with the models, a finite menu and
a projection. Choose a constant observation to suppress all clues.
Replay a fresh cursor against each model. Keep the entire strategy
private because it describes observations from all alternatives.

[^belief]: To, Son and Pontelli, contingent planning over belief states.
[^aima]: AIMA Python, action choice and universal successor checks.
[^memory]: OpenSpiel, perfect recall of action and observation histories.
