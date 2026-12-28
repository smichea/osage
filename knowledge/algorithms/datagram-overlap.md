---
type: Algorithm
title: Ordering independent datagrams across State boundaries
description: Reduce repeated exposure to adjacent losses by comparing packet membership with the previous tail.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/examples/state_packet_replay/loopback.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
sources:
  - id: pairs
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#adjacent-datagram-losses
    title: Adjacent datagram losses
tags: [replication, transport]
generated: { by: "OpenAI/Codex", at: "2026-12-16T00:46:04Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Losing the last packet of one State and the first of the next can erase
two successive poses for the same entity, even when both States were
split into several packets[^pairs].

# Idea

The intersection of the two packets' entity sets gives the number of
entities exposed twice. Minimize that intersection at the current boundary.

# Method

Remember the IDs in the last scheduled datagram. Score each new part by
counting its IDs present in that set. Move the first minimum to the front,
preserve all remaining parts in order and remember the resulting tail.
Start with an empty set. Keep the tail across window drains.

# Invariants

Only the permutation changes. Each State has one transform per entity.
All parts are independently decodable, with no reliable remainder in the
experiment. No later State is consulted.

# Cost

Expected linear time in the number of values using a hash set. The
example decodes prepared packets and stores their IDs for a whole
window's scheduling pass, processing one State at a time.

# Failure modes

A single packet leaves no choice. A changed tail can affect the next
boundary. The local minimum gives no guarantee for longer bursts,
transport reordering, coalescing or delivery deadlines.

# Alternatives

Keep sender order or preserve the ordinary loss groups by compacting
after splitting. A count limit can bound single-part exposure.

# Oracle

The [local replay](/oracles/state-loopback.md) checks payload equality,
independently reconstructs the permutation and compares consecutive
stale ticks with per-entity packet spacing.
The [recorded replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#ordering-on-recorded-selections) changed 150 boundaries at 224 bytes. Total repeated exposures stayed unchanged for both tested burst lengths.

# Reuse

Restrict this experiment to replaceable, independent snapshots. Ordered
events and multiple changes to one entity need separate semantics.

[^pairs]: [Dense turning fixtures](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#adjacent-datagram-losses).
