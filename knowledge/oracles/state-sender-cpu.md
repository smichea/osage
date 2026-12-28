---
type: Attested Computation
title: Sender CPU for State grouping and encoding
description: Times split planning, final encoding and the combined sender on identical State batches.
status: draft
tags: [oracle, replication, transport, performance]
runtime: shell
parameters:
  - { name: binary, type: string, required: true }
  - { name: cell, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-packets.mjs
  receipt: [binary_sha256, trace_sha256, inputs_sha256, codec, cpu, results]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/examples/state_packet_replay/cpu.rs
generated: { by: "OpenAI/Codex", at: "2026-12-16T00:04:47Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Append `--cpu` to the [packet replay](/oracles/state-packets.md) on Linux.
Follow the [sender CPU procedure](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#reusing-encoded-fields).
Compare production, prefix, suffix and three [retained slot](/algorithms/state-packet-slots.md)
implementations at 128 bytes. Reject reliable fallback and check every
expanded part. Hash a big-endian u32 packet count for each State followed by
a big-endian u32 length and payload for each packet, in send order.
Require the independent SDK digest and exact packet and byte counts.

Each policy runs once in each of twelve rounds. Verify the rotation and reversal,
positive integer nanoseconds and input count. Report median, minimum and
maximum batch mean thread CPU per State for each stage. Use Linux
`CLOCK_THREAD_CPUTIME_ID` for all stages. The reused-field plan includes
component serialization. Its final stage wraps the selected slices.
Compare both optimized policies with the retained-slot reference on every
wire byte and every slot map before timing. These measurements assume
local send success. Batch timing
includes clock read overhead. Keep both captures separate. Scheduling
variation and CPU frequency changes can affect these results.
