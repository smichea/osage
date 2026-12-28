---
type: Attested Computation
title: Shooter transform freshness at browser frames
description: Replays captured SDK arrivals with the original selected transforms restored at the same State callbacks.
status: draft
tags: [oracle, replication, transport, browser]
runtime: shell
parameters:
  - { name: cell, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-shooter-draws.mjs
  receipt: [trace_sha256, inputs_sha256, world_sha256, motion, stats, differences, repeats, codec]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-wire.py
generated: { by: "OpenAI/Codex", at: "2026-12-15T23:27:10Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the projected reader of the [regional score trial](/oracles/regional-score-publication.md).
Add `--score-draw-trace` to the [shooter projection command](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#shooter-projection-and-post-write-waits).
After the trial run `node worlds/ville-paris/check-shooter-draws.mjs CELL` with the WebTransport directory.
Run the [fixtures](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-shooter-draws.mjs) with Node's test runner.

On the first shooter session, keep the order of SDK callbacks from admission.
Record replica entry and exit, transform and sporting changes, and State messages.
At each animation frame during scoring, store the callback count and each live transform.
Join each received State to the [gateway selection](https://github.com/smichea/osage/blob/main/crates/osage-server/src/mirror_projection.rs) by session and tick.
Remove only missing transforms from the selection and require the remaining bytes to match the browser message.
For each missing transform require a marked display with the same entity, tick and pose bytes.
An absent scale means unit scale. A certificate received after the window can verify an omission.
It cannot update an earlier frame.

Apply messages to two SDK worlds up to each recorded callback count.
The negotiated world must reproduce every sampled transform in order and the full scoring window counters.
The other world disables projection and applies the complete selection only at received State callbacks.
Report the tick difference separately from a changed pose. Compare translation in metres among changed values.
A stationary subject can have identical pose bytes at different ticks.
A dropped datagram stays absent from both runs.
These frame samples describe SDK reads before rendering. The comparison fixes observed delivery times and cannot estimate how sending more bytes would change transport scheduling.

For the [repeat comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#omitting-identical-transforms-only), run a third SDK world.
Retain an omission only if the previous server tick selected the same entity and identical Transform bytes.
Clear projection for changes and restore their State values at received callbacks.
Count bytes by re-encoding each State. Compare frame values and ticks independently.
Record every retained transform accepted by only one world along with the rejecting tick floor.
Exercise a lost first change followed by a repeat and an older datagram before reliable catch-up.

For [independent State compression](/algorithms/state-transform-layouts.md), use a fourth SDK world.
Require byte-exact reconstruction of the selected State before replaying each received callback.
Compare ordered SDK events, sampled poses and ticks with the uncompressed reference.
The `codec` counters cover the scoring window and count encoded message bytes without transport headers.

The [packet replay](/oracles/state-packets.md) consumes restored State bytes from admission and exercises fragmentation during the scoring window.
