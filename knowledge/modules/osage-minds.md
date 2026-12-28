---
type: Module
title: osage-minds
description: Resolve addressed evidence and propose actions from a person's own memory.
resource: https://github.com/smichea/osage/tree/main/crates/osage-minds
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, observation, memory, decisions]
sources:
  - id: jason
    title: Jason 3.3.0 message semantics
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: spiel
    title: OpenSpiel trajectories and observations
    resource: https://openspiel.readthedocs.io/en/latest/concepts.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give an individual a decision that can be explained from the evidence
delivered to that person. The library accepts no world snapshot, journal,
rendering time or access to other minds.

# Concepts

An observation has a recipient, visible source, topic, claimed value,
revision, observation time, delivery time, optional exclusive expiry and
ID. A policy binds an actor to trusted sources and one topic-to-verb rule.
Source identity attributes a report[^jason] without granting global truth.

# Architecture

Each mind stores admitted observations by ID. For a requested tick and
topic, find the highest delivered revision per source. Only then discard
expired support. Agreement yields a known value. No support yields
ignorance. Incompatible values yield conflict even at the same revision.
The direct policy proposes only known values and includes all active
evidence IDs in ascending order. A goal with [personal checks](../algorithms/personal-checks.md)
may prefer the leading sources under disagreement. Only their evidence
counts toward the goal. The optional `Proposal::preference` keeps other
active reports and checked forecasts separate. A current-tick active
report or a newly used check marks the reason as Observation. Otherwise
the reason is Memory. A report
rebased from before the start remains a memory even at tick zero.

# Interfaces

Use [`Mind::briefing`](../algorithms/role-briefing.md) for active
attributed claims and open personal commitments. It returns each
goal's supportable response or a reason to wait. It never consults a
pathfinder or a global verdict.

Use `Agenda::response` to recheck one [deliberate commitment](../algorithms/chosen-commitment.md)
without priority arbitration. A missing or unsupported goal yields no
proposal. Use `Agenda::evaluate` when the reason to wait can itself
influence a [search for information](../algorithms/deliberate-search.md).
Use `Agenda::information_need` to validate a specific goal and
topic before a search or [question](../algorithms/player-questions.md).
It keeps only reasons that further testimony could address.
For a [report](../algorithms/confirming-a-report.md) with its own
minimum, use `Mind::report_need`. It checks the speaker's current
belief and disclosed origins without requiring a personal goal.
Use `Agenda::can_wait_for` to test a [delay](../algorithms/awaiting-an-answer.md)
against the person's own commitments and expected reply time.
The forecast checks expiry and deadlines at that later time using
only reports and personal assessments available at the decision tick.
Call `Agenda::review_wait` to [protect a higher priority errand](../algorithms/priority-wait.md).
Its `WaitReview` gives the next review, consulted estimates and an
optional `Interruption` with the reason for acting now.

Use `Agenda::with_contingencies` to [link personal goals](../algorithms/personal-contingencies.md).
Use `Agenda::with_tracked_goals` to include additional goals
whose results can become [personal evidence](../algorithms/outcome-memories.md).
For each tracked goal, call `resolve` on timely fulfilment or
on expiry after the last eligible actions. `outcome` reports a
resolved result. Only activated goals can compete for a decision.

Use `Agenda::decide_with` for optional [stated origin requirements](../algorithms/stated-origins.md).
A known claim can fall short of the number of independent accounts a
person requires. Only admitted observations and the origin labels
actually disclosed to that person can contribute.

Construct `Mind::new(Policy)`. Deliver each `Observation` using
`observe(&report, now)` at its declared delivery tick. Use tick zero
for initial evidence. Query `support(topic, now)` for the ordered private
observation IDs underlying a known belief. Unknown or disputed claims
yield an empty list. For the private causes of [a question](../algorithms/asking.md),
`accounts(topic, now)` includes current disputed accounts as well.
Query `belief(topic, now)` for a `Belief` or
`propose(now)` for an optional `Proposal`. The policy and observation input
records reject unknown fields when deserialized. A wrong recipient,
untrusted source or identical repeat returns false. Invalid timestamps,
conflicting reuse of an admitted ID and mistimed first admission return
`MindError`.

