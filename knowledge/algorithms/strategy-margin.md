---
type: Algorithm
title: Delay margin of a witnessed strategy
description: Find when the actions or stopping times first need to distinguish two observations.
resource: https://github.com/smichea/osage/blob/main/crates/osage-run/src/strategy.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: lcp
    title: Linear-Time Longest-Common-Prefix Computation in Suffix Arrays and Its Applications
    resource: https://users.ime.usp.br/~cris/aulas/19_1_6957/KasaiLAAP2001-LCP.pdf
  - id: review
    title: The delay already allowed by a strategy
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md#the-delay-already-allowed-by-a-strategy
generated: { by: "OpenAI/Codex", at: "2026-12-20T13:57:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A successful strategy can distinguish two histories long before it
chooses different actions. How much later could the same observations
arrive while preserving every input and stop time?

# Idea

Two plays must learn of their first difference before their actions
diverge. Count how many common actions follow the first distinct
observation. Reuse an adjacent common-prefix argument[^lcp] on
the observation tree. Action sequences are not sorted.

# Method

For each pair of neighbouring outgoing edges at a decision, follow
the rightmost continuation on the left and the leftmost continuation
on the right. Count matching inputs until one stops, they disagree
or the current best bound is reached. If both stop together, this
pair imposes no tighter bound. Otherwise reduce the bound to the
count. Stop at zero.

Every adjacent pair of leaves occurs at one of these boundaries.
For any other pair, all leaves in between share at least the same
observation prefix. If every successive pair agrees in its inputs
through the proposed extra delay, equality of those input prefixes
extends to the endpoints. Hence the minimum over the boundaries is
also the minimum over all leaf pairs[^review].

# Invariants

A different stop time counts as a decision difference. The cap is
an inclusive upper bound for the query. A single branch or identical
action sequences through the same terminal time return the cap.
The result describes one strategy. It can order further probes in
a [tolerance search](delayed-observations.md) but cannot disprove
a different strategy.

# Cost

For a tree of N decisions and E observation edges, the search
takes O(N + E) operations apart from comparing inputs and O(1)
extra space. Each oriented walk takes one sibling edge and then
only extreme children. An edge already on one such walk cannot
belong to another walk of that orientation. No path enumeration
or state simulation is needed.

# Failure modes

The argument assumes complete branches, ordered observations and
deterministic actions. Coalescing distinct observation histories
or reusing it for policies with cycles would change the proof.
A tighter initial policy can still admit a better replacement.
Additional probes can cost more than an early ascending scan.

# Alternatives

Compare all leaf pairs for a small tree. To find the maximum over
all possible strategies, evaluate the bounded authority at successive
delays or bisect under the [monotonicity conditions](delayed-observations.md).

# Oracle

Run `cargo test --offline -p osage-run adjacent_boundaries -- --nocapture`.
[All pairs](https://github.com/smichea/osage/blob/main/crates/osage-run/src/strategy/tests.rs)
on 4,096 trees give 133,120 comparisons, with repeated decisions,
different stop times and equivalent paths. Five caps and rotations
of child order all agree with the pairwise minimum.

Run `cargo test --offline -p osage-scenario --test strategy -- --nocapture`.
The [appointment control](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#how-much-delay-can-the-player-tolerate)
uses a cap of 129 and the same two builds and menu. On 2026-12-20
the counts to prove the eight-tick limit were as follows.

| Probe order | Delays tested | Authority transitions |
| --- | ---: | ---: |
| All integers | 130 | 49,461 |
| Ascending to first failure | 10 | 2,726 |
| Endpoints then bisection, D-955 | 9 | 3,035 |
| Initial policy margin, D-956 | 3 | 864 |

D-956 tested 0, 8 and 9. The counts exclude replay, tree inspection
and other costs. No timing advantage has been established. A different
menu with an early departure and a later alternative starts with zero
margin and still admits an eight-tick strategy.

# Reuse

Call `Strategy::delay_margin(cap)` on a witness. Revalidate suggested
delays by searching the same menu and replaying the returned witness.

[^lcp]: Kasai and coauthors, adjacent longest common prefixes.
[^review]: Derivation for ordered observations and arbitrary actions.
