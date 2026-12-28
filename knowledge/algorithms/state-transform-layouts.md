---
type: Algorithm
title: Lossless transform layouts within a State datagram
description: Removes fixed protobuf fragments while retaining each variable field as four original bytes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/score-state-codec.mjs
licence: MIT OR Apache-2.0
status: draft
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#independent-state-compression
    title: Independent State compression
tags: [replication, transport, compression]
generated: { by: "OpenAI/Codex", at: "2026-12-15T23:27:10Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A repeated pose can be the first copy to survive packet loss. Omitting it can also let an older pose pass the receiver's tick check[^replay].

# Idea

Encode constant parts of common transforms using a shared table. Each packet still describes every selected value.

# Method

Use an independent encoding for each datagram. The [offline experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/score-state-codec.mjs) takes a complete State message and the transform component ID for its schema.
Keep entity order, tick, clock and every other component intact.
Require the original envelope to survive a byte-exact decode and re-encode using only known fields. Otherwise keep the original packet.

Compare each opaque Transform value with fixed byte fragments separated by four-byte gaps.
Check the entire length and every fixed byte. Copy gaps verbatim in order without converting them to floating point.
All three layouts require an explicit unit scale.

| Layout | Translation | Quaternion fields | Value bytes including layout |
| --- | --- | --- | ---: |
| 0 | Any literal Transform | Any | Original size + 1 |
| 1 | x, y, z | Identity | 13 |
| 2 | x, y, z | y, w | 21 |
| 3 | Present empty vector | Identity | 1 |

Re-encode the envelope to account for every length prefix.
Prefix the resulting packet with zero, which cannot begin an ordinary protobuf field.
Send the original bytes in the model whenever this would fail to shrink the packet.
To expand a marked packet, use the same schema ID, reject unknown layouts and wrong lengths, interleave the fragments and gaps, and rebuild the envelope.
No previous packet supplies any data.

# Invariants

Every expanded packet equals the original bytes. Preserve field order, signed zero, unknown values and duplicate entries. No packet grows.

# Cost

Time and temporary storage are linear in the packet length for a fixed set of layouts. The prototype serializes each candidate envelope to measure it.

# Failure modes

A different schema mapping or layout table can reconstruct a different message. Unsupported shapes may deliver no savings. The experiment assumes a shared mapping and bounded local input.

# Alternatives

Literal State packets already provide independent decoding. Reusing the last received transform requires knowledge of receiver state.

# Oracle

The [packet replay](/oracles/state-packets.md) shares the [Rust codec](https://github.com/smichea/osage/blob/main/crates/osage-proto/examples/state_layout_cost/codec.rs) and checks each production fragment independently.

The [frame replay](/oracles/shooter-draws.md) checks exact State bytes, event order and replica contents.
The [portable decoder](https://github.com/smichea/osage/blob/main/worlds/ville-paris/score-state-layouts.mjs) fills a fresh copy of the layout template. The [Chromium replay](/oracles/state-browser.md) supplies the decoded message directly to the SDK.
Run the [fixtures](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-shooter-draws.mjs) with Node's test runner.
Set `OSAGE_STATE_LAYOUT_BIN` to the release [Rust example](https://github.com/smichea/osage/blob/main/crates/osage-proto/examples/state_layout_cost.rs) to include the shared fixtures.
The [cross-runtime runner](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-layout-cost.mjs) compares compressed bytes and expands each implementation's output with the other decoder.
Use the [batch measurement procedure](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#rust-and-javascript-state-layout-comparison) to separate per-thread encoding and decoding costs.

# Reuse

Select byte fragments from the destination schema and measure fallback rates on representative traces.
The format is experimental and has no negotiated transport capability.

[^replay]: See the [repeat omission and independent compression trials](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#omitting-identical-transforms-only).
