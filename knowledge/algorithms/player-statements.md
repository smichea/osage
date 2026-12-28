---
type: Algorithm
title: Speaking under player control
description: Let a controller choose whether and when to report a known claim without exposing the listener's private situation.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/communication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, control, decisions, replay]
sources:
  - id: send
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: action
    title: OpenSpiel concepts
    resource: https://openspiel.readthedocs.io/en/latest/concepts.html
  - id: choice
    title: Osage D-1013
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1013--let-a-player-choose-whether-to-speak
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player learns that a delivery succeeded. The person waiting for
news must decide which desk to visit. A player can keep silent by
holding control, but surrendering the character to release a report
would surrender other decisions too. An acknowledgement revealing
that a listener is in range would give the player extra information.

# Idea

Select an addressee and a claim[^send] from the role's own
information[^action]. Give the player one tick to try that choice.
The world still defines the possible channels. Keep a separate
private record for the choice, dispatch and reception[^choice].

# Method

1. A world enabling `osage.scenario.tell/1` checks recipient,
   topic and value for every request through
   [the host](../modules/scenario-host.md). The same
   [assignment](role-delivery.md) binds movement, asking and telling.
   Each seat has one pending instruction. Reuse an ID only to
   repeat the same instruction. Check the completed cache before
   testing whether the old belief is still current.
2. On new work require a known value in the speaker's committed
   [belief](decision-memory.md). At execution reject a structurally
   invalid frame atomically. Check control and uniqueness across
   all player input lists. Remember the earlier observation IDs before
   applying the tick's deliveries and sights. A replayed instruction
   must pass the same checks in the new branch.
3. Before travel, test the speaker's presence and the meaning again.
   A changed, unknown or disputed belief prevents the attempt. A
   newly acquired answer cannot validate a guess in hindsight.
   For an admitted choice record `Cause::Statement` with its earlier
   evidence. The result says nothing about an available channel.
4. Visit [open signals](relay-window.md) in opening tick and ID
   order. Look up the speaker and match recipient and topic.
   A [question](asking.md) must have reached this speaker before
   this tick to admit a deliberate reply. Test contact, optional
   [confirmation](confirming-a-report.md) and expression. Only a successful dispatch spends the choice.
   Other matching opportunities remain subject to their own
   deadlines. An unused choice expires with the tick.
5. Link a sent report to the choice and the speaker's evidence at
   dispatch. Honor the original intervention, delay and revision
   rules. Only upon delivery does the listener interpret a form
   and check their own trust. Report the player's attempt to that
   session independently of those outcomes.

# Invariants

* The session selects the speaker. Only a trusted frame contains
  the actor ID. No request names a signal, observation or cause.
* A choice can release at most one matching signal. It cannot
  change another recipient's report or transfer the role.
* Without a choice, solicited answers and reports resting on
  [personal outcomes](outcome-memories.md) stay under the player's
  control. This also applies to every opportunity with an authored
  alternative or confirmation rule. Ordinary scheduled announcements
  retain their policy.
* The same response covers a missing opportunity, failed contact,
  inexpressible speech, a later loss and a successful delivery.
  The world must keep its permission test independent of hidden
  conditions for this property to hold.
* Empty statement lists add no bytes to existing histories.

# Cost

For S statements, M movement orders and D due opportunities, the
extra ordered lookups cost O((S + M + D) log(S + 1)) when S is
positive. Store O(S + E) temporary entries for E supporting IDs.
Add the speaker's normal belief and evidence resolution costs,
ordered insertion into the author's audit and usual dispatch
checks. There is no new scan over people outside these requests.
The host shares its per-assignment command cache with movement.
It retains each completed instruction until the seat is discarded.

# Failure modes

A one-tick opportunity may close before a human has time to
respond. A reason to distrust the message may arise after a
successful admission. The response cannot help a player identify
a missed opportunity. Author feedback requires the private audit.
The system represents attributed claims with a known meaning.
A separate [question](player-questions.md) can solicit a reply.
A [different account](alternative-reports.md) requires a separate
player instruction and a documented opportunity. Neither action
accepts free text.

# Alternatives

The strongest local comparison is an autonomous speaker using
the same windows and [language](../modules/osage-minds.md).
It can react in the same tick as a question. Choosing a claim
adds control over a remembered result while retaining the role.
A shared result flag would bypass delay and the listener's own
decision. The comparison measures agency and observable effects.
It makes no throughput or historical accuracy claim.

# Oracle

* [The carrier](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/contingencies/statements.rs)
  covers six acceptance times, three dispatch ticks and four
  delays. All 72 choices gave the same delivered reports and
  visits as automatic dispatch at the selected time. All 72
  silent branches kept the personal account private. A replay
  changing the outcome invalidated the old answer.
* [Questions](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/inquiry.rs)
  exercise the final tick, loss, corrections and a new observation
  confirming the old value without becoming the decision's source.
* [Two assigned roles](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/tell.rs)
  distinguish private feedback at tick 5, a choice at 6 and
  reception at 7. A separate inquiry produced identical archives
  at 1, 30 and 60 region updates per second. Retries and failed
  contact gave the same admission. Replacement erased the pending
  request. These are in-process logical clocks.
* The Rust reader and the built TypeScript reader produced equal
  request IDs, action names, targets and argument bytes for 512
  combinations. Assign each of recipient, topic and value from
  0, 1, 2³² − 1, 2³², 2⁵³ − 1, 2⁵³ + 1, 2⁶³ and 2⁶⁴ − 1.
  Use the same assignment bytes in both readers and request
  IDs decreasing from 2⁶⁴ − 1. This checks integer preservation
  across bindings, independently of transport and admission.

# Reuse

For a delivery, let the role learn its outcome and define a
[window](relay-window.md) with time to react. For an inquiry,
bind the return channel to the person asking. Give a world
adapter separate permissions for movement and claims. Connect a
[Rust](../modules/osage-scenario-client.md) or
[browser reader](../modules/browser-participant.md) to one
continuous assignment. The [lookout example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#let-the-player-answer-or-stay-silent)
shows two histories with the same player control.

[^send]: Jason distinguishes telling a named agent from asking a question.
[^action]: OpenSpiel distinguishes state transitions from the information available to an acting player.
[^choice]: The baseline, intended gain and constraints before implementation.
