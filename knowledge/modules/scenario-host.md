---
type: Module
title: Scenario host in a region
description: Admit one assigned player's orders to a scenario using the authoritative region clock.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, missions, control]
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Drive [an authored run](osage-scenario.md) from an existing headless
region. A change of controller must preserve the role's knowledge,
possessions and pending work.

# Concepts

A seat binds one session to one playable role. A scheduled order has
one session-local request ID, a destination and an optional goal.
Asking and telling use the same slot and ID namespace.
The world chooses
the role and authorizes each requested operation. The server resource
handles clock conversion and admission to the next scenario tick.

# Architecture

Initialize the integer accumulator to the region rate minus the
scenario rate. Add the latter once per consecutive region update.
At or above the region rate, issue one scenario frame and keep the
remainder. The first update advances the scenario. On each cut reconcile
controller assignments, apply orders in actor order and return results
in session order. A movement approval starts a journey. It gives no
credit for a future arrival. After the last commit the remaining
phase saturates at a full interval for presentation.

# Interfaces

Insert `ScenarioHost` into the world. In `RegionSet::World` handle
`Joined` and `Left`, call `assign_player`, `leave` and `order` as
appropriate, then `step` with the region's `Tick`. The world decodes
the destination and delivers replies. The view method requires a
committed assignment. `belief(session, topic)` returns only that
person's current understanding. An uninformed role gets `Unknown`.
Use [`briefing(session)`](../algorithms/role-briefing.md) to discover
that role's active claims and open commitments without knowing the
topics in advance. Unassigned sessions get no answer. The authority's run accessor
includes hidden data.

For each explicitly authorized body, create a
[visual track](../algorithms/scenario-bodies.md) with
`body_track(actor, origin_cm)`. Call `sample` after each step with
a predicate approving suitable [door courses](../algorithms/doorway-paths.md)
and other links fit for straight travel. Keep every step to preserve
the nearest sample of each interior turn. A [load](../algorithms/loaded-doorways.md)
can require two consecutive turns. A [reserved place](../algorithms/standing-places.md)
can add more turns including a handover between links. Keep the
track across waits while the audience remains authorized. For
[concurrent room crossings](../algorithms/concurrent-crossings.md),
the host aligns every committed point to the same regional clock.
Keep all intervening samples for each traveller.
The track [reuses the current
point](../algorithms/committed-body-reuse.md) between commits and
requests a fresh crossing grant on every active read. While a
[shared passage](../algorithms/passage-capacity.md) is full, a
traveller can wait at an anchor. The projected state and grant
check still follow the accepted crossing times. Convert the relative
metres to the world's scene axes. Hide the body immediately on a
missing point. End the track when its audience grant expires.

A world using the [Rust](osage-scenario-client.md) or
[browser participant](browser-participant.md) can
register `channel::ACTIONS` and call [`exchange`](../algorithms/role-delivery.md)
once per update in place of `step`. It receives a world authorization
function, the action reader and positive limits for ticks and visible
observations. Forward the returned `WorldActionReply` messages via the
region's addressed writer. Use this adapter for all player orders or
take responsibility for the whole exchange in the world.

A reader can request [meeting updates](../algorithms/recipient-wait.md)
on its first poll or watch. Bind the option to the seat's first
successful response. Keep it on retries. Earlier readers continue
to see the original projection. Only a carrier with the waiting
policy can see their current handover. The other person's route,
agreement and scheduled check stay private.

The first successful response also binds the independent
`citations` flag. Only readers who request [cited names](../algorithms/citing-an-account.md)
receive them. Suppress the field and merge otherwise identical
current accounts for older readers. Keep the sender's own labels
and the observation IDs private.

An optional [watch](../algorithms/role-watch.md) uses the same
receipt as an immediate poll. Call `exchange` with an empty action
iterator on updates without input. A pending request can resolve on a
new observation, a situation change, the world's tick limit or the last
commit. Its lifetime follows the seat. The order slot remains available.

Use [`perceptions`](../algorithms/role-perceptions.md) to recover
the role's transient inputs in pages of complete scenario ticks.
Start without a cursor and retain the response cursor in the world
adapter. Each read checks the session and the current assignment.
[`perception_pages`](../algorithms/shared-perception-pages.md)
accepts a map of sessions to their individual
cursors. It omits invalid readers and returns a distinct page per
authorized session. Never send that whole map to any one reader.
For a very crowded tick use [`perception_batch`](../algorithms/perception-batches.md)
with both tick and event limits. This has a separate cursor. Check
`partial_tick()` before treating the returned instant as complete.
A [question](../algorithms/asking.md) is available only to its
addressee in the corresponding interval. After release the
autonomous person can still reply if the opportunity is open.

