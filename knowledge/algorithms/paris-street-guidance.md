---
type: Algorithm
title: Quantized street guidance
description: Prepare bounded offline commands for long survey walks using a float32 displacement estimate.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/street-prediction.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: grid
    title: Osage walk grid
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk.rs
  - id: pursuit
    title: Local street pursuit
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:38:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A constant heading does not preserve the survey line over tens
of thousands of float32 position additions. D-660 observed
162.14 mm of grid drift on the 701.597 m island chain.

# Idea

Estimate unobstructed horizontal movement using the grid's
operation order[^grid]. Apply one-stride pursuit[^pursuit] to
that estimate. Prepare all commands before physical replay.

# Method

Retain the original double-precision chord targets and fractional
last targets at 60 Hz. Aim at the next target from the estimated
position, with forward input capped at one. Round direction
components, input products, speed products, time products and
coordinates to float32. D-661 considers the central heading only.
D-662 considers the centre and four symmetric pairs of offsets.

D-664 first simulates the original four command sequences with
the same unobstructed displacement approximation. When the peak
distance from a target exceeds 25 mm in any sequence, use D-662
for all four. Otherwise keep every original input. The decision
is shared across delays and precedes both physical simulations.
The report stores the predicted peak and selection per path.

Let M be the maximum of one and the absolute horizontal coordinates
in metres. Divide `2 ** (floor(log2(M)) - 23)` by the
full stride length to estimate the angular spacing in radians.
Try half, one, one and a half and two spacings in either direction.
Take the smallest squared distance to the target, retaining the
earlier candidate on ties. Advance the estimate to that endpoint.

# Invariants

Keep the same targets, count, speed cap and start point. Both
controllers consume identical commands. No feedback from measured
collisions, delayed acknowledgements or the display enters the
estimate. Keep fixed headings as the default. The inventory and
selected chain must use the same guidance version.

# Cost

One estimate per target to select the mode and nine more when
correcting. Retain the fixed command list until selection. On the four island sessions
(81,206 commands), nine local measurements after a warmup gave
median preparation times of 14.83 ms fixed and 105.57 ms guided.
A separate D-664 measurement on a busy machine gave medians
of 27.58 ms fixed and 262.70 ms including selection and correction.
These are Node command generation timings. Different host load
prevents attributing the difference between runs to selection.

# Failure modes

True grid clipping, normalization and trigonometric rounding can
diverge from the estimate. A submillimetre grid error does not
guarantee capsule clearance. Guidance changes the commands, so it
cannot establish that an arbitrary sequence of inputs is safe.

# Alternatives

With only the central heading, peak walking drift fell to 47.57 mm.
Nine candidates reduced the maximum over both speeds and directions
to 0.072 mm. The independent physical maximum reached 32.88 mm.
Applying this correction everywhere changed contacts on short
streets. Complete individual axes fell from 23 to 20 on D-662.
D-664 therefore uses the predicted error to select guidance.

# Oracle

From worlds/ville-paris run
`node --test visit/route/check-street-guidance.mjs` for the
synthetic diagonal. Compare the [street replay](../modules/paris-street-prediction.md)
with and without `--guided` on the same island visit, using
`--between 28 1`. Recompute the Rust trace from commands.

# Reuse

Keep the estimate separate from actual grid and capsule motion.
The offline controller does not change player input.

[^grid]: Walk::step computes heading, input, speed and time products before sliding.
[^pursuit]: The local controller tracks one stride ahead on the current segment.
