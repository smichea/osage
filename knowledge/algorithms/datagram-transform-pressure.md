---
type: Algorithm
title: Alternating volatile transforms under datagram pressure
description: Rotate two or four transform groups when free datagram space falls below a reserve.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [walking, replication, timing]
sources:
  - id: trial
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: A smaller transform payload under pressure
generated: { by: "OpenAI/Codex", at: "2026-12-14T08:47:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A full queue can retain older volatile state through the first opportunity to send a new walking pose. Does reducing the incoming byte rate help at the cost of older transforms for other actors?[^trial]

# Idea

Compare the same writer with and without selective omission when the two original datagrams exceed the current payload space.

# Method

Split the automatic state first. Take one space reading before the pair. On a two-part batch with less than the chosen number of pairs of free payload space, set aside the transforms of even entity IDs, then odd IDs on the next pressured batch. Other batches leave the parity unchanged. Re-encode each affected part independently. The control records the same space decision and sends both original buffers.

The one-pair experiment discards the selected transforms. In the [three-pair experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#an-earlier-trigger-with-deferred-transforms), hold them until the next outgoing message or a 40 ms timeout. A strictly newer automatic state supersedes only matching transform keys. Offer every remaining value at its original tick before processing the next message. This includes flushing before lifecycle changes. A new pressure event uses the other parity, so the superseding value cannot itself be deferred on that event.

For the packing comparison both arms use the three-pair trigger. After thinning, decode the two state envelopes and require identical ticks and preparation times. Concatenate their values in order and encode the complete candidate in both arms. With `OSAGE_EXPERIMENT_PACK_REDUCED=1` the writer substitutes the candidate only when it fits the connection's maximum datagram size. Later restoration stays separate.

# Invariants

Retain every other component, the tick and the preparation time. Keep both original envelopes unless the packing experiment replaces the pair. A deferred transform can travel in a later envelope with its original clock. Oversized values retain the usual reliable fallback. No delivery acknowledgement is inferred from free space.

The [four-group comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#four-transform-groups-under-pressure) requires the three-pair reserve, reduction and packing. Set `OSAGE_EXPERIMENT_QUARTER_TRANSFORMS=1` for the treatment only. On consecutive pressured pairs keep entity IDs with remainders 1, 0, 3 and 2 modulo four. This selects a subset of the two-group control at the corresponding phase. Advance only on pressure. Other component types and publication clocks stay intact. The same next-message check restores sparse final values.

The [per-entity comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#protecting-the-next-transform-by-entity) adds `OSAGE_EXPERIMENT_COALESCE_TRANSFORMS=1` to the packed three-pair experiment. Under pressure keep every non-transform value and any transform replacing a value held on the preceding delivery. Defer the remaining transforms only when at least one primary value remains. Compare the next automatic state by entity and strictly increasing tick. Remember replacement keys across the flush of any remaining original values. Clear those keys after the next primary. These keys prevent indefinite deferral of a moving entity. An equal tick, a lifecycle event, closure or a timeout flushes the original batch without replacing anything. The 40 ms timeout covers waiting for the next delivery after the primary send.

The [bounded hold comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#bounding-the-transform-bytes-held-for-one-delivery) sets `OSAGE_EXPERIMENT_HOLD_BYTES` to a positive integer in the per-entity treatment. Scan both parts in wire order with one allowance. Skip protected replacements and other components. Charge a held transform for the repeated field tag, length prefix and encoded value. Keep a value that does not fit in the primary and continue scanning for smaller values. An unset or zero limit retains the uncapped policy. A larger replacement, a changing datagram limit or other components can still force a split on the next delivery.

The [release comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#one-bounded-publication-after-pressure) sets `OSAGE_EXPERIMENT_HOLD_RELEASE=1` with a positive hold limit. Remember the preceding primary's actual pressure decision. Extend selection only on its immediate two-part successor when that successor has enough space. A one-part or larger publication consumes the opportunity. An extension cannot arm another extension. Restoration calls leave this history unchanged. The test `pressure_window_extends_once_and_consumes_an_ineligible_successor` checks the threshold and reset.

# Cost

One additional space reading per traced batch. Decode and filter both payloads on a treatment hit with work linear in their lengths. Track the rotation phase per writer. The three-pair mode also holds up to one batch of transforms and one following delivery. Matching is linear in the two value counts on average using a set of entity IDs. The per-entity experiment copies two buffers to test whether a primary value survives and stores at most one batch of protected keys.

# Failure modes

In the one-pair mode a sparse entity can always occur on the omitted parity. An omitted last change may stay stale until a reminder. In the three-pair mode the timeout covers waiting for the next message. Scheduling, stream fallback and transport loss still affect delivery. Queue accounting and service during the call can change whether both parts fit. A lost packed datagram removes both parts together. Byte savings alone cannot establish earlier construction.

# Alternatives

The regional state budget can defer keys by age. The gateway has only the outgoing values and the next delivery to compare.

# Oracle

Run `cargo test -p osage-server --lib coalescing` for partial replacements, mixed acknowledgements, equal ticks, lifecycle changes and closure. The test `four_pressure_phases_keep_every_pose_and_visit_each_transform_once` checks the four phases on a split batch. The test `combine_only_matching_state_parts_in_wire_order` checks clock agreement and encoding order. Use the [paired restart measurements](../oracles/walk-datagram-clock.md) with `--pressure`. The server test `pressure_alternates_only_transforms_and_preserves_clocks_and_other_values` checks both parities. The test `sparse_transforms_keep_their_stamp_and_precede_the_next_batch` checks partial replacement, send order and the idle timer.

# Reuse

Only use with complete volatile values and an independent freshness measurement. The test requires `osage_datagram_budget=trace` and `OSAGE_EXPERIMENT_THIN_TRANSFORMS=1` for omission. Add `OSAGE_EXPERIMENT_RESERVE_PAIRS=3` for the earlier trigger and deferred flush. Keep these options disabled for ordinary visits.

[^trial]: [A smaller transform payload under pressure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#a-smaller-transform-payload-under-pressure).
