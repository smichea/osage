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
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:25:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player on A operates a door that has moved to B.[^q16] Joining the player to B would also create a walker there. Sessions on different gateways can use the same numeric ID, and different authenticated players can issue the same request number.

# Idea

Keep admission, movement and the public connection in the player's home region. Send the door owner a single authenticated operation and return its receipt over the connection opened for that operation.

# Method

The player's region takes the role, kind and persistent principal from its admitted session. Its current door snapshot supplies the destination and delivery epoch. A private Unix connection carries the operation, including its original argument bytes, request ID, target and binding to the manifest and ledger namespace. The destination validates this binding and checks its durable ownership under the same transaction lock as the edit. A journal worker publishes the resulting state to the region tick. The ingress associates the returned receipt with its own session.

When the same region enables both walker handoff and the routed door, a dispatcher on the region side of its normal gateway link accepts `paris.door.set/1` from players already admitted by the ECS. It submits to the bounded door relay and returns the receipt directly to that session. The worker’s last published owner and epoch select the route, and the destination verifies them inside its door transaction. Other actions, joins, departures and walker inputs remain ordered in the tick inbox. The ECS acknowledges admission before the dispatcher submits an operation. A departure removes that session and its waiting requests, even if the ECS processes the admission later. Each session submits one operation at a time. A second session can use the door while the first awaits its receipt. The dispatcher never synthesizes a tick, pose or public component update.

In the ordinary browser visit, a successful action receipt updates the writer’s action history, while the hinge and scene revision follow only replicated door components. A writer can submit the inverse action against its newest durable revision during a delayed tick. The tab stores that receipt and any unresolved operation under the authenticated principal, gateway and manifest, with the replicated entity ID. Reopening the tab can recover an unresolved operation through an explicit retry. A different visible entity cannot receive the old operation.

# Invariants

The local endpoint holds its [lock](../modules/paris-journal-locks.md) until it removes its socket path. Closing a duplicate from the previous relay leaves the replacement protected.

A forwarded action creates no player or session on the destination. An ownership change during delivery cannot authorize a stale mutation. Replaying a committed operation at the current owner recovers its historical receipt. Walking can advance during a stalled journal transaction.

# Cost

Optional [local failover](door-failover.md) adds a process lease probe to shadow refreshes. The journal thread releases its read lock before trying the exclusive takeover transaction.

Each forwarded operation opens one local connection. Each region allows 16 outstanding exchanges per direction and caps each frame at 64 KiB. An exchange has a five-second deadline. The dispatcher's pre-admission and per-session backlog holds up to 16 additional requests of at most 64 KiB each per region, for up to five seconds before submission. The tick reads the worker's last published door snapshot. Periodic refresh takes a shared journal lock while recording the observed position in that region's own lease. A movement tick can read the committed door pose during the refresh. Journal mutations and ownership transfers keep their exclusive lock.

# Failure modes

An interrupted exchange can leave the outcome unknown to the player. Keep the original operation and its observed epoch for an exact retry. The Linux peers run under the same trusted Unix user, share the journal and see the same private socket directory. If a peer dies, the other region still serves its local players. If the journal worker exits, the region withdraws its ready acknowledgement. A short wait for the transaction lock lets normal concurrent readers finish; prolonged contention returns a retryable result.

If the walker transaction holder is suspended, the other region can still commit or replay its independently owned door and return the durable revision on an existing socket. The replicated door component and walker poses catch up once the tick resumes. This does not keep a suspended process’s sockets serving, make an unavailable door owner writable, or advance a local resident's simulation during the blocked tick.

# Alternatives

The original mode accepts edits sent directly to the advertised owner. A multi-host deployment would need an authenticated transport and compatible durable ownership storage. Moving a player also requires a tick boundary and its queued inputs.

# Oracle

Two players on A reuse a request number while B owns the door. Distinct replies return to the originating sockets. Independent replicas count their walkers through A → B → A and an SDK client sends numbered walk steps while the door transaction is held. [SDK oracles](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_route.rs)

Three Chromium visit pages also exercise the writer's receipt ahead of its replicated hinge during a real suspension of the walker lock holder. Both transports check the rendered hinge, the unchanged confirmed walker pose and the same socket's fresh movement after recovery. A player who walks onto the Grenelle bridge can see the delay directly. The door-leaf mask in its composed Chromium view remains closed through the acknowledgement. The WebSocket and WebTransport framebuffer masks change on 141 and 140 silhouette pixels respectively after replication resumes, against the same ablated background. [Browser stopped-owner trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/browser-stopped-door.md)

In the same-tab rejoin trial, a returning writer and a newly admitted player on B both receive a new Welcome while the walker is blocked. Their first door snapshots wait for the world tick. The returning tab restores its saved receipt after validating the principal, manifest and entity. All four public views converge on revision 1 with exactly one durable write. [Rejoin evidence](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/browser-stopped-door.md#a-new-session-before-the-scene-catches-up)

If the writer loses the OK after the durable commit, its original pending action survives a fresh document in the same tab. On Grenelle, a trusted click after scene recovery replayed the same 84-byte request and returned the original 30-byte result over both WebSocket and WebTransport. The on-disk journal retained one mutation and the same file identity through replay. [Lost-OK evidence](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/browser-stopped-door.md#losing-a-committed-ok-before-application-delivery)

# Reuse

Enable the flag on both local region processes. The durable [door ownership mechanism](/algorithms/door-ownership.md) supplies identity, epochs and retry history. [Operator procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md)

[^q16]: [Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).
