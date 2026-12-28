---
type: Attested Computation
title: Repeating a walking pose in encoded Paris state
description: Measure bytes and datagram slots with the server splitter and check same-tick receipts in the Rust SDK.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_WALK_MANIFEST, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/walk_split_budget.rs
  receipt: [removed, saved, slots, parts, mixed, standalone, piggyback, copies, misses, gains, regressions, sibling_late, following_late]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
generated: { by: "OpenAI/Codex", at: "2026-12-14T00:08:52Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run `cargo test --offline --workspace --exclude osage-client --test walk_split_budget -- --nocapture`. With a local Grenelle manifest in `OSAGE_WALK_MANIFEST`, append `--include-ignored` to verify its digest and the two walk assets and sweep every limit from 1200 through 1410 bytes.

Drive one player with admission hints through a Paris region. Decode and re-encode every split envelope. Check both clocks and compare the ordinary and oversized subsequences independently against single-value envelope sizes. Retain the clock publication for an empty state. Reprice the two preceding states without their datagram poses for this entity only. Count freed datagrams separately from encoded bytes. Try a standalone copy and a copy in another datagram of the current tick. Apply each alone and both orders to the Rust SDK and count change notifications.

A second control omits one byte-identical reminder before movement is known. Compare the entire component including the admission hint. Try placing the copy before splitting and count unrelated values crossing the cut. This can change which updates are lost together.

Use [publication timing](datagram-packetization.md) to check whether the earlier states are still available to the [simulated queue](../algorithms/walk-split-queue.md). Neither the held backlog nor loss of an idle reminder is measured by the encoder.

Hold all eight datagram slots fixed over the final command, two idle reminders and restart. Replay every loss mask against the original and the exchange of one reminder for a copy. Compare applied commands immediately before and after restart. The [sender test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-send-window.mjs) checks the duplicate callback between offers separately.

The Grenelle byte-rate control retains all reminders. Serialize three consecutive ticks at 30 Hz from an empty queue, applying loss after serialization. Measure delay to unrelated values and the next tick. At 80 ms propagation only the first tick can meet the 100 ms deadline. Check recovered cases against the ceiling of the encoded pair size divided by the remaining time. See the [rate sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#charging-a-copy-against-the-byte-rate).

The same command runs the [variable-rate FIFO](../algorithms/walk-byte-service.md) for all residual byte counts through one full pair. Each FIFO line reports misses, improvements and regressions relative to paired service. Count other deadline crossings by datagram, separating the enlarged sibling from later ticks. The maximum delays are rounded up to microseconds.

The two-visitor control joins one peer before the walker. Give entities the observed visitor's identifier width and use the cursor values and foot position from the frame-now receipt. Sort the target pose last to exercise second-part placement. At a 1383-byte limit require two parts after prepending the copy, one copy per part and exactly one unrelated value crossing the cut. The [finite replay](../algorithms/datagram-finite-replay.md) transfers the measured 32-byte cost and 57-byte displacement to historical envelope lengths as a sensitivity check.

The intact-order test sends the same two encoded buffers through the Rust SDK in both orders. It checks each decoded clock, verifies that the pose event moves to the other receipt and compares every final component by entity, name and bytes. Use the [finite queue comparison](../algorithms/datagram-finite-replay.md) for missing parts and construction order.

For the [retirement comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#coverage-and-loss), test each older part against later entity and component keys in a stable session. Compare four earlier ticks delivered or skipped with identical losses on the new pair. Check final Rust SDK component bytes on the generated street and Grenelle. A complete replacement can still lose updates when either part is missing.
