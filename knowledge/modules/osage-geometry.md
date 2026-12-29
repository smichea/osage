---
type: Module
title: osage-geometry
description: Share local indices, price draw selections and choose per-view detail without linking a renderer.
resource: https://github.com/smichea/osage/tree/main/crates/osage-geometry
licence: MIT OR Apache-2.0
status: draft
tags: [geometry, procedural, lod, testing]
generated: { by: "OpenAI/Codex", at: "2026-12-28T14:33:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Test mesh accounting and view budgets in isolation. Keep GPU buffers,
presentation policy and the choice of visible objects with the caller.

# Concepts

An indexed batch holds the samples, local patterns and ordered draws.
A resident level describes a candidate range. Each placement owns its
own previous choice. The planning scratch space is reusable.

# Architecture

The package uses the Rust standard library. The renderer reaches the
same types through [osage-procedural](osage-procedural.md). The numeric
contracts in `view.trame` compile to a checked-in private Rust module.
No external compiler or generator runs in a normal build.

# Interfaces

Implement `NestedSurface`, then call `indexed_levels`. Construct
`detail::ResidentLevels` and submit requests to `ViewPlanner::select`.
The public request and budget fields remain ordinary floating values.

# Invariants

A minimum exceeding the available triangle budget fails explicitly.
A pixel target must be finite and non-negative. Retention must be
finite and at least one. A projection may be positive infinity at
the near plane. A non-finite target fails even for an empty view.

# Knowledge

* [Shared indexed levels](../algorithms/indexed-levels.md)
* [Resident geometry per placement](../algorithms/resident-detail.md)
* [Edit and fault detection controls](https://github.com/smichea/osage/blob/main/research/geometry-feedback.md)

# Reuse

Use the [daily contract checks](https://github.com/smichea/osage/blob/main/research/trame-daily.md) for geometry and audio together. The same command checks the generated projection contract.

Run `cargo test --frozen -p osage-geometry --lib` for the fast check.
Run the procedural, asset and renderer tests for the consuming paths.

# Limits

The generator remains trusted. Its outputs and projection inputs need
semantic checks in the caller. These tests do not time the GPU or
prove the safety of skipping downstream tests.
