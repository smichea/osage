---
type: Algorithm
title: Replaying a shared regional admission deadline
description: Compare a timestamp cutoff and a minimum wait using paired channel sends and one uncertain clock release.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/replay-tag-cutoff.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, timing, replication]
sources:
  - id: trace
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md
    title: Crossing receiver and dispatch order
generated: { by: "OpenAI/Codex", at: "2026-12-13T19:17:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shared operator clock can release two regions whose inboxes close at different times[^trace]. Choosing separate endpoints of an uncertain release can manufacture a disagreement.

# Idea

Use the same unknown release instant for both sides of each comparison. Intersect the interval of possible deadlines with the constraints imposed by each joint outcome.

# Method

Add a fixed delay to both endpoints of the release bracket. Enumerate the four pairs of admission decisions. An admitted request requires a deadline at least as late as the earliest possible channel insertion. A deferred request requires a deadline no later than the latest possible insertion. Keep equality because the recorded timestamps cannot resolve a tie. In the minimum wait variant preserve any already admitted request without constraining the deadline.

Sum the independent per-pair minima and maxima of each metric. Measure extra wait as the positive part of deadline minus the original empty poll, with the opposite endpoints giving the bounds. Use the nearest-rank p95 over both receivers. Count new disagreements separately from those removed.

# Invariants

Both clocks use the same local operator release. The requested history interval stays fixed. The original sends must be strictly ordered relative to their own polls. A replay deadline cannot reach the next release.

# Cost

Four outcomes per pair per delay. Sorting the wait bounds costs O(n log n) for n requests.

# Failure modes

The offline clock cannot predict scheduler wakeup, peer rendezvous, queue growth or changed future traffic. A timestamp filter needs an insertion time and a way to retain later requests. The extra wait excludes processing costs.

# Alternatives

Keep the original receiver loop, which polls until the channel is empty.

# Oracle

Use the [crossed receipt audit](../oracles/tag-live-age.md#crossed-dispatch) and the [small integer enumeration](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-tag-action-clock.py) to verify the joint feasibility test.

The [paced wait](../oracles/tag-paced-wait.md) measures actual polls, assembly and publication in a separate run.

# Reuse

Only use same-host traces with complete local send brackets. Compare the number admitted as well as agreement.

[^trace]: [Crossed comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#crossing-receiver-and-dispatch-order).
