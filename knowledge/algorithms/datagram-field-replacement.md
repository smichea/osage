---
type: Algorithm
title: Matching evicted components to later datagram reads
description: Compare individual component values across split offers and distinguish a later read from a newly applied walker pose.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: writer
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
    title: WebTransport state writer
generated: { by: "OpenAI/Codex", at: "2026-12-15T20:47:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A visitor transform can survive a split tick while another component disappears from the queue. The next transform alone cannot establish what happened to that component.

# Idea

Compare encoded component values within one connection and retain the first strictly newer tick in browser read order for each entity and type.

# Method

At the writer[^writer], hash a fresh connection salt followed by each encoded EntityComponent after splitting. Retain the entity, type, charged bytes and digest per offer. Keep the salt and value bytes out of the log. Match reads by tick, preparation time and size. Cross-check transform IDs and join walker callbacks by read index and packet metadata.

For each [possible eviction](datagram-pending-suffix.md), report an equal value as repeated, a different value as superseded and no newer read as absent. Keep certainty per victim. Follow the first second's offers until an exact queue snapshot excludes the entire group.

For outage recovery, pair changed transforms and poses by evicted offer, tick and replacement read. Infer the final input through each regional tick and compare feet against the preceding tick. Require more than 0.1 mm horizontal displacement for movement. Check the first accepted sequence against the replacement tick and the latest acknowledgement at the first subsequent draw.

For repeated walker offers, carry the first offer of each consecutive run of identical encoded WalkPose values across restoration. Compare the transform separately. Track the earliest browser read index among preceding offers in the run, including those read later than the current copy. Check changed non-visitor transforms across all fragments against the latest received tick before the following draw. The comparison needs no eviction model.

For periodic refresh, reset the offset at a change to either the transform or the pose. Retain the initial pair at every phase. Reprice the length prefix of the enclosing state message after subtracting the recorded repeated-value charges. Preserve all unrelated components and the original fragment boundaries.

For transform-only omission, replay the original read order with independent high-water marks for transform and pose. Accept equal ticks. Track additional late updates, tick lag and actual value differences separately. Compare the pose event stream against the recorded callbacks. This assumes stable membership and a single state lane.

# Invariants

Require a unique offer per matched read and unique component keys within each offer. Reject same-tick receipt of an evicted key. Keep browser acceptance separate from byte equality.

# Cost

Hashing takes linear time in encoded bytes. The offline index stores one entry per field occurrence. Each victim can scan all reads of its key.

# Failure modes

The trace adds work. A capture can end before a replacement arrives. Changed bytes reveal neither causal dependence nor whether an intermediate change was dispensable.

# Alternatives

Use the transform roster alone when only visitor visibility matters.

# Oracle

The [crossing report](../oracles/door-crossing-return.md) checks both intervals. Multiple victims can share one callback.

# Reuse

Restrict comparisons to one connection and stable entity identities. Recheck type numbers for other worlds.

[^writer]: [WebTransport state writer](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs).
