---
type: Algorithm
title: Transform freshness across periodic loss phases
description: Counts stale samples by tracking the datagram carrying each freshest transform at a frame.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-packets.mjs
licence: MIT OR Apache-2.0
status: draft
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#burst-phase-sweep
    title: Burst phase sweep
tags: [replication, transport]
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:39:06Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One burst alignment can favor a packet layout by chance[^replay]. Compare every
alignment while preserving the original browser frame boundaries.

# Idea

For a fixed entity with a unique highest visible tick, dropping its source
datagram is necessary and sufficient for a stale tick. A later arrival with
an older tick cannot restore the missing tick.

# Method

Number sent datagrams from zero. Track the latest accepted source per
entity in a lossless replica. Leave pre-window snapshots unnumbered.
At each frame save the source numbers of all visible transforms.
For each burst length L and each offset from zero through 19L minus one,
count a source i as missing when (i minus offset) modulo 19L is below L.
Count repeated sources once per affected entity. Record the peak per frame,
the total across frames and the number of frames with any stale entity.

For translation errors, also save each measured transform arrival and the
number of sent datagrams preceding each draw. Start each phase with the
SDK positions and ticks at the window boundary. Process surviving updates
in arrival order, keeping the highest tick per entity. Include updates
rejected in the lossless reference because a newer packet may be missing.
At a frame compare the resulting XYZ coordinates to the lossless SDK
positions. A frame with stale entities from at least two distinct missing
freshest packets contributes to the overlap subset.

# Invariants

Across all offsets each packet is lost exactly L times. Each sample with a
numbered source is therefore stale L times. The mean is the exposed sample
count divided by 19, independent of grouping. Simultaneous losses depend on
which entities share a datagram and how far apart the datagrams are.

# Cost

For S samples, D datagrams and P phases the scan takes O(P(S+D)) time and
O(S+P) extra space apart from replay inputs. For V transform arrivals,
the optional position replay adds O(P(S+D+V)) work plus sorting nonzero
distances per burst length. It stores frame references, packet values and
the distances for the current length.

# Failure modes

Require stable membership, unique freshest ticks, datagram-only measured
State updates and no other transform source. Check the SDK acceptance set
against strict tick increases. The source count alone cannot predict
pose distance. Position replay assumes fixed future packet selection,
arrival order and frame boundaries. It does not model screen coordinates,
interpolation or transport feedback.

# Alternatives

Replay each phase with an SDK world when multiple sources can restore the
same tick or membership changes during the measurement.

# Oracle

The [packet replay](/oracles/state-packets.md) checks five phases against
SDK replicas and the two exact totals over all phases. Fixtures include
shared sources, admission snapshots and a burst wrapping across periods.
The translation fixture also covers a delayed update accepted only after
loss, a stationary transform and a mismatch with the SDK control.

For the [recorded sender comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#recorded-sender-order-regression),
pair offsets in order, requiring the same dropped packet count at each
offset. Compare the maximum simultaneous stale count separately from
displaced translations. Hash each ordered pair of phase sequences to
catch differences that cancel in the aggregate. Compare the resulting
hash separately for each capture and burst length.

# Reuse

Use with independent datagrams and a fixed trace of frame boundaries.
Keep loss counts and phase distributions separate for each capture.

[^replay]: See the [per-capture phase distributions](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#burst-phase-sweep).
