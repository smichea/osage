---
type: Algorithm
title: In-flight motor handoff
description: Preserve a displaced car's pending emission through the next car's propagation delay.
resource: https://github.com/smichea/osage/blob/main/crates/osage-sound-web/src/remote.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [audio, traffic, delay]
sources:
  - id: tap
    title: MovingSource delay ring
    resource: https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts/moving.rs
generated: { by: "OpenAI/Codex", at: "2026-12-19T05:13:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A third car can displace an audible [Passy motor](passy-motor.md).
Clearing the previous delay line immediately creates silence before
the first sample of the new car reaches the listener.

# Idea

Stop synthesis for the displaced car. Drain its emitted samples
while the same lane synthesizes the incoming car. The two paths
keep independent propagation delays and stereo gains.

# Method

Only a displaced eligible entity supplies a retirement ID. The
worklet checks that ID against the live lane and floors its remaining
lease to frames. Read the outgoing ring[^tap] in arrival order at
the last rendered delay. Copy at most the delay or remaining lease,
whichever is shorter, padding unwritten history with silence.
Exchange the filter with a spare and preserve the outgoing gains.

On the first new block cap the copied range at the incoming delay
plus 128 frames. Keep the old signal through the delay and blend
linearly to the incoming signal over the remaining range. When
the old signal ends before or at the new arrival, fade its final
128 frames or less. Apply the old filter only as frames are consumed.

# Invariants

Explicit stop, reset and lane expiry clear the pending range.
An absent or stale incumbent at selection cannot initiate a handoff.
A single-car graph keeps its previous onset and cut behaviour.

# Cost

Two preallocated arrays of 4,800 float32 samples cost 38,400 bytes
per convoy graph plus two spare filters. At most two ring slices
are copied per replacement. A draining lane adds up to one filter
block and one stereo blend per quantum. No extra synthesizer runs.

# Failure modes

A short lease or a longer incoming delay leaves a gap. A second
replacement truncates the previous tail. The outgoing path and the
incoming fade schedule stay fixed through a listener turn.

# Alternatives

A hard cut drops in-flight samples. A third synthesizer would
displace another grounded step in the bounded graph.

# Oracle

In check-road-audio.mjs the incumbent at 6.86 m has 960 frames
pending. The challenger at 3.43 m arrives after 480 frames. The
hard cut loses 480 frames. The handoff has zero initial silent
frames and differs from the independent stereo reference by at
most 1.87e-9. A 256-frame residual lease leaves frames 256 through
479 silent. Also check departure, stop and reset. The Rust test
pending_emission_respects_start_and_ring_wrap covers short history
and ring wrap. Use check-voice-budget.mjs for the saturated graph.

# Reuse

Use for continuous sources with bounded leases and independent
emission histories. Keep immediate cancellation for explicit mute.

[^tap]: [MovingSource and its frame counter](https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts/moving.rs).
