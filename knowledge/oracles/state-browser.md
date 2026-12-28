---
type: Attested Computation
title: Replaying Rust State packets in Chromium
description: Checks lossless transform decoding and SDK application at captured callback and frame boundaries.
status: draft
tags: [oracle, replication, browser, transport]
runtime: shell
parameters:
  - { name: binary, type: string, required: true }
  - { name: cell, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-browser.mjs
  receipt: [product, cpu, trace_sha256, rust_sha256, modules, codec, result]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-shooter-draws.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-15T23:21:13Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a [shooter draw cell](/oracles/shooter-draws.md) and a release build of the [Rust example](https://github.com/smichea/osage/blob/main/crates/osage-proto/examples/state_layout_cost.rs).
Run `node worlds/ville-paris/check-state-browser.mjs BIN CELL` and repeat in a fresh process with `--reverse`.
Check that the Rust executable, capture and served modules have matching hashes across orders.

Rebuild the full selections from admission. Obtain the actual [packed messages](/algorithms/state-transform-layouts.md) from Rust.
Supply both streams to Chromium with the same intervening non-State callbacks.
Expand packed fields directly in the decoded message and apply both paths in separate SDK worlds.
Verify the ordered events and exact bytes before timing. Require both worlds to reproduce the full reference poses at each original callback count.

In a cross-origin isolated page warm each path and alternate the first format across twelve pairs.
Use fresh worlds. Time only State decoding and application during scoring.
Keep ordinary messages and packed messages in memory before timing. Sum State costs by the next frame that could read each result.
Exclude frames with no State updates from the active-frame distribution.
Report the median paired difference separately by order.
The [timing experiment](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#chromium-state-replay) measures elapsed time under accelerated replay. Live transport scheduling and scene rendering are outside its scope.

For the [renderer CPU comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#renderer-thread-cpu-with-matched-controls), add `--thread-cpu` to both orders.
Repeat both with `--batch-four`. Each timed call runs one or four fresh worlds from admission.
Read Chromium's ThreadTime counter before and after the synchronous call.
Divide by all State callbacks across the batch. Include the cost of applying the other callbacks.
Each block also replays ordinary data in both slots. Subtract that signed difference from the trial difference before taking medians.
Run the [receipt verifier](https://github.com/smichea/osage/blob/main/worlds/ville-paris/state-thread-time.mjs) with Node and all receipt paths.
It reconstructs the schedule, checks the clocks and event counts and separates the two batch lengths.
Compare the magnitude with the median absolute difference between identical passes.
