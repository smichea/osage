---
type: Algorithm
title: Recorded supports for an outcome
description: Follow one objective through accepted events and decisions to observations and their evidence.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/explanation.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, provenance, decisions]
sources:
  - id: prov
    title: W3C PROV data model
    resource: https://www.w3.org/TR/prov-dm/
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Knowing that an errand succeeded gives no indication of which report the
actor used, whether an older memory had been superseded, or whether the
receiver actually accepted an offer.

# Idea

Record the immediate inputs actually used by each mechanism, keeping
upstream private reasons out of a listener's report.[^prov]

# Method

Assign separate kinds of keys to observations, receptions, transmissions, attempts,
committed events and objectives. At dispatch, remember the speaker's
active supporting observation IDs. A [player's statement](player-statements.md)
adds `Cause::Statement` keyed by actor and tick. Its parents record
the evidence available before that tick's inputs. A confirming sight
can replace that evidence for the dispatch alone.
For an [alternative report](alternative-reports.md), the actual
dispatch cites `Cause::Contradiction`. This private step records the
signal, held value and chosen value. Its parents explain the
choice with current observations and either a player's decision or
an autonomous speaker's motive. Only the author sees this step.
When [confirmation](confirming-a-report.md) is missing on an
otherwise known belief, `Cause::Withheld` identifies the signal
and tick. It cites the current support, any question heard and
any deliberate statement. The rule's assertions support this
decision and the eventual dispatch. A consultation cites the
earlier question heard and the rule that prompted the check.
A [named report](citing-an-account.md) adds `Cause::Citation`
to the parents of dispatch. The name translation cites the rule
and the supporting account selected at dispatch. The person's
current evidence can change before delivery.
A [solicited reply](asking.md)
also cites `Cause::QuestionHeard`, which refers to the question
that reached the speaker. A [deliberate question](player-questions.md)
adds `Cause::Ask` with the asker's earlier accounts. Contact can
fail after this choice. `Cause::Question` can cite the asker's
disputed or insufficient accounts. None of these become a new
observation for the speaker. An [estimated wait](awaiting-an-answer.md)
remains a separate private decision record. A delivered report points to its
transmission, directly or through an audible form. Use `Cause::Observation`
for a live report that entered memory. Use `Cause::Reception` for one
ignored by the listener, rejected as untrusted or already superseded
when received. The private hearing record distinguishes these outcomes.
A clear sighting can likewise yield a superseded report. In that case
the sight record preserves the perception and the reception node cites
the visual evidence. Each [personal check](personal-checks.md)
has a `Cause::Assessment` keyed by the forecast ID. Its parents are the
interpretation and the later sight. A travel attempt cites the proposal's
supporting observations, any other reports weighed and the assessments
used. Record its tick and actor with the journey. When a
[passage is full](passage-capacity.md), include the attempted
link's assertions and the requests occupying the final tick of
each skipped interval. For [moving travellers](concurrent-crossings.md),
include both links and the earlier booking from the last geometric
exclusion on each evaluated link. An alternative link can supply a reason
to wait or take a detour. The role never receives these identities.
An admitted [earlier conversation](earlier-speech.md) points to
the speaker's earlier observations. Its own assertions include
the relevant period boundaries and vocabulary. The author can
inspect a failed contact separately through `Package::earlier_event`.
An arrival points to the attempt. A [standing offer](standing-offers.md)
refers to that arrival, or to the decision at the current location
when no journey was needed. If the person [waits for contact](recipient-wait.md),
insert a `Cause::WaitForRecipient` with the original decision
or arrival as parent and the waiting policy as evidence. The
subsequent offer points to this wait. A [competing errand](priority-wait.md)
can cause a new attempt. Cite the wait or existing offer and the
policy evidence alongside the new goal's support. The author can
see the reason even if the attempt fails. Acceptance cites the offer even when it
was made on an earlier tick. Attach the relevant
assertion IDs as provenance.

For a [tracked goal](personal-contingencies.md), record
`Cause::GoalResult` on timely success or closure. Cite the accepted
event or on-site decision for success. For a missed deadline during
a trip, include the initiating attempt. Later choices cite the
parent result and the evidence for the selected condition. The
author can inspect an expired personal result independently of a
mission objective.

For an [outcome memory](outcome-memories.md), the admitted observation
cites the personal result and the rule's assertions. A superseded
record has a reception cause instead. A later report cites the
actual evidence used at dispatch. Contact uses the position at
dispatch even when the result was recorded on a journey.

Index the private prelude and the included commits. Attach achieved
objectives to their first qualifying events and required predecessor
objectives. A met objective with a [civil cutoff](civil-deadlines.md)
also cites the clock and deadline assertions. Starting at the requested
key, follow parent references and
[positions of the parties](position-audit.md) until all reachable
nodes have been visited. The spatial evidence after a journey
cites an accepted attempt or the completed arrival, according to
the phase of the exchange. Return no explanation for
an absent node. Each result contains the tick and immediate supports.
When the [private prelude](private-prelude.md) generated the
opening state, earlier deliveries have negative ticks. Their causes
include expired and superseded evidence used at the time of speech.
For [language contact](language-contact.md), an addressed sound can
exist without an interpreted report. A successful interpretation
cites the audible form and the evidence for the listener's competence.
A [learned reading](learned-words.md) also cites the retained scenes.
Each `Cause::Lesson` leads to the sounds and direct observations
actually used. A prelude sound can point to the speaker's own
evidence even when the listener never understood that delivery.

# Invariants

An unobserved fact has no observation node. A transmission requires a
resolved belief. Only included history is searchable. The explanation
never becomes an input to a character policy.

The [decision memory](decision-memory.md) compares a trusted report
with revisions already received from the same source on the same topic.
Only a strictly lower revision is obsolete. Equal revisions may disagree.
A later revision leaves the earlier admission in the author's history.
An ignored or superseded report cannot wake a decision.

# Cost

The [private index](position-audit.md) scans the visible commits
once. Equality lookup of a recorded cause takes expected constant
time. For n visited nodes and e followed edges allow
O((n + e) log(n + 1)) work plus the spatial queries and evidence
copies. The result uses ordered maps. Reuse an `Audit` for several
queries about the same prefix.

# Failure modes

A pending or expired objective has no success witness. The result
does not identify every precondition or prove counterfactual necessity.
Check alternatives by executing a fork.

# Alternatives

A text explanation could describe a motive absent from the model.
A full private history would also contain facts irrelevant to this
decision. The selected graph records what this adapter used.

# Oracle

`cargo test -p osage-scenario` checks the path from an accepted score
through its trusted report, omitting the previous location. The sighting
test checks the dispatch's direct observation, incomplete prefixes,
an opaque panel and a range limit.
The `report_audit` controls compare a branch ignoring a report with
its original, distinguish an uninterpreted sound from an untrusted
reading, and check supersession after prelude expiry. A stale report
cannot retry a previously refused journey. Equal-revision disagreement
still reaches the agenda. A clear but stale sighting cannot supply
evidence for a later transmission. Restore and compare the receipts.

# Reuse

Use this projection from [the authoring module](../modules/osage-scenario.md)
only with permission to inspect the private history.

[^prov]: W3C PROV distinguishes entities, activities and derivations.