The host rejects a replay cursor at construction. To replace a role
at a saved cut, call `fork_writer` on the cursor, give the result to
the new host and assign the player before the first region update.
The branch shares the role's memory and carries no session access.

Use `stated_origins(session, topic)` to return the number of distinct
origin labels on the active role's current support. Pending seats and
released sessions cannot inspect that count. For a [deliberate commitment](../algorithms/chosen-commitment.md),
`pursue` takes the action, the proposed destination and a local goal
ID. It verifies the current response and binds the complete order to
the request ID. The authority rechecks it after new perceptions. Goals
can also initiate a handover at the player's current location.
`change_wait` accepts a [conditional replacement](../algorithms/replace-wait.md)
using the role's own `waiting_since` tick. The active view gives no
itinerary. Only the original wait may be replaced. A request still
in the queue at departure will receive `StaleWait`.
The world still decides when scheduled utterances take place.
The reference authority withholds automatic reports relying on
an [outcome memory](../algorithms/outcome-memories.md) while that
speaker is under player control. The role can see its own admitted
claim in the current accounts at the post-action cut.
Use `tell` in a world adapter or `exchange_with_speech` with
a separate permission callback for [player statements](../algorithms/player-statements.md).
Ordinary `exchange` rejects these requests. A permitted statement
can use a matching channel while the role remains assigned. Only
the attempt is acknowledged. A later delivery belongs to the
listener's view.

To accept [questions](../algorithms/player-questions.md) use
`ask` after world authorization or call `exchange_with_policy`
in place of `exchange`. Its callback receives the assigned actor,
the authenticated action and a `channel::PlayerCommand`. Check
`Choose`, `Tell`, `Contradict` and `Ask` separately. They share
a seat cache. The older adapters reject questions and
[alternative reports](../algorithms/alternative-reports.md).
Use `contradict` after authorizing both values or handle
`PlayerCommand::Contradict` in the policy. Only a matching
opportunity with an authored alternative can carry it. A successful
question can wake the speaker's watch later. Only an observed
answer can inform the asker.

In the [two-gate exercise](../algorithms/personal-checks.md), the
traveller's order changes what the courier can see. The session can
inspect neither the courier's conflicting reports nor their assessments.
The region test compares all 130 commits at 1, 30 and 60 steps per
second under several view frequencies.

# Invariants

Only an assigned human player can issue these orders. The binding
chooses the actor. A second assignment cannot take an occupied role.
Duplicates share a result. Conflicting retries cannot replace the
pending order. Departure removes that session's unconsumed inputs.
A role leaving the scenario releases its seat and request identifiers.
The same session may then be assigned a different present role.
A repeated or skipped region tick is rejected before channel admission.
At the final cut the last active player can read the ending or recover
an existing order result. New orders and assignments are unavailable.

# Knowledge

The [released tick design](../algorithms/shared-region-tick.md)
motivates one ordered authority. `cargo test -p osage-server --lib scenario::`
tests the in-process region, observer isolation, cancellation and five
clock ratios against direct simulation.
A [strategy replay](../algorithms/participant-strategy.md) feeds the
player's actual view, briefing, perceptions and travel acknowledgement
to the decision cursor. A [delayed controller](../algorithms/delayed-observations.md)
replays all 111 commits in 32 fixed-order histories. Eight additional
runs select their order from the feedback received at the last
eligible tick and verify both handover times. The
[SDK connection test](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket.rs)
compares both appointments at two polling frequencies against all 130
commits. A second connection receives only its own refusals. The shortened
appointment distinguishes a late but otherwise correct order from a
timely response to the watch.

# Reuse

The region harness runs without sockets or wall time. The SDK test
adds a loopback gateway. Worlds retain control of session policy, action
registration, admission of locations and any extra viewer projections.

# Limits

The scenario rate must fit within the region rate. The request cache
lives only for one seat assignment. The resource uses no persistence
or automatic failover. A region host alone cannot establish input
latency on a real client.
