---
type: Algorithm
title: Binding a walking advisory to a controlling session
description: Route a sampled FIFO tail to one simulated controller and reject old samples across ownership changes.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps/shadow/advisory.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: recipients
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#regional-walkpose-recipients-and-bytes
    title: Regional WalkPose recipients and bytes
generated: { by: "OpenAI/Codex", at: "2026-12-15T04:59:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shared walk pose reaches spectators[^recipients]. The session that supplies movement can remain attached to the local actor while a different region simulates it.

# Idea

In an isolated fixture, keep the advisory outside the public component maps. Bind each private sample to an actor, session, generation and completed movement tick. Use the applied prefix in the ordinary pose to check the match.

# Method

Open an initial grant only for an empty queue on a local simulator with a matching actor ID, controller identity and session. The fixture supplies a new generation for a replacement or transfer, even on return. After a later tick with pending steps, sample the queue and compare its applied count with the published pose. Before dispatch, repeat the lookup and require an unchanged sample and the exact recipient.

For a replacement on the same actor, require a higher generation and validate the new route. Record the last already admitted sequence once at binding, before consuming successor input. Block both local and checkpoint samples until the applied count reaches that sequence on a later tick. The queue retains the first accepted step at every position, so no inherited step remains at this point. New arrivals can keep the queue full without postponing eligibility. Repeat the capture on each replacement, even when the previous session returns.

For a confirmed return, the [background proof](walk-confirmation-history.md) authorizes sampling the just-saved simulation image. Open the fixture grant with an empty queue. Reconstruct the validated numbered queue from the checkpoint and require the matching principal, actor, session, generation and a later tick. Suppress empty queues. The local entity has reverted to a proxy by the time the save completes. The proof applies to the captured simulation image only.

On receipt, match the actor, player role, session, generation, tick and applied prefix. Accept only the next 1–48 pending steps. Missing or rejected bytes leave the ordinary [applied-prefix replay](walk-offer-replay.md#bounded-admission-hints) available.

The replacement fixture restores the tick 39 snapshot into two simulations. Use the [confirmed controller change](walk-confirmation-history.md) in one and keep the original owner in the other. The coordinator supplies the successor session and generation for this transition. Reject the old grant immediately and withhold private feedback until commands 35 and 36 drain. Feed overlapping batches from command 37 to the successor and exactly two steps per tick to the reference. Compare the snapshots including the expected unexecuted suffix. The first pass emits two encoded intents per tick. The former owner walks backwards with the same sequence and actor as the successor. With `OSAGE_WALK_ADMITTED` set to the [server log](../oracles/walk-private-feedback.md), require four identical lists of eight accepted intents. Decode the region output and use its component and sequence in the second simulation pass.

# Invariants

Only the ordinary pose acknowledges movement. The shared pose and late entry contain no private tail. A proxy cannot dispatch. An imported simulator with no local owner cannot start a grant.

# Cost

One lookup at sampling and one at dispatch. The fixture serializes six unsigned integers. Their encoded lengths depend on the values. The test measures only the advisory payload.

# Failure modes

A generation supplied by a test cannot demonstrate that a gateway invalidates its real writer queue. Reusing the same generation after a return could admit old bytes. Binding late can conservatively classify the first successor commands as inherited. A rollback or a change of simulator requires a fresh generation.

# Alternatives

A [private companion](walk-private-opening.md) can restrict a reliable notice in scoped replication. Its entry and retention behavior differs from an advisory tied to a single volatile sample.

# Oracle

Run `cargo test --offline -p osage-world-paris --lib walk_steps::shadow::advisory -- --nocapture`. The tests use the fixed Paris schedule, a checkpoint restore and synthetic recipient routes. They exercise replacement, delayed delivery, a proxy and a return to the same local owner.

Keep six steps queued while replenishing two per tick. Require silence at applied 4 and 6, then identical live and saved samples starting at 8. In the rapid return case, the intermediate owner adds steps 9 through 12 before 8 has executed. The returning player must wait for 12.

The [dispatch oracle](walk-advisory-dispatch.md#oracle) exercises the returned home actor and checks the private tail against the shared pose and saved queue.

# Reuse

Applicable to advisory data tied to an existing public sample when an independent coordinator can invalidate every old grant. This fixture registers no wire message.

[^recipients]: [Regional WalkPose recipients and bytes](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#regional-walkpose-recipients-and-bytes).
