---
type: Algorithm
title: Matching receipts to distinct sends
description: Check whether every feasible assignment of repeated packets preserves a delivery deadline.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/walk-offer-replay.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, timing, replication]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#repeated-display-offers
    title: Repeated display offers
generated: { by: "OpenAI/Codex", at: "2026-12-15T00:05:29Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A cumulative input batch may be sent several times with the same final sequence number. The receiver records the endpoint and timestamp. Which deadlines survive a proposed change to the batches when some packets were lost?

# Idea

Search for an assignment in which every receipt misses the deadline. Failure to find such an assignment proves coverage under the model, provided the original observations admit a complete matching.

# Method

Make each observed receipt a vertex on the left and each original send a vertex on the right. Link a receipt to each send with the same endpoint and a start no later than the receipt. Match every receipt once. For a new receipt, try each compatible send. If occupied, try moving its owner to another send before taking its place. Mark visited sends for this search to avoid cycles. Reject the trace if any search fails.

For a required step and deadline, label a link as covering when the proposed batch through that send reaches the step and the receipt timestamp plus the proposed shift meets the deadline. Remove all covering links. Repeat the matching from scratch. If all receipts can still be assigned, that matching is a counterexample. Otherwise every feasible assignment includes a timely covering receipt. Repeat for each deadline.

# Invariants

A send can explain at most one observed receipt. Unmatched sends are allowed. Original endpoints determine compatibility. Replayed endpoints determine coverage. No order between independent datagrams is assumed.

# Cost

For R receipts, E links and D deadlines, augmenting paths take O((D+1)RE) time after graph construction and O(R+E) auxiliary storage. The walk trial bounds each side at 40 vertices.

# Failure modes

Duplicated deliveries invalidate the distinct-send assumption. Incomplete logging can hide service. Changes to packet size, queueing or subsequent feedback can change which packets arrive and when.

# Alternatives

Requiring a single receipt to cover a step for all its candidate sends is sufficient. It can miss coverage that follows from two receipts requiring two different sends.

# Oracle

The [small graph controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-tag-action-clock.py) enumerate assignments for all three-by-three graphs. The [regional replay](../oracles/tag-live-age.md#repeated-display-offers) checks archived deliveries.[^timing]

# Reuse

Supply a compatibility predicate, a proposed arrival time and a coverage predicate for each send and receipt. Preserve losses and check the original graph before testing deadlines.

[^timing]: [Repeated display offers](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#repeated-display-offers).
