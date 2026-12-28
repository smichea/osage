---
type: Algorithm
title: Selecting the audience for a walking authority companion
description: Test the session binding of a discrete private authority value across late joins, replacement and movement out of scope.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory/authority/spatial.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [walking, replication, interest]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#spatial-selection-of-authority-decisions
    title: Spatial selection of authority decisions
generated: { by: "OpenAI/Codex", at: "2026-12-15T04:34:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A public walker can be visible to observers who must never receive the controller's regional authority history. A change of controller and a new decision can occur on different ticks.

# Idea

Put the absolute decision on a separate companion. Use the existing [spatial membership](spatial-membership.md) pass to select the session. Give a replacement a fresh companion and withhold its value until a matching report arrives.

# Method

During the world update, compare the report actor and session with the replicated actor's local owner and the companion's session. When all agree, store the decision as a discrete value and limit the audience to that session. Otherwise clear the value and audience together. The test world uses nearby or subscribed reach to exercise both selectors. Its actor is global and carries no private component.

# Invariants

A subscription cannot override the audience. A late observer receives the public actor. The original controller loses permission before its successor receives any value. A hidden change is visible only in the next authorized snapshot.

# Cost

The fixture scans the actors once for one report and then updates the companions. The region performs its normal membership and discrete change passes. The test uses an unregistered component ID and a fixed set of entities.

# Failure modes

An unscoped world provides no audience filter. This fixture requires spatial replication. An already queued decision can survive loss of transport membership. A scoped companion leave can also purge unread changes. The [sender](../oracles/walk-private-feedback.md) must invalidate its cursor on removal and bind events to the originating visit.

# Alternatives

A directly addressed send requires the publisher to decide whether the session still belongs to the audience. Selecting a global companion instead of a nearby companion would remove the distance test.

The same spatial fixture also queues competing movement intents from both connected players on ticks 41 through 48. Read only new `IntentReceived` messages after each region update. Require exactly one for the current owner's entity and compare its encoded input and sequence to the successor's packet. Invert arrival order between outbox modes. Visibility of the private companion can change independently of input ownership.

A separate tick 40 trial enqueues both players' batches before changing the binding. Switch either before the region reads them or after `RegionSet::Receive` and before `RegionSet::World`. The region emits the packet of the owner at receive time. The Paris consumer must check the binding again.

# Oracle

Run `cargo test --offline -p osage-server --lib companion_membership_follows_the_current_report_and_owner` on Unix. Inspect every output of the region, including the initial public and private entries, the late subscriptions, permission loss, the successor's entry, out-of-scope leave and refreshed snapshot. The [WebSocket writer](walk-websocket-writer.md) consumes the selected controls before folding and checks the companion again at handoff. The [sender replay](../oracles/walk-private-feedback.md) repeats the test with coordinator decisions and forwards the selected controls for both controllers through both region links[^replay].

# Reuse

For a single private value associated with a public actor in a scoped world. The simulation owns the decision and the recipient binding.

[^replay]: [Spatial authority replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#spatial-selection-of-authority-decisions).
