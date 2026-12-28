---
type: Algorithm
title: Replaying encoded walking updates under changing service rates
description: Price a same-tick copy against a byte queue and measure deadline crossings for the walker and unrelated updates.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/walk_split_budget/service.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: encoder
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/walk_split_budget.rs
    title: Paris split state fixtures
generated: { by: "OpenAI/Codex", at: "2026-12-13T18:08:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A repeated pose can reach the player after losing its original datagram. The added bytes delay other updates sharing the connection. A decision at publication must tolerate subsequent rate changes.

# Idea

Choose the copy from the current pair, queue occupancy and previous rate. Compare departure times with and without the extra bytes using identical future service and losses.

# Method

Take three successive pairs from the Paris encoder[^encoder]. Let C(t) count bytes a continuously busy FIFO would have served by t. Starting with queued bytes B, update B to max(B, C(ready)) plus the next datagram size. Invert C at B for its departure. This discards unused service while idle. Use three linear segments with a possible change at 0 or 10 ms and a return to the prior rate after one tick.

For the conditional schedules reserve 3 ms of jitter. Require the current backlog and enlarged pair to drain before both the next publication and the remaining arrival deadline. Optionally skip a copy when the next ordinary pose should suffice, using the current first part to estimate its size. Compare the prior busy rate with a 25% reduction. Choose once before enumerating future rates, jitter or losses.

# Invariants

Every loss consumes bytes. No other component changes slot. The first departure is unchanged. The movement deadline starts at first preparation. Other datagrams have separate deadlines relative to their own ticks. Count only received datagrams crossing those deadlines.

# Cost

Time is linear in backlog range times rate combinations, arms, loss masks and jitter samples. Only six departure times per schedule and aggregate counters are needed.

# Failure modes

The clock requires rates dividing 1,800,000 and integral service at each breakpoint. Backlog, past busy rate and propagation are idealized observations. A QUIC queue space sample includes bookkeeping and cannot reveal the path service curve. The rate returns after one tick. Loss masks carry no probability weights.

# Alternatives

The [fixed slot queue](walk-split-queue.md) models changing dispatch order and independently lost parts.

# Oracle

The [encoded budget](../oracles/walk-split-budget.md) includes tests for an in-flight rate change, expiring idle capacity, queue carryover and a one-byte eligibility boundary.

# Reuse

Before changing the frequencies, check exact divisibility and include all service breakpoints in the inverse. Reprice the pair from the target workload.

[^encoder]: [Paris split state fixtures](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/walk_split_budget.rs).
