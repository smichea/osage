---
type: Algorithm
title: Particle variation by address
description: Reproduce visual samples for a particle when sibling emissions are reordered or skipped.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/particles.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, effects, particles, replay]
sources:
  - id: query
    title: Bevy query iteration
    resource: https://docs.rs/bevy/0.20.1/bevy/ecs/system/struct.Query.html
  - id: independent
    title: Salmon et al., Parallel Random Numbers
    resource: https://www.thesalmons.org/john/random123/papers/random123sc11.pdf
  - id: comparison
    title: Stable particle variation under presentation changes
    resource: https://github.com/smichea/osage/blob/main/research/34-particle-variation.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T20:31:21Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One shared sequence assigns the next value to whoever runs
next. Bevy can visit sources in different orders.[^query]
Skipping a particle on a slower device may change the jets
from every other source.

# Idea

Name each draw independently.[^independent] Reuse the
[procedural lineage](/algorithms/addressed-geometry.md)
for visual choices. There is no mutable sequence to keep
in sync.

# Method

1. Give each `Emitter` a stable 64-bit seed. Use `at(step)`
   to derive a child from the high and low halves of the
   64-bit logical step.
2. Call `particle(family, outlet, ordinal)`. Family and
   outlet select the next child. Keep the ordinal local
   to this burst at this outlet.
3. For `unit(channel)`, take the child for the ordinal and
   channel. Divide the high 24 bits by 2²⁴ for a binary32
   value in the half-open unit interval.
4. `spread(width)` uses channels 0 through 2 for the three
   components in a cube about the origin. Reserve other
   channels for independent properties.

# Invariants

The same address yields the same value independently of
thread order, allocations, dropped requests and other
emitters. The address stays with the source across changes
of material, geometry and pool slot.

# Cost

Constant work per draw and no allocation. Compute the step
once per source and reuse a particle's samples. The isolated
cost was higher than a shared counter.[^comparison]

# Failure modes

A local entity handle or paint colour may change or be
shared. A draw counter advances at different rates on
different devices. Supply common logical steps when replay
requires it. Preserve slot numbers when omitting outlets or
particles. Different addresses can yield equal values.
Capacity decides which particles are admitted. Integration
and blend order can still affect pixels.

# Alternatives

Sort by a persistent identifier when the same set of
sources always emits the same requests. A counter per
source still couples effects on that source.

# Oracle

Fixed sample codes exercise both halves of each 64-bit
input. [Particle pool](/algorithms/particle-pool.md) tests
cover two same-colour sources, order, a zero step and a
discarded burst. The [comparison](https://github.com/smichea/osage/blob/main/research/34-particle-variation.md)
checks sample bits, rendered images and cost.[^comparison]

# Reuse

An emitter may represent a spark, wheel, vent or other
source. The world assigns slots and emission schedules.
The sampler has no dependency on a particular pool.

[^query]: Bevy, query iteration
[^independent]: Salmon et al., independent streams
[^comparison]: Osage, stable particle variation
