---
type: Algorithm
title: Four corners of material noise
description: Reuse the two coordinates on each axis for the four values of a lattice cell.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/value_noise.wesl
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, materials, procedural, wesl]
sources:
  - id: design
    title: D-1276 material coordinates and numerical agreement
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1276--share-lattice-coordinates-in-ground-noise
  - id: noise
    title: Brian Sharpe on evaluating lattice values together
    resource: https://briansharpe.wordpress.com/2011/10/01/gpu-texture-free-noise/
  - id: fractional
    title: WGSL fractional part
    resource: https://www.w3.org/TR/WGSL/#fract-builtin
  - id: study
    title: Ground programs and measured costs
    resource: https://github.com/smichea/osage/blob/main/research/24-ground-programs.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T12:08:56Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [ground material](../techniques/ground-variation.md) samples a
smooth field for patches, rock, wear and cloud shadows. Independent
corner evaluations repeat the same coordinate transforms many times
per pixel. Existing surfaces must keep their spatial pattern.[^design]

# Idea

Each cell has two distinct coordinates on each axis. Prepare their
four fractional parts once and evaluate the corner values together.[^noise]

# Method

1. Split a position into its cell origin and fractional coordinates
   by subtracting the floor.[^fractional]
2. Scale the low and high corner components, take their fractional
   parts and compute a shifted copy. Pair them in row order, lower
   left then lower right, upper left then upper right.
3. Evaluate the original two-term dot product componentwise. Use the
   resulting four offsets in the original scalar formula.
4. Interpolate along x then y using the same smooth cubic weights.

# Invariants

Single-point `hash` and the four values in `noise` must describe the
same field. The surface chooses the units, frequency, orientation and
filter. Material variant keys, timing, authored content and geometry
are independent of this evaluation.

# Cost

One four-corner evaluation prepares four scaled coordinates in place
of eight. All variants retain the same texture samples. The linked
programs are smaller on the reference compiler.[^study]

# Failure modes

Large local coordinates lose fractional precision. A backend may
contract or reassociate arithmetic. The shader comparison checks one
implementation. The CPU inspection functions also require floor-based
coordinates for negative positions. Truncation puts the point outside
the cell and can make a fractional power undefined.

# Alternatives

Four scalar evaluations are a reference. A precomputed texture adds
storage and a sampling period. Specialising material features reduced
static code on simple surfaces but multiplied pipeline keys.

# Oracle

Run `cargo test -p osage-render ground::tests` and the ignored
`ground_noise` integration test on a Vulkan CPU adapter. The latter
compares the library with four scalar samples at 1,048,576 positions.
The [study](https://github.com/smichea/osage/blob/main/research/24-ground-programs.md)
also checks images from the complete ground shader.

# Reuse

With `GroundPlugin` registered, import `osage_render::value_noise::noise`
for a smooth two-dimensional field or `osage_render::value_noise::hash`
for a single cell. Use material coordinates stable under camera motion.

[^design]: D-1276 preserves the existing field across ground materials.
[^noise]: The comparison uses the coordinate-sharing technique and keeps Osage's field.
[^fractional]: Negative inputs use the fractional part relative to the preceding integer.
[^study]: Compiled instruction counts exclude backend and driver optimisations.
