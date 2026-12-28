---
type: Attested Computation
title: Walking samples on three loopback WebTransport connections
description: Check the stream and datagram paths for two successive controllers and a public-only observer using the Rust SDK.
status: draft
tags: [oracle, walking, replication, webtransport]
runtime: shell
parameters:
  - { name: OSAGE_ADVISORY_TRACE, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory/writer/quic.rs
  receipt: [scoped, folded, public, private, observer, datagrams, ticks, movement]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-private-walk-feedback.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-15T04:37:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run the [private feedback replay](walk-private-feedback.md#computation) on Unix. The confirmed queue test opens a loopback UDP endpoint for each combination of acknowledgement folding and outbox mode. Pin the ephemeral server certificate in three Rust SDK clients. Use a bidirectional game stream for Hello, Welcome, the actor entry and each controller’s companion lifecycle. The test assigns the optional reader capability directly.

Broadcast the saved public poses through the router. Deliver the surviving values using the [writer's dispatch checks](../algorithms/walk-websocket-writer.md) and each connection's own datagram size limit. Read each group before advancing the next simulation tick. Compare each incoming payload with an outstanding send in either order. Inspect the SDK receive metadata to require actual datagrams for state and stream delivery for reliable controls.

Expect four `walk-quic` rows for the initial controller. The successor connects before the first pose and receives public state only during this phase. Each SDK replica must retain the exact 17 public pose values over the run. Only the controller receives seven extra datagrams, including one after return. Require the observer to know only the public actor throughout. After permission loss, require the same of the controller. Keep all connections open. Route the six spatial controls to the successor through the outbox. Publish the Paris worker’s nine successive poses at ticks 40 through 48. Stage its private queue samples for session 10 at ticks 40 through 43 and 47 through 48. At tick 40 the inherited steps have drained but the companion entry has the same snapshot tick. Suppress that sample. Require only companion 401 to receive private datagrams at 43 and 48. Check that the old session and observer retain only the public actor. Require four `walk-replacement` rows with cumulative datagram counts of 33 for the original controller, 26 for the observer and 28 for the successor. Fail a run that exceeds 15 seconds.

The [loopback results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#moving-controller-replacement) check local transport and replica behavior. Independent [loss and reordering trials](walk-private-feedback.md) exercise conditions that loopback does not guarantee.