Use `observe_live_cited` for an explicitly [cited account](../algorithms/citing-an-account.md).
Supply the name in this listener's vocabulary. It enters memory
on admission and follows the claim through compacted history.
A duplicate must agree on the citation as well as the claim.
Use `observe_live` for current decisions. A strictly lower revision
than a previously delivered report from the same source on the same
topic returns `Admission::Superseded`, even after expiry. Equal
revisions remain independent reports and can conflict. The host
reserves all incoming IDs and keeps the separate receipt audit.
Use `observe` to retain trusted historical inputs.

The [private prelude](../algorithms/private-prelude.md) compiles
earlier perceptions and encounters into `Opening`. Use `Opening::mind`
to keep the highest revisions of expired or superseded claims.
The host reserves all prelude IDs and admits physical contact.
Use `Prelude::compile_with` for [earlier speech](../algorithms/earlier-speech.md).
Supply the current book and complete earlier profiles. Apply trust
at receipt. Reserve `Opening::details` for author inspection.
Use `Prelude::compile_for` for [learning across encounters](../algorithms/learned-words.md).
Configure each listening rule once. Call `Mind::interpret` on delivery
and `Mind::learn` after the tick's perceptions. Restore a checkpoint
to query earlier readings. The observation history alone cannot
reconstruct missed or misunderstood words.

The [decision memory](../algorithms/decision-memory.md) can be compacted
in a forward-only simulation with globally fresh observation IDs.
An uncompacted observation history supports earlier belief queries.
`Mind::latest_revision` includes expired reports. The
[update check](../algorithms/report-revisions.md) uses it at assembly.

The [language module](../algorithms/language-contact.md) optionally
maps a speaker's known claim to a form with `Book::encode`.
To [select another account](../algorithms/alternative-reports.md),
resolve `Mind::known_with_support`, apply the world's policy and
look up the selected meaning using `Book::express`. This lookup
grants no evidence. Give only the resulting form to the
listener's decoder. A cited name accompanies an admitted reading separately. Then apply observation admission to the resulting
interpretation. The runtime world owns reception and timing.

An optional [private agenda](../algorithms/private-agenda.md) adds
`Goal`, `Target`, `Agenda`, `Decision` and `WaitReason`. Goals and target rows
reject unknown fields. Each goal supplies its own topic and uses the
existing policy verb. Its optional `targets` rows map a selected `value` to
a proposed `target`. Reading the proposal never changes the belief or
its support. `Mind::propose` always uses the policy topic and direct value.

For [travel memory](../algorithms/personal-travel-time.md), record a
`CompletedTrip` only at confirmed arrival with `Mind::remember_trip`
or `Mind::remember_trip_live`. The latter keeps a bounded window
and requires a checkpoint for a query before the latest arrival.
`Agenda::appraise` and `Agenda::deliberate` return private estimates
even for options blocked by a deadline.

# Invariants

Deliver a whole tick before requesting a proposal. Reading never consumes
a decision. Expiry cannot revive an earlier revision. An independent
source cannot overrule another merely by increasing a local revision
number. Rejected observations leave no trace in private state.

# Knowledge

See [human decisions](https://github.com/smichea/osage/blob/main/research/17-human-decisions.md)
and [compiler boundaries](https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md).
Run `cargo test -p osage-minds`. Five evidence controls cover every cut of a
three-report history, all six orderings of three simultaneous reports,
same-revision disagreement and rejected deliveries. The controls compare
the observation prefix[^spiel] and resulting proposals, including a
remembered destination revised by a delayed trusted message and the
support IDs at seven successive cuts. Agenda tests add choice
ordering, unavailable options, deadlines, explicit completion and
different responses to the same evidence. The deferral controls check
that a future delivery or personal assessment cannot alter a past
choice to wait.

# Reuse

Clone the mind at a host checkpoint. The host owns delivery order, policy
selection, action arbitration, cancellation, retry and action IDs. Keep
the policy, evidence and reasons private. An action proposal alone does
not certify physical feasibility, permission or acceptance.

# Limits

The reference retains all admitted records. A query scans them twice
with ordered lookups per source, plus temporary storage for sources and
support. The optional agenda compares authored priorities and can
use a traveller's earlier durations and checks of individual reports.
It cannot infer motivation or general reliability from these samples.
The caller must validate source identity, actual completion of
journeys and application-specific ID references.

[^jason]: Compare Jason's source annotations on received reports.
[^spiel]: Compare OpenSpiel's trajectory model with per-player observations.
