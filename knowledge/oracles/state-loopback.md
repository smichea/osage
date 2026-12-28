---
type: Attested Computation
title: Prepared State over local WebTransport
description: Checks received datagrams and reliable stream frames against independent offline cuts and SDK poses.
status: draft
tags: [oracle, replication, transport]
runtime: shell
parameters:
  - { name: binary, type: string, required: true }
  - { name: cell, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-packets.mjs
  receipt: [binary_sha256, trace_sha256, inputs_sha256, codec, results]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/examples/state_packet_replay/loopback.rs
generated: { by: "OpenAI/Codex", at: "2026-12-16T00:46:04Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Append `--loopback` to the [packet replay](/oracles/state-packets.md)
using the [local WebTransport procedure](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#prepared-state-over-local-webtransport).
Keep the receiver experimental and bind both endpoints to 127.0.0.1.
Replay the measured State sequence at 40 and 128 bytes on independent
connections. Inject the same local refusals as the offline control.
Check each [sender slot map](/algorithms/state-packet-slots.md) and
require a matching received payload for each accepted datagram.
Read the reliable stream until a complete frame is available and verify
its bytes including the length. Require EOF after the last expected frame.

The Rust receipt lists datagrams by sent index plus a permutation in
receiver read order, with -1 for a complete reliable frame. The SDK
verifies the permutation and applies those messages in that order.
Compare transform ticks and serialized poses with unsplit full State
at every recorded frame boundary and after the last callback.
Run the Node fixtures with `OSAGE_STATE_PACKET_BIN` set to the release
binary for real loopback coverage and a deliberately invalid permutation.

For [eight outstanding States](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#eight-states-in-flight)
use `--window`. The last row of each window also carries the global order
of (State index, part index) pairs and the byte count and frame completions
for each stream read. Reassemble the same chunks in the SDK. Check reliable
ordering across States and each State's permutation. Compare the number of
messages below the highest tick with the one-State order and check convergence
after every window, including a partial final one. The receiver can observe
different orders across runs. Sampling at drains cannot characterize draws
while a window is still in flight.

Use `--writes` and `--writes-reverse` on the same capture to run both
write schedules in opposite orders. Check identical datagram and framed
payloads before comparing their receivers after each complete message.
Each comparison records per-entity tick leads and deficits and Euclidean
position differences. The ordered reference applies each State's datagrams
before its reliable remainder. Both schedules and that reference must agree
with the unsplit control at each drain. A write counts one successful
`write_all` call. Multiple writes may share a transport packet or read.

Use `--submission` and `--submission-reverse` to compare continuous
submission with one cooperative yield between consecutive States.
Both sides precompute the same bytes and submit datagrams and reliable
remainders per State while the receiver can run. For each delivered
message, `started` records how many States have begun submission in that
window. Check that the counts never decrease, cover the State delivered,
stay within the actual window length and agree across frames completed
by the same read. `earlyMessages` counts complete messages read before
the last State starts. `overlapWindows` counts windows with any such
message. A yield gives the runtime a scheduling opportunity, without
guaranteeing that a particular task runs.

Each concurrent receipt includes `timingNs` measured with Rust's monotonic
`Instant`. Start after packet preparation and before polling the sender and
receiver. Record the first complete message after local validation, the
return of the last submission, and completion of both futures. Require
both events by drain and require an early message to precede or coincide
with the end of submission. Keep raw observations by window, including
the first and any short final window. Pair yielding minus continuous by
index within one trace and cap before computing nearest-rank p50 and p95.
Check both run orders against the same binary and input hashes. These
intervals include local task scheduling and receiver processing.

For the [1,200-byte comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#complete-states-at-1200-bytes)
run `--baseline` and `--baseline-reverse`. All four modes send continuously
without artificial refusals. Require every control State to fit. Compare
its raw protobuf bytes with the ordinary server split and independently
check the packed variants with and without a three-transform limit.
A split State produces multiple complete messages, including any reliable
remainder. Separately count oversized values, refusals and reliable frames.
Require SDK ticks and pose bytes to converge before comparing times with
the unsplit control. Only application bytes are counted. The ordinary and
unsplit send schedules are identical when the inputs fit, so their timing
differences expose variation between separate connections.

The [dense fixtures](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#dense-state-fixtures)
keep oversized whole States in memory as the SDK reference. Assert exact
ordinary and compact datagram lengths for nine updates to 32 and 64
entities and compare every pose and tick at both drains.

The [dense loss replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#dense-state-loss-and-delayed-delivery)
also checks `--packed-after`, which preserves ordinary packet boundaries
and compresses each resulting datagram. Omit each received part with a
successor, or insert it at each boundary of the next update. Compare
per-entity pose bytes and ticks against the previous and current unsplit
snapshots. A delayed transform is accepted only while the corresponding
newer transform is pending. Exercise changing boundaries with a rotation
on the middle update and require full recovery in all three modes.

For [adjacent losses](/algorithms/datagram-overlap.md), compare every
two-packet omission with the unit gaps between each entity's updates.
Check the recorded `submissionOrder` separately from transport read order.
The test includes stable and reversed entity order, rotating transforms
and a transition across an eight-State window.

Run `--ordering` on [recorded selections](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#ordering-on-recorded-selections)
to check complete non-wrapping runs of two and three lost packets. Require
matching sender payloads and recompute each permutation from entity sets.
Separate single-part States from multi-part States with a predecessor.
Use `--ordering-draws` for full compact at 224 bytes to compare all
periodic burst phases at recorded draw boundaries. Verify the input,
trace and binary hashes and exposure counts agree between commands.
