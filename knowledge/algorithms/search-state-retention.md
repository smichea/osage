---
type: Algorithm
title: Retaining speculative states
description: Keep trial states only while another alternative may need them.
resource: https://github.com/smichea/osage/blob/main/crates/osage-run/src/feasibility.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [planning, replay, memory]
sources:
  - id: child
    title: OpenSpiel child states
    resource: https://openspiel.readthedocs.io/en/latest/api_reference/state_child.html
  - id: gecode
    title: Modeling and Programming with Gecode, depth-first search
    resource: https://www.gecode.dev/doc/latest/modeling/search-engines/started/
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:15:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

During a long interval of compulsory motion the elapsed clock changes
at every step. Keeping a full parent state on each step can turn
a cheap shared page into a series of live, distinct copies.

# Idea

An independent child[^child] preserves an alternative. When only
one alternative remains, the child can own the original state[^gecode].
The authority still needs to run once for each world at each step.

# Method

Look one input ahead in the private author's menu. A following input
means the parent must survive. Save the input alongside the parent for
later. Both end markers permit ownership transfer. An incomplete list
allows a positive result and prevents the list alone proving failure.

* [One authority](mission-feasibility.md) stores only outstanding
  forks, the depth for restoring the input prefix and the incoming
  clock stamp. A failed trial drops its own state.
* [Several worlds](common-strategy.md) retain a frame for the
  pending observation groups and decision. Move the state vector on
  a final trial. Otherwise clone only as far as the attempt budget
  and first failure allow. Each group owns distinct successors.

# Invariants

All menus are deterministic and side-effect free. A query may now
happen earlier, even for an alternative that is never attempted.
Never read past either end marker. The first call beyond the budget
still cannot run. A failed state never supplies a subsequent trial.
Live writers, direct application and saved checkpoints obey their
original isolation rules.

# Cost

At most one extra menu entry per pending fork. For W worlds and B
ancestral decisions with a remaining sibling, at most W × (B + 1)
live model states are necessary. Each model occurs in just one
outstanding observation group below an action, plus its pending
fork copies. The bound counts states transferred into and out of
the model. It excludes any temporary storage internal to the model.
A full decision tree, observation log and even an input path can
still be large.

# Failure modes

A costly menu can make the extra lookahead expensive. Large inline
inputs increase the frame size even when no sibling remains.
If state clones share writable internals, sibling isolation fails
with either algorithm. The worst case still retains a fork at
every depth.

# Alternatives

[Retaining every parent](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md#which-parent-states-must-survive-a-decision)
avoids early choice queries. Replaying discarded parents trades memory
for extra transitions. These would count against the attempt budget.

# Oracle

Run `cargo test --offline -p osage-run retention`. With 10,000
mandatory steps the single search peaks at one state. The search
with three worlds gives different observations after a seven-step
delay and peaks at three. Both perform zero state clones. The
previous copy-per-trial rule requires 10,000 and 30,000 clones.
A rejection in the second of three worlds copies just the first
two. Repeat with all budgets up to five and an incomplete menu.

On 2026-12-20 an additional local comparison with the previous
implementation used 8,192 generated models and 21 budgets in each
search. Choices included empty and partial menus. Models could
reject a transition or reverse a clock. All 344,064 reports and the
order and arguments of 1,952,328 transitions agreed.

Run `cargo run --offline --release -p osage-scenario --example population -- --planning`.
On this host, CPU 3, four processes per version in ABBA then BAAB
order gave 36 timed samples per cell. The same 512-person builds ran
to the final tick, with one mandatory action per step and a constant
observation for the pair. Times in ms are medians, excluding build
setup and result destruction.

| Authority activity | Ticks | Single before | Single after | Pair before | Pair after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Idle | 1,024 | 0.241 | 0.128 | 0.614 | 0.378 |
| Staggered | 1,024 | 3.389 | 1.221 | 7.011 | 2.335 |
| Sustained | 32 | 21.829 | 19.508 | 46.015 | 41.373 |

Median process peak RSS over the whole command fell from 61,196 to
22,866 KiB, including setup and all test builds. Staggered pair
samples ranged from 6.10 to 11.56 ms before and 2.13 to 3.36 ms
after. Sustained pair ranges overlap, 41.76 to 61.50 ms before
and 36.27 to 56.36 ms after. These measurements concern the author
search on one processor. They provide no client frame time or
bound on general branching menus.

# Reuse

Use the normal search functions. Supply pure menus with explicit
end markers. Prefer small handles to large per-choice buffers.
A state whose only owner is the model can update its private pages
in place.

[^child]: OpenSpiel creates an isolated successor on a cloned state.
[^gecode]: Gecode saves the final copy when a branch has no pending sibling.
