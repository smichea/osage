---
type: Module
title: Rust scenario participant
description: Read one role's observations and choose an action from an SDK session.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario-client/src/lib.rs
licence: MIT OR Apache-2.0
status: draft
tags: [missions, sdk, privacy, communication]
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Purpose

Let a person controlling a role hear a question, see a change, consult
the role's accounts and act on that information. The client can work
without loading the scenario, the authority or the author's evidence.

# Concepts

An observation has a tick and one input. An utterance can be audible
even if the listener has no interpretation. An account expresses the
role's present understanding. A commitment has a deadline, an estimate
and advice. Following advice is still subject to the world's rules.

# Architecture

The binding depends on the existing v0 message types and a JSON codec.
The [host](scenario-host.md) projects each type explicitly. A reader
keeps one receipt and the unfinished observations of the last tick.
[Addressed delivery](../algorithms/role-delivery.md) handles duplicates
and ties the receipt to one assignment.
The [local observation limit](https://github.com/smichea/osage/blob/main/design/adr/966-simultaneous-observations.md)
checks each tick on the incoming page before changing state. The first
tick includes the length of any retained suffix. No previous input
needs rescanning. The last tick must leave room for another observation
if the page announces that it is unfinished.

# Interfaces

1. Open a Rust SDK session in a world offering `ACTIONS`. The world
   must assign the session a role.
2. Create a fresh `Reader`. For an exposed client, choose a local
   allowance such as `Reader::with_max_observations_per_tick(512)`.
   Zero permits only pages without observations. `Reader::default()`
   keeps the original unbounded behaviour. On a supporting host,
   chain `.with_meetings()` before the first read to see the
   [carrier's meeting](../algorithms/recipient-wait.md) in
   `Situation::meeting`. To request [cited names](../algorithms/citing-an-account.md)
   chain `.with_citations()`. An optional `Meaning::cited_origin`
   accompanies admitted speech, direct messages and current accounts.
   Keep the same options until reassignment.
   Wrap `poll(id)` or `watch(id)` in
   `client_message::Message::ActionRequest` and send it. Use one
   outstanding read and a unique request ID. Keep the same request
   for a deliberate retry.
3. Match the addressed action result to that ID. `accept(id, result)`
   returns complete observations. Continue polling while `current` is
   absent. Once present it describes the role after the indicated tick.
   An immediate poll always asks for the available page. A
   [watch](../algorithms/role-watch.md) can wait for a visible change.
   Renew after acceptance until `finished()` indicates a final watch
   page. Ordinary polls have no such marker.
4. Send `choose(id, choice)` with a permitted destination. A player
   can select a commitment or replace a wait using its start tick.
   Choices remain available during a watch. Match results by ID, even
   when an order resolves first. Admission gives no
   guarantee of arrival or mission success.
   A supporting world also allows [statements](../algorithms/player-statements.md).
   Use `tell(id, Tell { recipient, topic, value })` with the role's
   own account. Use a separate world permission for
   [alternative reports](../algorithms/alternative-reports.md) with
   `contradict(id, Contradict { recipient, topic, believed, said })`.
   To [seek an answer](../algorithms/player-questions.md)
   call `ask(id, Ask { recipient, topic, commitment })`. Supply
   the local commitment key for a goal-specific question.
   Movement, questions and reports share an instruction slot.
   An OK reply acknowledges the attempt even without contact.
5. On release discard this reader, outstanding requests and private UI
   state. A subsequent assignment starts a new stream.

# Invariants

A client cannot nominate a person. A poll carries only its previous
receipt. Reading an invalid page cannot change the pending input or
the receipt. Every observation of a single tick is returned together.
Wire integers need all 64 bits. The reader never retries commands
automatically.

`ReadError::TickLimitExceeded` rejects the whole page, including any
complete earlier ticks and the final situation. A valid replacement for
the same page can still be accepted. The host caches its last response,
so retrying an oversized reply can fail repeatedly. Stop reading if
the world exceeds the chosen budget.

# Knowledge

[Reader tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario-client/src/lib.rs) cover
malformed and out-of-order continuations and full-width values. They
also check 512 one-item pages, a zero allowance, a terminal reply and
a page that closes one tick before exceeding the limit on another.
The [socket exercise](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket.rs)
uses two Rust SDK sessions. Only the player receives the cue.

# Reuse

The binding works with an existing session message loop. Decode
unrelated replication and action results in their ordinary handlers.
The [integration guide](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#participate-through-the-rust-sdk)
includes the server side and an executable control.

# Limits

A fresh reader cannot resume a lost, already acknowledged assignment.
The optional ceiling counts observations per tick. The 64 KiB wire
limit still applies independently to each page. The caller must bound
its own queue of updates awaiting presentation. The
[browser participant](browser-participant.md) implements the same
exchange in the TypeScript SDK.
