---
type: Algorithm
title: Indexed levels for nested procedural surfaces
description: Share vertices per visible part and local indices per compatible pattern under byte and triangle limits.
resource: https://github.com/smichea/osage/blob/main/crates/osage-geometry/src/indexed.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, procedural, geometry, lod, memory]
sources:
  - id: pilot
    title: Matched Blood and Rust batch trial
    resource: https://github.com/smichea/osage/blob/main/research/21-blood.md#native-batch-results
  - id: contract
    title: D-1272 shared nested draws
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1272--share-nested-procedural-draws-before-renderer-upload
  - id: indexed
    title: WebGPU indexed draw
    resource: https://www.w3.org/TR/webgpu/#dom-gpurendercommandsmixin-drawindexed
generated: { by: "OpenAI/Codex", at: "2026-12-28T14:33:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two views may request different levels of the same visible surface.
Duplicating attributes and local connectivity wastes capacity even
when each placement draws only one resolution.

# Idea

Ask the asset to prove compatibility by construction. A typed surface
provides nested vertices, a key for interchangeable local triangles
and exact counts.[^contract] A draw stores a base vertex, source count,
first index and index count.[^indexed]

# Method

1. Resolve the visible revision before batching. Group requests by
   surface slot. Select its highest requested level as the source.
2. Charge one vertex range per selected slot and one descriptor per
   selection. Query the pattern and triangle count for every source
   and requested level pair. Charge local indices once per distinct
   pattern and triangles for every draw.
3. Decline overflows, unsupported combinations and exhausted limits
   before evaluating the geometry. Write each pattern once. Validate
   the number of indices and their bounds within the source.
4. Sample each selected source once. Validate its vertex count. Return
   immutable arrays and descriptors in the order of the requests.

# Invariants

A pattern key promises identical ordered indices and equal source counts.
Repeated geometry does not conflate poses, visibility or revisions.
Local indices cannot address a neighbouring part. Lowering a selection
can release the fine range when no other request still requires it.

# Cost

For 66 blades at one level each on 28 December 2026, i5-1335U,
5,234,448 bytes replaced 6,867,936 bytes of CPU geometry. The limit
includes descriptors and excludes scratch space and GPU alignment.
Triangle counts are unchanged. See the [integration oracle](https://github.com/smichea/osage/blob/main/research/21-blood.md#rust-integration-in-osage).

# Failure modes

A wrong key with plausible counts may pick the wrong triangles.
Independent simplification, seams or recomputed normals may invalidate
nesting. This trusted asset contract cannot detect every such mismatch.

# Alternatives

Use the ordinary [generator](addressed-geometry.md) when topology is
arbitrary. The [native pilot](blood-batch.md) compared copying shared
samples with retaining an indexed range.[^pilot]

# Oracle

Run `cargo test -p osage-geometry -p osage-procedural -p osage-asset-oak` and the
[ordered-corner comparison](https://github.com/smichea/osage/blob/main/tools/blood-pilot/README.md#check-the-integrated-rust-path).
Tests cover repeated placements, omitted levels, budgets, invalid
indices and a surviving blade after a winter cut and replay.

# Reuse

Implement `NestedSurface` on any compatible recipe. Call `indexed_levels`
with resolved surfaces, ordered slot and level pairs, bytes and triangles.
Use `draw(i)` for local slices, or the shared arrays and `draws()` for a
base-vertex consumer. The [Bevy upload path](indexed-upload.md)
supports both base vertices and source slices. Retain placement data and view membership separately.

[^pilot]: The comparison isolates storage sharing from the implementation language.
[^contract]: D-1272 keeps topology in the asset and budgets in the engine.
[^indexed]: The indexed draw model permits local indices and an offset into the vertex buffer.
