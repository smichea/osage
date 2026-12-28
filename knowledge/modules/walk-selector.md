---
type: Module
title: Paris walk selector
description: Select B walk batches in the reader and replay them against simulated regional service.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/support/walk_selector.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, walking, timing, replay]
generated: { by: "OpenAI/Codex", at: "2026-12-15T02:05:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Drive optional timed walk offers for player B and check their agreement with the Python replay. Offline replay opens no connections.

# Concepts

The reader tracks the greatest prefix of steps confirmed by its own actor. Each batch begins at the next step. A poll admits contiguous inputs into the regional queue and consumes up to two steps. The reader learns the simulated result only on a State containing its actor.

# Architecture

Merge display and actor State applications with one or two absolute timer wakes. A busy read defers a wake until application completes, and coincident wakes merge. A wake can repeat the initial batch only before an acknowledgement or ordinary follow-up. For every loss position, merge these events with the regional poll closes. At a State, use the applied prefix saved at the State tick. Receipt order breaks ties between reader events. An offer arriving at poll close is eligible for that poll.

The selector uses the ordinary reader batch constructor and keeps the last two slots for reaching 192 and repeating the terminal offer when possible. The optional recovery handles a new State that repeats the prefix covered by packet 37 after packet 38 has crossed 168. It consumes slot 39 only when that extension remains unconfirmed.

## Receipt-driven extensions

The [reader example](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) also has an independent `ExtensionClock` for direct B trials. It tracks the latest display, cumulative player prefix, last ordinary offer offset, most recent endpoint and total packet count. At a new actor State, offer earlier only when the endpoint advances by at least 10 or 12 steps and a packet remains after reserving every possible ordinary slot. A spare offer leaves the ordinary clock untouched. The initial display, State eligibility for ordinary slots, acknowledgement window and three-tick ordinary spacing stay unchanged.

# Interfaces

The reader example accepts `--replay-walk` and reads one JSON trace from standard input. It takes the first tick, walk delay, actor, reader rows between welcome and end, regional close times and schedules. Each schedule carries absolute wake offsets in microseconds, the stall toggle and ordered pairs of loss index and duration. A null index means no loss. The reader writes one JSON line per case containing offers, actor samples, regional queue history and lost packet count.

For a State extension set `OSAGE_MIRROR_WALK_EXTENSION` to 10 or 12. Leave the variable unset for ordinary cadence. The example accepts `--replay-extensions` with one JSON array per line containing the minimum, delay and pairs of offset and optional applied prefix. A null prefix denotes a display. Each output row lists sends as receipt index, acknowledged prefix, offered endpoint and whether the send was extra. See the [paired check](../oracles/tag-live-age.md#live-state-extensions).

# Invariants

At most 40 packets are sent at offsets below 120. Every batch covers at most 24 steps. A lost packet consumes its slot. The right edge of a loss interval is excluded. No stale or duplicate State can qualify as a new stall. Acknowledgements after the window can confirm completion without triggering further sends.

# Knowledge

Use the [walk replay algorithm](../algorithms/walk-offer-replay.md#paired-start-timers) and the [Rust parity check](../oracles/tag-live-age.md#offline-rust-selector).

# Reuse

Keep the selector separate from the trace adapter. The live adapter accepts a monotonic clock and actual acknowledgements. It keeps one pending read across wakes. A ready read wins a tie during polling. Overdue timers are serviced before starting another read. See the [live check](../oracles/tag-live-age.md#live-b-selector).

# Limits

The offline adapter uses the recorded timeline and fixed 40 ms transfer. A running sender can change receipt order, queue occupancy and timer delays. The State extension mode uses no timers and cannot be combined with the timed selector, scan, repeat or deferred tail.
