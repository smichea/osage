---
type: Algorithm
title: Replaying walking inputs with elapsed simulation credit
description: Determine when ordered inputs could move a walker under a 60 Hz time budget with at most two stored steps.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, timing, replication, prediction]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Walking service with elapsed simulation credit
generated: { by: "OpenAI/Codex", at: "2026-12-13T16:11:39Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Can a walker respond sooner while keeping the same speed, history limit, door state and publication schedule? Separate waiting for an input from waiting for the next pair of regional steps[^timing].

# Idea

Accumulate time continuously and spend it only on a command at the front of a contiguous queue. Preserve at most two unused steps. Compare service at the recorded regional admission times with service at the earlier gateway receipts.

# Method

Seed the applied head, admitted tail and processed receipt count from the last complete pair at least 250 ms before the latest possible key press. Begin with no stored credit. Count time in sixtieths of a microsecond so each 60 Hz step costs exactly one million units.

Before each receipt, consume every queued step due through that instant and cap unused credit at two million units. Ignore obsolete repeats. Reject a gap or a packet more than 48 commands beyond the applied head. After a successful extension, immediately spend any available credit. Finish the queue through the exclusive observation endpoint. A long idle interval can fund at most two immediate steps.

Keep ordered gateway arrivals fixed and evaluate both extremes for a repeated packet endpoint. Also delay each arrival by a common amount. Check head and tail at the original state preparations against recorded pose acknowledgements. Retain the original per-command foot only while every movement sees the same door revision. Stop using recorded feet after a revision mismatch.

# Invariants

The applied sequence grows one command at a time and never exceeds admission. Pending depth stays between zero and 48. A packet holds at most 24 commands. At any two instants the number of intervening steps cannot exceed the elapsed 60 Hz budget plus two carried steps. Service at the exclusive stop is excluded.

# Cost

The schedule visits each packet and movement once. Storing both timelines requires linear space. Comparing the heads at publication times costs two binary searches per state.

# Failure modes

A gateway receipt supplies an optimistic availability time. A changed acknowledgement can shorten a later packet, change the next endpoint or stop input sampling. The replay holds later observations fixed. A changed split state has no measured delivery under the new payload.

# Alternatives

The [paired tick replay](walk-service-slots.md) constrains application to existing regional slots and sweeps their phase.

# Oracle

The [authority replay](../oracles/walk-authority-credit.md) checks integer deadlines and queue depth for each gateway scenario. The [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-admission-matrix.py) cover exact deadlines, queue capacity, idle credit, long runs and revision changes. The [sender replay](../oracles/walk-feedback.md) checks observed and projected ranges with the production predictor.

# Reuse

Require an ordered input stream, a known application cursor, the original preparation times and a physical sample for every applied sequence. Keep the two-step credit cap distinct from the 48-command history limit.

[^timing]: [Elapsed credit replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walking-service-with-elapsed-simulation-credit).
