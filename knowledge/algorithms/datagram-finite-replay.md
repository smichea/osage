---
type: Algorithm
title: Replaying eviction across split state offers
description: Compare paired, repacked and reversed updates through the first empty queue while preserving counter and space sampling order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/walk_datagram_fifo.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: sampling
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
    title: Gateway offer samples
generated: { by: "OpenAI/Codex", at: "2026-12-15T20:36:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A pose repeated in another datagram may survive an eviction while a neighbouring component moved to make room disappears. The two effects can occur with identical record eviction counts.

# Idea

Recover the ordered [pending suffix](datagram-pending-suffix.md). Branch over packet construction between the separate frame counter, space reading and enqueue operations[^sampling]. Apply each admissible schedule to both layouts.

# Method

Use the fitted per-record cost and the configured capacity. Before the first offer, compare room with both enlarged records together. This gives a guarded choice that depends only on the current split and earlier observations.

At each space reading, enumerate counts from its preceding frame counter through the next counter. Between consecutive readings, put the enqueue after any number of constructions up to the intervening counter. Remove constructed records at the head and evict whole oldest records as needed at enqueue. Discard paths that contradict a space reading or evict a uniquely observed browser read in the original layout.

Use the same construction opportunities in the trial, allowing an unused opportunity on an empty queue. Merge paths with identical counters, queue contents, eviction differences and masks for the two moving records. Compare evicted identities, including earlier records and later ticks. Report the fate of the original second-part pose and of the value shifted out of the first part separately. The guarded arm uses the original schedule when room is insufficient.

For intact reversal, enqueue record 1 before record 0 while looking up each charge by its original identity. Change nothing else in the publication. Number construction opportunities from the counter preceding the first space sample. Keep the paired and trial identities at every differing opportunity, including idle positions, and always retain both moving records. Check that the constructed identities agree with the signed eviction differences. Report earlier and later records by their offsets from record 0.

Compare two service assumptions. Initially permit any single intact datagram at each opportunity. In the byte-limited control cap the opportunity at the size of the original record constructed there. If the head is too large, leave it queued and expire the available space. Neither variant uses the size of a future opportunity in the decision to reverse.

Bracket an opportunity between the last lower counter sample's start and the first sufficient sample's end. Subtract opposite endpoints to bound the advance and use the known construction order to exclude a negative gap. Two advances within the same sample interval can have zero separation.

For the [lifetime sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#how-long-the-reversed-pair-needs-spare-capacity), record unused payload only when the smaller pose takes the larger record's original opportunity. The same larger record must be waiting at the head at the next opportunity for the smaller part. Track the opportunity number across empty sampling intervals and offers. An idle or unrelated opportunity expires the credit.

Run both decisions through drain, tagging the one opportunity where the decision can differ. The unique first record can generate credit only once. Before that branch both policies have identical eligible histories. For each gap bracket [L,H] retain expiration for lifetimes below H and reuse for lifetimes at least L. Split the nonnegative integer timeline at every endpoint. Keep both sets of outcomes in overlaps and keep histories with no eligible exchange for all lifetimes.

For [repeated equal-size exchanges](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py), keep each recorded FIFO slot and permute its occupant after admission. Check the latest overlapping slot, requiring equal length, identical keys and an earlier occupant tick. Record both slot and displaced identity. Carry this history in each branch through removal of all affected slots. Map each original eviction through the final permutation because no removed slot can be exchanged again. Compare victim sets separately from changes at individual enqueues. Scanning prior exchanges takes linear time per choice per branch.

Compare free space after admission to multiples of the previous tick's total charge. Branch reserve variants together so that each faces identical construction opportunities. Preserve the initial frame count to number surviving slots in FIFO order. Only compare construction ranks for payloads that survive in both orders. Bound each shift from the original counter samples.

# Invariants

The decision precedes future readings. Only the original layout must match recorded observations. Only the first two same-tick offers may exchange places. Both retain their preparation clock and original components in the reversal arm. Packet construction, eviction and browser receipt are distinct events. If a compatible trial still has pending records at the control's drain, withhold a completed comparison. For reversal, list pending identities and partial outcomes separately.

# Cost

For each offer and surviving state the search considers the product of adjacent counter ranges. A queue operation scans at most the pending records. The number of distinct eviction histories can grow exponentially. Use short windows bounded by a drain.

# Failure modes

The model assumes FIFO removal, constant record cost and fixed construction opportunities. Actual service can change with packet size. Records contain no component inventory. The byte ceiling is a stress case. A small recorded datagram does not establish a small transport limit. The shifted value and placement of a missing pose are hypotheses tested with the [encoder fixture](../oracles/walk-split-budget.md). A queue exit cannot establish delivery.

# Alternatives

Use the [byte-rate replay](walk-byte-service.md) to measure serialization delays without a finite buffer.

# Oracle

The [admission tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-admission-matrix.py) cover exact capacity, ambiguous order, late eviction, impossible browser evidence and missing drains. A separate forward enumeration of short schedules checks the reconstructed possibilities under unrestricted, expiring and reusable limits. An independent enumeration of integer timestamp pairs checks inclusive lifetime boundaries. The [packetization report](../oracles/datagram-packetization.md) runs the recorded comparisons.

# Reuse

Reprice both parts for the current transport limit. Check browser evidence for the original pose placement and record charge before interpreting the replay.

[^sampling]: [Gateway offer samples](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs).
