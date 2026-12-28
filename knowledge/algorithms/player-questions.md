---
type: Algorithm
title: Choosing whom to ask
description: Let a player seek missing evidence, keep contact private and act on an answer only after it arrives.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/inquiry.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, control, decisions, replay]
sources:
  - id: send
    title: Jason 3.3.0 asynchronous askOne
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: reply
    title: Core NATS request and reply
    resource: https://docs.nats.io/learn/core-nats/request-reply
  - id: information
    title: OpenSpiel player information
    resource: https://openspiel.readthedocs.io/en/latest/concepts.html
  - id: decision
    title: Osage D-1014
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1014--let-a-player-choose-whom-to-ask
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player has heard one story but needs a second source before
acting. Another player may have the answer. Surrendering the
first role lets the automatic policy choose both the source and
the next errand. Listing all possible replies would expose people
the first player may never encounter.

# Idea

Ask asynchronously[^send]. Match one question to a specific
reply opportunity[^reply] inside the authority. The player
names the person and topic using their own information[^information].
Keep the actual channel, motive, contact test and answer separate.
Both participants retain their roles[^decision].

# Method

1. The [world](../modules/scenario-host.md) binds a session to a
   person and permits a recipient, topic and optional commitment.
   The [client](../modules/osage-scenario-client.md) sends
   `osage.scenario.ask/1` with the assignment label. The seat
   supplies the actor. Reserve the same request ID namespace and
   pending slot as movement, [telling](player-statements.md)
   and [alternative reports](alternative-reports.md).
2. At the committed cut, confirm a private reason. A general
   question requires an unknown or disputed belief. An identified
   [goal](private-agenda.md) must still be pending, open, on the
   requested topic and blocked by missing, disputed or insufficiently
   corroborated information. Recompute at execution after deliveries,
   sights and assessments. A change of reason can leave a valid
   need. An answer or deadline can eliminate it.
3. For an admitted choice, record `Cause::Ask` with the observations
   held before this tick. This is the entire basis of the positive
   acknowledgement, even if the person cannot make contact.
4. For a stationary asker filter [open inquiries](asking.md) by
   exact recipient, topic and commitment. Exclude inquiries reserved
   for [checking a reply](confirming-a-report.md), which are available
   only during autonomous decisions. Select one by least recent
   attempt, then earliest closing time, then signal ID. Only now test
   contact. A miss consumes this choice. Keep the existing estimate
   rules for inquiries permitting an [expected wait](awaiting-an-answer.md).
5. On successful contact, record `Cause::Question` with the choice
   and the evidence at contact. Deliver the question after its delay.
   Only the speaker learns the asker's identity and requested topic.
   The speaker may answer automatically or choose a claim in a later
   tick. The original delivery, interpretation and trust rules still
   apply. A reply is a new observation, separate from the request ID.
6. Revalidate the world permission on every retry. Within one seat,
   an identical completed instruction returns its original result
   even if the answer has arrived. A different payload cannot reuse
   the key. A replayed branch re-evaluates the recorded frame from
   its own history.

# Invariants

* One player action per actor and tick. A failed structural check
  leaves the original run intact. An obsolete choice can be refused
  without aborting unrelated people's decisions.
* A listener cannot supply a value, a speaker's private signal ID
  or another person's goal. A question creates no claim.
* A new choice of speaker cannot redirect an in-flight question.
  A choice expires with the current tick. The player decides whether
  to try again during the remaining window.
* Ordinary travel remains possible without a justified commitment.
  Leaving a seat drops pending commands and the request cache.
* Omitting `asks` preserves previous automatic and manual behaviour
  and the original frame encoding.

# Cost

For P submitted questions and K movement or statement inputs,
the extra work to validate distinct actors uses
O((P + K) log(P + 1)) ordered lookups when P is positive.
Keep O(P + E) temporary entries including E prior evidence IDs.
At each cut, resolve a requested personal need once per player
before matching channels. A named goal adds one ordered lookup
plus the usual proposal cost. The existing pass over Q open
inquiries adds at most Q lookups in the player map. Keep at most
one contact check per asker. There is no pairwise scan of the cast.

# Failure modes

A role can act too late, hear nothing or need another source.
The world must provide plausible addresses and topics without
deriving a permission from hidden attendance. A calendar sized
for an immediate automatic answer may give a player too little
time. These questions assume a shared topic. They cannot express
a leading question, deception about the question, negotiation
or a promise to reply. The actual answer can differ from belief.

# Alternatives

The baseline [automatic asker](asking.md) can try again on
its own and rank all available sources. The player chooses one
source and must renew the attempt. A negative acknowledgement
like a transport's no-responder notice would give away contact
information. No speed advantage over the baseline is claimed.

# Oracle

```sh
cargo test --locked -p osage-scenario --test inquiry -- --nocapture
cargo test --locked -p osage-server --lib scenario::tests::watch::ask:: -- --nocapture
```

* [Matched inquiries](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/inquiry.rs)
  vary request time, question delay, reply opening and acquisition
  of the answer. All 1,323 choices matched the automatic asker on
  attempts, dispatches, reports and each role's perceptions.
  In 1,029 cases the answer arrived. In 294 cases the witness
  learned the answer after the last possible dispatch.
* [Branches](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/inquiry/players.rs)
  check two possible sources, late resolution, early goals,
  insufficient corroboration and competing channels. A different
  question changes the listener's belief. Removing it can leave
  the following commitment unsupported.
* [Two assigned roles](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/ask.rs)
  reach two different desks under two accounts. Each account gives
  the same history at 1, 30 and 60 region updates per second.
  Another test makes 512 roles each question one neighbour and
  answer another. Duplicate every command. Both session orders
  produced 512 questions, 512 replies and an identical 64,969-byte
  archive. This is an in-process correctness test. It measures
  neither link latency nor frame time.
* Compare the [client encodings](player-statements.md) using the
  same eight unsigned values per field. For each of 64 recipient
  and topic pairs omit the commitment once and include each of
  eight keys once. Rust and TypeScript produced identical IDs,
  action names, targets and argument bytes for all 576 questions
  and 512 accompanying statements.

# Reuse

In the [workshop example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#ask-another-player-and-act-on-the-reply)
the author supplies a return opportunity. On the host, use
`exchange_with_policy` or authorize the call to `ask` directly.
Give a participant their own reader and keep processing updates
while awaiting an answer. To replay a different decision, replace
the question frame and revalidate the later inputs.

[^send]: Jason distinguishes continuing with other plans from waiting for a synchronous reply.
[^reply]: Core NATS uses a separate reply subject for correlation.
[^information]: OpenSpiel distinguishes a player's information from the complete state.
[^decision]: Scope, comparison and constraints before implementation.
