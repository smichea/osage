---
type: Module
title: Standalone Blood procedural batch
description: Generate OakLeaf v1 batches with caller-selected seeds and detail masks in an isolated native prototype.
resource: https://github.com/smichea/osage/tree/main/tools/blood-pilot/batch
licence: MIT OR Apache-2.0
status: draft
tags: [experiment, procedural, geometry, lod]
generated: { by: "OpenAI/Codex", at: "2026-12-28T09:35:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Test whether a standalone native generator can serve several detail
levels without a per-mesh language boundary or a host scene graph.

# Concepts

One request carries a seed and a six-bit mask. A page identifies a
drawable level. A bank owns preallocated profiles, pages and buffers.

# Architecture

The planner computes the full capacity requirement before filling the
bank. The recipe owns the botanical dimensions. The sampler fills a
planar representation. The local driver can serialise the result or
measure repeated generation. Rust and Python only provide controls.

# Interfaces

Use `reserve` with request, vertex and index capacities. Pass requests,
the mutable bank, layout and vector flag to `generate`. The native
`blood-batch generate SEED MASK [SEED MASK ...]` command emits a compact
binary stream. Retain the inputs to interpret the ordered descriptors.

# Invariants

Masks must be nonempty and contain only levels 0 through 5. A rejection
invalidates the plan without writing either geometry buffer. Successful
views last until the next generation on that bank.

# Knowledge

[Shared indices](../algorithms/blood-batch.md) and the separate
[asset comparison](../oracles/blood-pilot.md) describe the checks.

# Reuse

Follow the [offline build and validation instructions](https://github.com/smichea/osage/blob/main/tools/blood-pilot/batch/README.md).
The native Blood sources and Rust control are dual licensed. The shell
and Python harnesses carry the engine licence.

# Limits

Local x86-64 trial with trusted data. Only the v1 oak blade is
implemented here. No server, persistent history, GPU integration,
multithreaded scheduling or untrusted code isolation is provided.
