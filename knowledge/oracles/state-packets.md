---
type: Attested Computation
title: WebTransport State packet replay
description: Checks greedy splits, packed datagrams and reliable remainders against independent SDK serialization.
status: draft
tags: [oracle, replication, transport]
runtime: shell
parameters:
  - { name: binary, type: string, required: true }
  - { name: cell, type: string, required: true }
  - { name: second_cell, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-packets.mjs
  receipt: [binary_sha256, trace_sha256, inputs_sha256, codec, results]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/examples/state_packet_replay.rs
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:39:06Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Follow the [replay commands](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#state-packet-replay)
after verifying the [shooter trace](/oracles/shooter-draws.md).
The [server packetizer](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport/packet.rs)
keeps the longest fitting prefix and sends oversized values before refused
parts on the reliable stream. An empty State carries the clock even when a
synthetic cap forces refusal. The SDK serializes each tentative prefix to
check nested length fields and verifies the entire framed remainder.

Check every [packed fragment](/algorithms/state-transform-layouts.md) before loss.
Replay identical delivery schedules in two SDK worlds and compare events
after each delivery and ticks, entities and transforms at each frame.
The default comparison preserves original split boundaries.

Append `--grouping` for the [correlated loss comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#packed-prefixes-and-correlated-loss).
Run the Rust example in both `--after` and `--before` modes without injected
send refusals. For the latter, size the entire packed prefix before cutting.
A lossless SDK replica must match the unsplit pose bytes and entity ticks.
Two more replicas lose fragments in bursts aligned to State callbacks and
to transmitted datagrams respectively. Count older ticks separately from
changed values because a stationary entity may repeat the same transform.
Compare both schedules at each cap and report stream bytes separately.
Set `OSAGE_STATE_PACKET_BIN` to the release example when running
`node --test worlds/ville-paris/test-shooter-draws.mjs` to include mixed
oversized and refused values, exact fits and tampered results.

Use `--sweep` for [all burst phases](/algorithms/burst-phases.md) at 128 and
256 bytes. For each policy compare drops, stale samples, affected frames and
peak simultaneous stale entities with SDK replays for (length, offset)
pairs (1, 18), (2, 11), (3, 0), (3, 56) and (6, 112). Each result includes
all offsets and the minimum, nearest-rank p95 and maximum for each metric
of transform freshness.

Use `--caps` to repeat the phase sweep for both baselines and packed
prefixes limited to three, four or five transforms. The Rust example
increments a running count for the selected component type. The independent
SDK check counts transforms in each candidate prefix, including literal
transforms. Other components consume bytes only. Keep the longest prefix
satisfying both limits and reset the count when starting a new part. A
value exceeding the byte budget alone still uses the reliable fallback.
Compare total bytes, datagram counts and peak stale entities for each burst
length. A limit on transmitted transforms cannot bound simultaneous stale
entities across multiple missing datagrams.

For capped modes inspect `peakSources` for the first frame reaching the
maximum at the lowest such offset per burst length. Repeated packet numbers
indicate transforms lost together. Different numbers can reveal an earlier
loss still affecting the frame.

Use `--translation` for the [position replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#translation-error-under-overlapping-losses).
Retain every configuration from `--caps`. For each frame compare all entity
ticks and translations with five SDK controls and require every phase's
stale count to agree with the independent packet source calculation.
Record all stale samples and the subset with nonzero XYZ distance. Report
distances in metres and the same measures for frames with overlapping
losses. Zero distance with an older tick contributes only to staleness.

Use `--runs` for [consecutive displaced frames](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#consecutive-displaced-frames-per-entity)
at 128 bytes for the production split and three-transform limit.
The `entities` rows under each translation result include all IDs, even
those without displacement. Use frame timestamps for completed runs.
Include unfinished runs in frame counts and report them as `open`.
Distance summaries cover displaced samples only. Empty distributions
return null. The longest observed run includes the phase offset, zero-based
start frame and whether recovery was observed.

The `spacing` rows count gaps between consecutive sent transform updates
for each ID in datagram order. A gap of two allows one burst of three
to erase both. The first gap below three records the intervening groups.
This counts exposure even when no draw samples the missing updates.

Use `--suffix` to append [end-first grouping](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#filling-groups-from-the-end)
to both `--runs` controls. At 128 bytes and three transforms per packet,
scan from the last value. Size each candidate in original value order.
Finish the current suffix before a count or byte overflow, retry the
value alone and collect oversized values in original order. Emit groups
from first to last. Check source spacing for every entity. A change to
the final group can move earlier boundaries, so this layout provides
no general minimum spacing guarantee. The mixed fixture uses the Rust
`--refuse-suffix=2` mode to check oversized values followed by locally
refused fragments in the reliable remainder.

Use `--stable` for the [sender slot algorithm](/algorithms/state-packet-slots.md)
alongside all three `--suffix` policies. Keep history separate per limit.
Verify each cut with an independent suffix search constrained by the
forward greedy packet count. Test all eight single-value omissions and
returns, oversized values, local refusals and a clock-only reset.

Use `--fallback` for [reliable fallback with reused fields](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#reliable-fallback-with-reused-fields).
Compare every accepted payload, reliable frame and post-send slot map with
the original retained-slot implementation. Keep independent sender maps
for each byte limit. The SDK checks both the ordering of oversized and
refused values and the decoded receiver state after network loss.
The Rust fixture enumerates all refusal subsets for four datagrams.

Use `--ordering-regression` followed by the second cell for the
[recorded comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#recorded-sender-order-regression).
Run seeds 42 and 43 in order with the same binary. Match their input
manifests, all twelve packet configurations, and the 224-byte full
compact draw comparison. The `configurations` table sums only complete
loss windows within each capture. Each entry in `captures` reports
[paired phases](/algorithms/burst-phases.md), peak increases and
decreases, and displaced draws and samples in sender then scheduled
order. These fixed expectations apply only to the two recorded inputs.
