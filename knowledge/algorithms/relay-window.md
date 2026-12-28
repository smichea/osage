---
type: Algorithm
title: Speaking at the first opportunity
description: Let a speaker wait for knowledge and contact while preserving a single report and an explicit time limit.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/communication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [agency, language, perception, replay]
sources:
  - id: jason
    title: Jason send operation
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: simpy
    title: SimPy events
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/events.html
  - id: reactive
    title: BehaviorTree.CPP reactive behaviours
    resource: https://www.behaviortree.dev/docs/tutorial-basics/tutorial_04_sequence/
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A one-tick opportunity can precede a translation or an encounter.
Repeating a signal once per tick can create duplicate reports and
multiply the evidence received by the listener.

# Idea

Keep one intention until it sends or closes. Distinguish sending a
message from changing a belief[^jason]. Recheck the conditions of
a pending request[^simpy] at the perception phase of each open tick,
similar to a reactive sequence[^reactive].

# Method

With no `before` the speaker can try only at `dispatch`. Otherwise
test the half-open interval [dispatch, before). Bind any intervention
at the opening. The last possible send plus transmission time and any
extra delay must fit within the run. Check additions for overflow.
For a [solicited account](asking.md), keep this response window and
require delivery of the question before the speaker can reply.

During each tick deliver earlier messages, admit current observations,
then visit opportunities in opening and ID order. Keep failed attempts
whose windows remain open in a shared ordered map. Retest contact,
knowledge, any [minimum on stated origins](confirming-a-report.md)
and optional [language](language-contact.md) against the
same pre-movement state. Stop on the first successful send. Preserve
the actual send tick, content, any [cited name](citing-an-account.md),
signal ID and evidence. A [timed
revision](report-revisions.md) follows this send tick. At delivery
use the listener's understanding and admission rules.

A [personal result](outcome-memories.md) can first support a send
on the tick after completion. While its speaker is under manual
control, a scheduled send relying on that observation returns
`UnderControl` unless released by a matching
[player statement](player-statements.md). An opportunity with
an [alternative report](alternative-reports.md) or confirmation rule waits for
a deliberate choice while the speaker is under control.
The opportunity can
retry only inside its original window. The choice lasts one tick.

# Invariants

* Every attempt has a private audit result. Only a send queues content.
* A miss, refusal or failure to understand cannot trigger another send.
* An intervention cannot be shifted to a later attempt. A failed
  command leaves the earlier request intact.
* The primary topic must have a current, unambiguous belief. Only
  an authored alternative permits a different meaning. The recipient cannot
  inspect the waiting list, the sender's previous belief or a failed
  attempt.

# Cost

One compiled row per signal, independent of the window length. At
each tick seek the new rows and check only those and the W outstanding
requests. Each retry looks up its rule among S signals in O(log(S+1))
plus the usual physical and private belief checks. An update to shared
state can copy O(W) entries. A prolonged wait produces one private
attempt record per tick, retained in the journal.

# Failure modes

A long wait with moving speakers costs repeated contact tests. A
strict bound on permitted delay can reject an intervention that
would fit only if transmission happened early. This rule assumes the
speaker intends to speak as soon as possible. It cannot infer motives.

# Alternatives

Use a single scheduled chance when an opportunity must pass. Several
separate utterances can model repetition when the author wants the
listener to receive distinct reports.

# Oracle

`cargo test -p osage-scenario --test opportunities` compares 125
combinations of knowledge, presence and closure against separately
compiled one-shot opportunities. The 325 checks produce 55 sends.
All listener reports, heard forms, events and diagnoses agree.
Additional cases change a belief before contact, interrupt delivery,
test missing vocabulary, restore every waiting and in-flight cut, and
compile a two-row schedule whose duration is the largest tick count.

# Reuse

Set `Signal::before` to an exclusive closing tick. Leave it absent
when the world permits one attempt. Compare different policies by
building separate packages and vary message timing within each one.

[^jason]: Jason message operations separate senders, content and replies.
[^simpy]: SimPy documents events and waiting for conditions.
[^reactive]: BehaviorTree.CPP describes the re-evaluation of reactive sequences.
