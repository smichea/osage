---
type: Algorithm
title: Routing a door action from a stable player session
description: The player's home region forwards an authenticated action to the current door owner and delivers the receipt on the original socket.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/routing.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, routing, persistence]
sources:
  - id: q16
    title: Q16 — Two regions with a single writer per object
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T07:32:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player on A operates a door that has moved to B.[^q16] Joining the player to B would also create a walker there. Sessions on different gateways can use the same numeric ID, and different authenticated players can issue the same request number.

# Idea

Keep admission, movement and the public connection in the player's home region. Send the door owner a single authenticated operation and return its receipt over the connection opened for that operation.

# Method

The player's region takes the role, kind and persistent principal from its admitted session. Its current door snapshot supplies the destination and delivery epoch. A private Unix connection carries the operation, including its original argument bytes, request ID, target and binding to the manifest and ledger namespace. The destination validates this binding and checks its durable ownership under the same transaction lock as the edit. A journal worker publishes the resulting state to the region tick. The ingress associates the returned receipt with its own session.

# Invariants

A forwarded action creates no player or session on the destination. An ownership change during delivery cannot authorize a stale mutation. Replaying a committed operation at the current owner recovers its historical receipt. Walking can advance during a stalled journal transaction.

# Cost

Each forwarded operation opens one local connection. Each region allows 16 outstanding exchanges per direction and caps each frame at 64 KiB. An exchange has a five-second deadline. The tick reads the worker's last published door snapshot.

# Failure modes

An interrupted exchange can leave the outcome unknown to the player. Keep the original operation and its observed epoch for an exact retry. The Linux peers run under the same trusted Unix user, share the journal and see the same private socket directory. If a peer dies, the other region still serves its local players. If the journal worker exits, the region withdraws its ready acknowledgement. A short wait for the transaction lock lets normal concurrent readers finish; prolonged contention returns a retryable result.

# Alternatives

The original mode accepts edits sent directly to the advertised owner. A multi-host deployment would need an authenticated transport and compatible durable ownership storage. Moving a player also requires a tick boundary and its queued inputs.

# Oracle

Two players on A reuse a request number while B owns the door. Distinct replies return to the originating sockets. Independent replicas count their walkers through A → B → A and an SDK client sends numbered walk steps while the door transaction is held. [SDK oracles](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_route.rs)

# Reuse

Enable the flag on both local region processes. The durable [door ownership mechanism](/algorithms/door-ownership.md) supplies identity, epochs and retry history. [Operator procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md)

[^q16]: [Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).
