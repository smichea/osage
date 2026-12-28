---
type: Algorithm
title: Bounded mission feasibility by replayable decisions
description: Find an admitted input sequence or distinguish finite exhaustion from an incomplete search.
resource: https://github.com/smichea/osage/blob/main/crates/osage-run/src/feasibility.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: actions
    title: OpenSpiel legal actions
    resource: https://openspiel.readthedocs.io/en/latest/api_reference/state_legal_actions.html
  - id: child
    title: OpenSpiel child states
    resource: https://openspiel.readthedocs.io/en/latest/api_reference/state_child.html
  - id: history
    title: Missions in space and time, replay and alternative decisions
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:15:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A route to a meeting can exist even if no admitted sequence lets the
traveller learn the meeting point and complete an exchange on time.
Authors need a reproducible example or a precise limit on a negative result.

# Idea

Use the actual authority to try whole decision groups, including joint
actions[^actions]. Isolate each trial[^child] and transfer the
[parent state](search-state-retention.md) on its final choice. Share
the active prefix of the search and return the input groups that a fresh
[writer](../modules/osage-run.md) can replay[^history].

# Method

1. Test the initial state with no receipt. A successful empty path is valid.
2. Keep earlier states and stamps where another alternative remains.
   Buffer one such alternative and its depth. End markers distinguish
   an exhaustive list from a partial sample.
3. Charge one attempt before applying a candidate to its private state.
   Discard a rejected trial or backward stamp and mark coverage incomplete.
   An accepted refusal is a normal transaction. Test its state and receipt.
4. Return the active path on success. Otherwise descend in author order.
   Backtrack at the horizon or an end marker. Remember incomplete coverage
   across siblings. A later witness still counts.
5. Return unknown if another candidate would exceed the budget. End markers
   cost no transitions. Only a completely closed traversal can establish a
   contradiction within this domain and horizon.

# Invariants

Only committed groups extend a prefix. Equal stamps are legal. The horizon
counts groups, even if several share one tick. Search never merges states
that might differ in hidden causes. The world must supply deterministic
callbacks, isolated clones and lawful alternatives. Waiting requires its
own input when it changes the world.

# Cost

For A attempted transitions the search calls the model A times. Only
trials with an untried sibling require a state copy. At most 2A + 1
choice queries and A + 1 goal checks are needed. At depth D with B
pending forks the search retains D inputs, B buffered alternatives and
up to B + 1 live states. Actual bytes depend on sharing. At branching factor
b and horizon H a full traversal can take the sum of b^i for i from 1
through H. The budget limits calls, not the cost of one callback.

# Failure modes

A false claim of exhaustive choices invalidates a contradiction. A partial
action sample, missing external answer or uncertain role permission needs
an incomplete marker. A witness establishes existence for one execution.
It need not be shortest or discoverable by a player with limited information.
A goal spanning multiple receipts needs relevant progress in model state.
Use [common strategy search](common-strategy.md) when one participant
must act on limited information across several builds.

# Alternatives

[D-876](https://github.com/smichea/osage/blob/main/design/decisions.md)
compares independent replay of each finite input word with retaining
only the current path. Breadth-first search can minimize group count at
the expense of retaining a frontier. The chosen search may spend its
budget on an early subtree.

# Oracle

Run `cargo test -p osage-run feasibility -- --nocapture`. The
[direct Rust tests](https://github.com/smichea/osage/blob/main/crates/osage-run/src/feasibility/tests.rs)
on 2026-12-20 compared all 512 targets in a binary tree of depth eight.
All 511 reachable targets had a witness verified by a fresh writer.
For the missing target, traversal took 510 model calls against 2048
for replaying all 256 complete words. At 509 attempts the result was
unknown. These are deterministic transition counts, independent of CPU
and display resolution. See the [512-person comparison](search-state-retention.md)
for time and memory measurements on compulsory waits.
Other cases cover a backward phase, mutation before rejection, incomplete
siblings, zero budgets and an iterative chain of 8100 groups.

# Reuse

Use this in a private editor. Project each actor's permitted view before
enumerating actions. Inspect [objective evidence](../modules/osage-mission.md)
after commitment. Keep counterfactual paths and future receipts private.

[^actions]: OpenSpiel groups simultaneous choices into legal joint actions.
[^child]: A child trial starts from a copy of the current state.
[^history]: Reproduce accepted decisions through the same authority.
