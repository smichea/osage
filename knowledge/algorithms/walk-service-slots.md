---
type: Algorithm
title: Replaying ordered walking service slots
description: Bound which numbered commands could have reached each regional tick and replay a fixed number of service opportunities.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, timing, replication, prediction]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Regional cutoffs and ordered walking service
generated: { by: "OpenAI/Codex", at: "2026-12-13T15:40:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A command can be present at the gateway while its predecessor is missing or both regional service slots are busy. Determine whether the gateway could have supplied an earlier slot on a recorded return walk[^timing].

# Idea

For each command, the latest receipt needed to complete its prefix determines when it can enter service. Track a separate applied head for each schedule.

# Method

For historical visits bracket the inbox cutoff by the previous tick's final service record and this tick's first queue or service record. Each gateway endpoint can correspond to several packet ranges. Bound receipt for each sequence by the earliest possible covering dequeue and the earlier of certain coverage and actual admission. Prefix maxima produce two nondecreasing arrays. Binary search at the cutoff bounds gives the range of contiguous gateway coverage. Include the observed admitted prefix in the lower bound.

Keep preceding commands in their original slots. Start each replay head at the last command before movement. At each slot consume one command if the head is below the available prefix. Use the same cutoff for both slots, or test a separate optimistic schedule using each slot's completion time. To vary transit, recompute prefix maxima after shifting each receipt and clamping it to the earliest native offer.

For the [spacing comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#spacing-the-two-service-slots), keep the first opportunity fixed. Move the second to the midpoint between successive first completions, with or without another gateway read. Alternatively retain the second opportunity when work is waiting and defer only an empty slot. Expire it at the next first opportunity. Compare the simulated use time with the original state preparation. A read at preparation is an optimistic limit with no time budget for execution.

# Invariants

A slot spends at most one sequence. An optimistic head on the original slots cannot fall behind the recorded one. Spacing can delay commands. Deferring only empty slots must preserve or advance each recorded application. Keep the original time window through the measured half metre, including later commands if the replay crosses early. Compare the same browser candidates at each sample.

For [instrumented inboxes](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#observing-the-final-inbox-poll), use the host timestamps around the final empty iterator read. Validate this narrower interval against the old service bracket. Match owner intent endpoints to gateway records in order. For each recorded batch, advance the possible tails separately through each compatible packet start. Require the admitted tail to be reachable. For a hypothetical continuation beyond the last processed message, begin at that actual tail and retain the same applied head and 48-command bound. A rejected packet cannot be recovered by a later fill of the gap.

At each residual sample compare the latest batch against the available prefix at its cutoff and at the sample. For the optimistic two-slot check advance only on completed slots, at most once per slot, using the prefix then available. Reset to the recorded head at the next sample. The result is a local opportunity bound. Feedback and subsequent ticks are unchanged.

The [phase sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#shifting-the-phase-of-paired-regional-ticks) anchors the queue at least 250 ms before the key and carries its head, tail and receipt index across all later ticks. Shift both slots and the poll by the same nonnegative offset. The observed batch establishes a floor on the number of receipts available. Project additional gateway arrivals in order with both packet-start extremes. Treat the results as two scenarios because earlier gap rejection and changed feedback can affect later commands. Verify that the recorded schedule reproduces all physical steps and both error windows. Check travel at installation, first movement, revision crossings and changed publication contents before interpreting any gain.

# Cost

For a fixed number of schedules, prefix construction is linear in commands. Slot lookup is logarithmic in commands per slot. The report stores one row per slot.

# Failure modes

A completion timestamp can be later than the last instant at which a step could start. Packet ambiguity can combine incompatible choices. Earlier commands could alter feedback, scheduling and contact geometry. The projection holds these fixed. Flag a shifted step crossing a door decision before interpreting the replayed foot.

# Alternatives

The independent one-step and two-step estimates reset at every sample. They do not enforce a fixed supply of service slots.

# Oracle

The [recovery oracle](../oracles/walk-resumption.md) compares recorded service with earlier availability. The [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-admission-matrix.py) cover missing prefixes, tied times, shared slots and offers after a cutoff.

# Reuse

Require an ordered trace with an explicit number of slots per tick and a physical position per applied sequence. Recheck the cutoff bracket when changing the input schedule.

[^timing]: [Replay results](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#regional-cutoffs-and-ordered-walking-service).
