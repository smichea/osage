---
type: Algorithm
title: Choosing whether to wait for an answer
description: Preserve an available response while waiting for information about a higher-priority goal.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/inquiry.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [agency, decisions, communication, scheduling]
sources:
  - id: jason
    title: Jason send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: bdi
    title: Principles of Intention Reconsideration
    resource: https://www.cs.ox.ac.uk/people/michael.wooldridge/pubs/agents2001a.pdf
generated: { by: "OpenAI/Codex", at: "2026-12-20T23:12:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Asking for an answer can be pointless when the asker immediately
walks away. Waiting for every reply can prevent an independent
errand from finishing on time.

# Idea

Compare asynchronous and synchronous requests[^jason]. Make acting
or waiting a decision under the person's own constraints[^bdi].
Only a higher-priority question can postpone an available option.
Keep a viable fallback in the current information state.

# Method

On the first attempt at an [inquiry](asking.md) that permits waiting,
add the question delay to the current tick. Take the later of this
time and the opening of the return channel. Add the nominal answer
delay. This estimate uses no private information from another actor,
future delay adjustment or result of the contact test. Later retries
of this inquiry cannot extend it.

At a decision tick, use the [ordinary agenda](private-agenda.md).
For a proposed response, check the still pending estimates. Require
the question's goal to be blocked by missing, disputed or insufficiently
corroborated information. Its priority must strictly exceed that of
the current proposal. Require both goals to fit their own estimates
at the expected reply time. Reconsider the available response then
using only already admitted records and their known expiries. Require
the same target. This conditional forecast assumes no further input.

The [decision](https://github.com/smichea/osage/blob/main/design/adr/968-forecast-information.md)
uses two ticks. Select reports, revisions, personal assessments
and [completed journeys](personal-travel-time.md) through the
current tick, even on a full history. An unanswered question
without a supported destination keeps the authored duration.
Apply exclusive
expiry and evaluate the estimated finish at the reply tick. A known
revision that will expire still supersedes older revisions. A renewal
after the decision cannot yet preserve the option.

If any estimate qualifies, record the goal, the deferred response
and the earliest review time, breaking ties by signal ID. Withhold
the movement request. A new agenda decision or a transfer of control
can disarm the timer. Remove all estimates due at the current tick
and wake only someone still waiting for that review. Receive this
tick's actual inputs before choosing again.

# Invariants

* A failed contact and a successful one have the same initial estimate.
* A timed review cannot create a report, successful contact or a trip.
* A tie in priority never blocks the available response.
* With the same pending goals, later deliveries and personal checks
  cannot change whether the person would have waited earlier.
* A later reply cannot rewind an earlier trip. A separately
  [authorized change](reconsider-wait.md) has its own conditions.

# Cost

For K pending estimates on the actor, each decision does at most
K lookups in its sorted list of blocked goals and K evaluations
of the fallback. Each evaluation resolves its topic from the
current private mind. The authority indexes reviews by tick and
person, with one entry per distinct pair. A due person also
removes expired estimates in a scan of their pending list.
Copying a changed conversation state after a checkpoint also
copies these maps. An actor with no query needs no timer.

# Failure modes

The person can underestimate travel time or lose access. They
can wait in vain. The model assumes knowledge of nominal delays
and private expiry times, with no probabilistic prediction of
whether the speaker will respond. A later question can prompt a
second review only while a safe fallback is still anticipated.

# Alternatives

An immediate departure avoids waiting but can break contact.
A fixed timeout can outlast the fallback. Expected utility planning
requires probabilities and costs unavailable in the control.

# Oracle

Run `cargo test -p osage-scenario --test inquiry` and
`cargo test -p osage-minds deferral`. In 272 combinations of
priority, estimate, evidence expiry and deadline, 136 gave the
question strictly higher priority. Pausing until tick 4 in all 136
would lose the fallback response in 96. The policy waited in 40,
both with a timely answer and with a missed one. These counts
measure availability of the response under the person's own
assumptions. They say nothing about the frequency of such situations.

The private forecast control compares full history with the delivered
prefix in 240 cases. It crosses four known expiry settings, four later
delivery ticks, three report changes and five possible review ticks.
Querying the future mind gave 79 differences, including 33 renewals,
23 contradictions and 23 temporary corrections. Fixing the information
cut gave zero. Separate controls check a future personal assessment
and reconsideration on the actual delivery tick. These cases test
historical queries. A live mind limited to the prefix already passed.

The [workshop example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#asking-for-another-account)
opens both errands at 2. A timely reply allows the listener to
investigate the attribution at 6. A missed one leads to acceptance
of the returned copy at 6. An immediate departure leads to a return
at 4. Tests also vary control, earlier independent evidence, two
timers, the reply deadline and every cut.

# Reuse

Set `Inquiry.wait` on a goal-bound request. The default allows other
errands immediately. The author inspects `Receipt::deferred`.
For a different host, call `Agenda::can_wait_for` with this
person's current decision, private estimates and evidence rules.

[^jason]: Jason send operations and timeouts.
[^bdi]: Principles of Intention Reconsideration, acting and deliberation.
