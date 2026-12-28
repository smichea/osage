---
type: Algorithm
title: Reading an opening notice independently of a walking pose
description: Validate one admission prefix for a frozen walking window before applying the ordinary state tick filter.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-opening-notice.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing, replication]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Opening notice decode replay
generated: { by: "OpenAI/Codex", at: "2026-12-16T08:57:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A newly available admission prefix can share a datagram with an older pose. In eight recorded visits none of the proposed carriers produced an accepted pose[^replay].

# Idea

Bind a single notice to a frozen input window and inspect it before the ordinary component tick filter. Keep ordinary state and presentation evidence separate.

# Method

Capture the active connection identity, actor, door, owner epoch, closed revision, last applied sequence, pending head and anchor preparation time. Require a closed, available panel with one to 48 pending commands during drain. At decode require exactly one notice of the expected type on that actor. Decode seven positive unsigned integers in canonical field order. Check session, door, epoch and the next open revision. The restart must follow the applied sequence immediately and the inclusive tail must lie between restart and head. Require the admission timestamp between anchor preparation and the earliest possible current server time. Accept only if the connection identity and window still match and the local panel is either the original closed revision or its open successor.

# Invariants

Consume once. Rejection leaves the gate available for a valid notice. Preserve the ordinary envelope, applied sequence, pending window and authoritative door state.

# Cost

One scan of the decoded values and a bounded payload of at most 64 bytes. The private envelope added 35 bytes for the eight observed identities and sequence ranges.

# Failure modes

The fixture assumes a trusted session and bounded clock offsets. It cannot authenticate a message, establish transport capacity or prevent a visible jump on correction. Destroy the gate with the connection or drain.

# Alternatives

Wait for the ordinary pose and panel update or deliver an [independent record](walk-admission-buffer.md).

# Oracle

Run the [opening notice check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-opening-notice.mjs) without arguments for boundary checks. Use the [recovery replay](../oracles/walk-resumption.md) for the recorded windows and correction distance.

The [writer replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-fitting-writer-offer-and-visible-corrections) selects the first fitting offer after admission. Check the gate at that read even if the original state was prepared before admission. Discard the notice if the applied sequence advanced. Keep ordinary acknowledgements and the closed-panel history unchanged.

The [independent fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-delivery-and-the-first-excess-miss) accepts an absolute change only from an ordered SDK session listener. Ignore removals, projected transforms and snapshots. Apply the same one-shot window checks as for state datagrams after the [entry ordering check](independent-component-stream.md). The [private companion](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#controller-replacement-on-a-private-entity) carries the public walker ID in field one and the encoded notice in field two. Require a distinct entity and canonical wrapper bytes. Sender-side recipient isolation relies on the spatial audience and clearing stale state before a new admission.

# Reuse

Keep the synthetic datagram type private to the fixture. The opt-in [spatial publisher](walk-private-opening.md) negotiates a separate reliable type. The page listener records delivery in observe mode. In correct and frame modes it also runs the [live camera experiment](walk-catchup-view.md) with its own local clock and observed panel checks.

[^replay]: [Attaching an admission notice to state](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#attaching-an-admission-notice-to-state).

The [private read probe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-opening-read-and-listener-clocks)
pairs reliable decoding and delivery by SDK envelope identity in a
connection-local weak map. Retain offsets and clocks only. The
independent reader fixture splits a record before its last byte,
holds delivery until entity entry and checks that an equal copy or a
game stream message cannot consume the timing.
