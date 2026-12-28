---
type: Algorithm
title: Asking for an answer
description: Enable one reply only after a person with a private question reaches the speaker.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/inquiry.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [agency, perception, communication, replay]
sources:
  - id: jason
    title: Jason send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: nats
    title: NATS request and reply
    resource: https://docs.nats.io/learn/core-nats/request-reply
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A speaker's opportunity to volunteer an opinion cannot show whether
they received a question. Silence can mean lack of contact, ignorance
or interruption. None of these supplies a negative answer.

# Idea

Like an asynchronous request in Jason[^jason], asking allows the listener
to continue other plans. Correlate a private question with at most
one answer[^nats]. Give the two transmissions separate channels,
travel times and admission checks.

# Method

An optional inquiry belongs to a signal. Reverse the roles for the
question. Its author declares an understood topic, earliest attempt,
positive delay, physical medium and evidence. A goal, if supplied,
belongs to this asker and has the same topic. The nominal response
window and delay still refer to the answer.

Compute the latest useful asking time by subtracting the question
delay from the last possible reply tick. For a goal, limit that
reply tick first by the deadline less one tick, the person's travel
estimate and the nominal return delay. Respect the goal opening and
the opening of the return channel. Excessive duration can leave
no useful time. Never use a future intervention to shorten a plan.

After receiving reports, taking [sights](deliberate-search.md) and
assessing earlier predictions, let a stationary autonomous asker
consider unresolved questions. For a reserved [consultation](confirming-a-report.md),
require an outstanding request this speaker has heard. Check the
speaker's own need for corroboration and allow time for the return
before the original reply window closes. For the other questions
check the same private criteria as for a deliberate search. An inquiry linked to a [conditional goal](personal-contingencies.md)
can first be asked in a later decision phase after activation.
Do not extend the reply window. Try at most one contact per person, choosing
the least recently tried, then the earliest last opportunity, then
the smallest signal ID. A successful contact schedules one question.
Check the speaker's attendance upon delivery.

After hearing a question, a willing autonomous speaker can answer
during the [ordinary opportunity](relay-window.md). Recheck contact
in the reverse direction and the speaker's current information. A
speaker can learn the answer after hearing the question. Apply any
author intervention to the reply. Use the actual sending tick in
[ordered revisions](report-revisions.md).

# Invariants

* Only the addressed speaker hears the question. They receive a topic
  and an asker, with no candidate value or motive.
* Interruption, no contact or a failure to reply has no belief effect.
  The other person's thoughts are unavailable to each participant.
* An answer still requires trust, interpretation where applicable
  and independent evidence if the goal requires it.
* A reader taking over a role can hear a question. Automatic asking
  or answering by that role pauses while it is under player control.
  The player can [choose whom to ask](player-questions.md) for one
  tick while retaining control. The role must still need the information.
  A [deliberate answer](player-statements.md), including a permitted
  [alternative](alternative-reports.md), is possible from the tick
  after the question arrived until the reply window closes.
* A rejected input cannot consume an in-flight question. A restored
  branch retains both pending deliveries and unfulfilled requests.

# Cost

Opening and delivery calendars use ordered maps. For Q open
questions and A askers, a step tests at most Q private questions
and ranks them in O(Q log(A + 1)) time. Reserved questions add
ordered lookups and one shared assessment per parent. Each speaker lookup and
contact check has its ordinary cost. A successful request also scans
the asker's evidence for its private explanation. The first write
after a checkpoint can copy the active conversations. Completed
questions occupy no live slot after the reply opportunity closes.

# Failure modes

A question does not model a linguistic form, deception about the
motive, bargaining or promises to answer later. Topic identity
is part of the assumed common vocabulary. An actor can ask another
speaker while still waiting for a response. The speaker can reply
too late for the other person's purpose. An optional [bounded wait](awaiting-an-answer.md)
can preserve the listener's current fallback while seeking a
higher-priority answer.

# Alternatives

Use a normal signal for an unsolicited account. A synchronous
request could suspend one intention. This reference policy lets
the listener start a competing errand.

# Oracle

`cargo test -p osage-scenario --test inquiry` compares 1,323 combinations
of query timing, channel opening and acquisition of the answer.
A [workshop](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#asking-for-another-account)
exercise verifies the question at 2, its delivery at 3, the answer
at 4, the selected errand and its evidence. A one-tick delay, silence
or insufficient corroboration leaves the return commitment intact.
Check every cut, saved history, control changes, competing attempts,
disputed claims and separate failures in each direction.

# Reuse

Set `Signal.inquiry`. Keep `dispatch` and `before` for the speaker's
response window. Use `wait` only with a personal goal.
The author inspects `Receipt::asking` and
`Receipt::questions`. A host uses the
[role projection](role-perceptions.md) to deliver only the question
addressed to that person. Only accepted reports enter a mind.

[^jason]: Jason send, asynchronous and synchronous questions.
[^nats]: NATS request and reply, correlation and return path.
