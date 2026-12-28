---
type: Algorithm
title: Private agenda
description: Choose among private goals using dated evidence and estimated completion times.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/agenda.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, simulation, planning]
sources:
  - id: jason
    title: Jason BDI tutorial
    resource: https://jason-lang.github.io/jason/tutorials/hello-bdi/readme.html
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T01:34:54Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A person with several goals can pursue a less urgent one while waiting
for evidence about another. A world map may already contain the right
destination, but the actor needs a source of their own.

# Idea

Separate the motivation to act from the belief needed for action[^jason].
Use the person's private estimate to test a deadline[^study]. Let the
world determine what actually happens.

# Method

Examine unfinished goals in stable ID order. A goal opens inclusively.
Require the checked sum of the current tick and estimated duration to
precede its deadline strictly. For each timely goal, resolve its topic
from the actor's admitted observations. Withhold an action if support
is missing. In a dispute require a unique leading value from the
actor's [personal checks](personal-checks.md). An omitted or empty
`targets` list uses the selected value directly. For a nonempty list,
sort rows by value once at construction and look up the selected value
by binary search. A miss
blocks this goal with `Unmapped`. After checking any origin
requirements, [recall earlier journeys](personal-travel-time.md)
when enabled. Use the goal's duration as a floor. A longer
estimate can block the proposal with `TooLate`.

For a [question](player-questions.md), look up one pending goal
by its own key. Require the exact topic before evaluating it.
Only a missing, disputed or insufficiently corroborated answer
warrants seeking further information. A closed deadline,
a supported destination or an absent response mapping gives
no such reason.
Choose the highest priority among remaining
options, then the earliest deadline, then the smallest ID. Use the
policy verb, the resulting target and the IDs of supporting observations.
Return blocked goals and their reasons in ID order. Keep eligible
runners-up pending.

# Invariants

Goal provenance never becomes a personal observation. Unknown or
future evidence cannot provide the target. Even when two values map to
one response, disagreement blocks the proposal by default. A goal-specific
preference never changes the belief. Repeated decisions do not
advance time or consume goals. A host-confirmed completion removes only
that goal in that branch.

# Cost

With at most T rows per goal, sorting takes O(T log(T + 2)) time
per goal and each table occupies O(T) space. For G pending goals,
R admitted observations and S distinct sources, a decision costs
O(G × (R × log(S + 2) + log(T + 2))) time including ordered lookups.
Each timely goal queries its own evidence. A disputed goal with
personal checks also ranks sources and sorts the consulted checks. The scan
retains a single winner, blocked reasons and temporary evidence lists.
With travel memory an open goal may resolve its topic even when
the authored estimate is already too late. For K recent journeys
each supported destination adds O(K) work and space for an audit.
Repeated topics may repeat work.

# Failure modes

Reject duplicate goal IDs, repeated value keys within a goal and
empty or reversed windows. A finish at
the deadline, a longer estimate or overflowing addition means TooLate.
A person may underestimate a journey, change a preference on new mail
or starve a lower priority goal. The host owns commitment, cancellation
and retries. Do not equate a proposal with arrival. While waiting to
depart, an [opt-in review](reconsider-wait.md) may request another
response for the same goal on newly admitted evidence.

# Alternatives

The original single rule in [osage-minds](../modules/osage-minds.md)
suffices for a single question. Jason supports more general plan
selection. The bounded scan makes the reasons for withholding an
option inspectable without searching future world states.

# Oracle

Run `cargo test -p osage-minds`. On four known topics, 24 goal orderings
and 16 ticks yielded 384 matches to independent pairwise selection
with wider finish arithmetic. Other controls cover single-rule parity,
missing and disputed claims, expiry, untrusted or misaddressed mail,
a completion fork, exact deadlines and timestamp overflow. Mapping
controls cover row order, duplicate keys, a missing response, revision
and disagreement even when both answers lead to the same target.

# Reuse

Use `Agenda::review_wait` for the [last supported departure](priority-wait.md)
during an existing commitment. It ranks only urgent, strictly more
important goals and returns the next review time if needed.
Use `Agenda::can_wait_for` to test whether [waiting](awaiting-an-answer.md)
on one blocked goal can preserve the current response.
Use `Agenda::evaluate` for the answer or reason to wait on one
pending goal. A world may use it to [seek evidence](deliberate-search.md).
Use `Agenda::response` for one [player-selected commitment](chosen-commitment.md).
A [role briefing](role-briefing.md) uses the same per-goal evaluation
without ranking the eligible options. Build one `Agenda::new(&goals)` per person. Call `decide(&mind, now)`
after all mail for a decision tick. A listener who attributes a text to
author 403 might consult desk 9 via `"targets": [{"value":403,"target":9}]`.
A message about the author still carries 403. A scheduler must also account for
openings, evidence expiry, completion and feasibility thresholds. For
example, before 30 with an estimate of 14, tick 15 is feasible and
tick 16 is too late. Keep the agenda in private checkpoints alongside
its mind. Call `complete(id)` for a simple goal only upon the
world's completion signal. For [linked goals](personal-contingencies.md)
and standalone goals with [outcome memories](outcome-memories.md),
use `resolve` with the actual tick and outcome. `is_pending(id)`
excludes dormant and resolved branches. The reference adapter retires
a location goal even when the actor was already at the target. For a
[standing offer](standing-offers.md) the signal is acceptance instead.

[^jason]: Jason distinguishes goals, beliefs and intentions.
[^study]: The station control separates travel estimates from adjudication.
