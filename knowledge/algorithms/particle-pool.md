---
type: Algorithm
title: Particle pool
description: Reuse camera-facing squares and shared materials for sparks, smoke and flames.
resource: https://github.com/smichea/osage/blob/main/worlds/kart/native/src/effects.rs
licence: MIT OR Apache-2.0
status: draft
tags: [effects, particles]
sources:
  - id: own
    resource: "osage's own design and measurements, 2026-11-09 and 2026-11-10"
    title: osage design
generated: { by: "OpenAI/Codex", at: "2026-12-28T20:31:21Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Sparks, smoke and flames need hundreds of short-lived
sprites. Creating a new entity and material for each one
increases work during a frame.

# Idea

Reuse a fixed set of camera-facing squares. Give each kind
a shared material and express age through size.[^own]

# Method

1. Create 1,200 hidden squares. Keep idle entity identifiers
   in a stack. Prewarm the material pipelines with tiny
   squares before using them in a burst.
2. Use [particle variation by address](/algorithms/particle-variation.md)
   for each source, positive effect step, family, outlet and
   particle. Use channels 0 through 2 for spread, 3 for extra
   variation and 4 for lifetime. Wind uses 2 and 3 for the
   offsets of the two sides.
3. On admission, assign the position, velocity, lifetime,
   size, growth, gravity and material, then show the square.
   Sparks and flames add light. Smoke and dust blend. The
   photographed circuit suppresses drift sparks and uses a
   fainter tyre veil every third frame. Boost still produces
   flames and exhaust smoke.
4. Subtract the time step scaled by playback pace. Return
   expired squares to the stack. Apply gravity, motion and a
   bounce at 0.04 m with 35% of the incoming vertical speed.
   Face the nearest camera. Scale by size, linear growth and
   the fade at both ends of life.

# Invariants

An empty stack drops the launch. The samples for another
request still depend only on its address. Ghosts emit nothing.

# Cost

The update visits the pool once per frame. Materials can be
shared within each kind. New smoke colours may add materials.
The camera list is collected per update.

# Failure modes

The set accepted when full can depend on order. Transparency,
time steps and which camera is nearest can change the image.

# Alternatives

A device-side particle system can move integration and
visibility work onto the GPU.

# Oracle

The consumer test compares a second burst across source,
order and capacity changes. The [render bench](/oracles/render-bench.md)
measures the cost of the full scene.

# Reuse

Separate the source of variation from the capacity and
retirement policy. A different particle system can use
the same sampler.

[^own]: Osage design
