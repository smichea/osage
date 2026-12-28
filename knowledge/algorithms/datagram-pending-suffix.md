---
type: Algorithm
title: Inferring pending payload from datagram queue snapshots
description: Fit a constant charge per accepted record and check whether each observed queue can be a FIFO suffix.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: sampling
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
    title: Gateway offer samples
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:04:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A sampled change in available space[^sampling] can include record charges and concurrent removals. A packet construction count does not identify which datagram left the queue.

# Idea

Under a constant charge and FIFO removal, the pending records must form a suffix of the successful offers. Check that model against the complete prefix before treating the last sample as a payload estimate.

# Method

Use the first offer's available space as the empty reference. For each accepted offer subtract its payload from the drop in free space through the next sample. Removals can shrink the increment. Require a repeated nonnegative maximum as the candidate charge. Use samples only through the first offer of the target tick.

Index cumulative charged bytes by accepted offer count and invert the index. Subtract occupied space from cumulative bytes to find the required prefix of removed records. By default require an exact match at every sample. Pending payload is occupied space less the charge times the pending count.

Separately, compare the pre-offer snapshot with the next snapshot after the group. Subtract the maximum possible packet constructions from the change in removed count and clamp at zero. Since counters precede space readings, use the following counter as the upper endpoint. Never feed that retrospective value into the pre-offer estimate.

# Invariants

Failed sends contribute no bytes. The removed prefix cannot shrink. A missing match, exhausted space or insufficient calibration withholds the estimate. An inconsistent later sample withholds only the retrospective result.

The [transform pressure trial](datagram-transform-pressure.md) optionally admits saturated readings strictly before the target. Free space of zero gives a lower bound on occupied bytes. Check that the charge accumulated since the last exact removed prefix could fill the buffer. Do not assign a pending count at that reading. Count these censored samples and still require an exact positive reading at the target. The fitted suffix assumes head removal and no intervening producer.

# Cost

Expected linear time and linear space in the number of offers through the measured group.

# Failure modes

On a positive space reading that fails the prefix check, report the observed occupancy and the nearest possible suffix in bytes under the fitted charge. Exclude suffixes that would restore an already removed record. This diagnostic never supplies a replacement snapshot.

Other producers, changing record cost, non-FIFO eviction or an initially occupied queue can invalidate the fit. Exact agreement shows consistency with the model. It cannot prove the identity of a discarded frame or establish wire departure.

For the [queued transform comparison](../oracles/walk-datagram-clock.md) fit the charge retrospectively through the last positive reading. Insert each pressure decision's space reading before the first offer of its publication. No other sender can consume space between these readings. The removed prefix may advance in that gap. Exclude the incoming publication and previously failed sends. Match entity IDs within the pending suffix and require a later queued record with a strictly higher tick. Count each offered field once across all pressure decisions, alongside the full per-decision counts. Repeated IDs alone cannot prove lifecycle continuity or safe removal.

For [traffic ahead of a delivered fragment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#traffic-ahead-of-the-late-fragments), request the validated prefix counts through the last positive reading. Keep saturated readings unknown. At each exact reading the number removed is the successful offer count less the pending count. Subtract the following and preceding construction counters for lower and upper bounds on cumulative discards. Propagate lower bounds forward and upper bounds backward. For a received fragment, take the last snapshot before its rank leaves and the first one after. Bound earlier evictions with those two readings, excluding uniquely delivered predecessors from possible evictions.

For [eviction identities](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#evictions-and-the-next-visitor-positions), branch on the construction count at each space reading and at enqueue. Enforce the intervening pre-offer counter, timer bounds, next exact FIFO suffix and known browser receipts. Apply the [finite queue](datagram-finite-replay.md) charge and oldest-first removal at enqueue. Use a further offer for lookahead, retaining only losses in the requested interval. Intersect and union the surviving histories to separate required from possible evictions.

# Alternatives

Keep the raw margin between available space and the current payload when the model cannot be fitted.

# Oracle

The [packetization report](../oracles/datagram-packetization.md) retains pre-offer observations separately from later removal evidence. [Tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-admission-matrix.py) cover failed offers, counter timing and incomplete history.

# Reuse

Require an ordered trace from one connection. Refit charges for each connection and avoid carrying estimates across reconnects.

[^sampling]: [Gateway offer samples](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs).
