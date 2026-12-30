---
type: Algorithm
title: Direct generation of a distant tree
description: Sweep only the retained axes and evaluate only the blade insertions needed for one static level.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/arbor.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, procedural, geometry, rendering, lod]
sources:
  - id: selection
    title: D-1267 on selecting axes before tessellation
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1267--generate-one-distant-tree-directly-from-its-addresses
  - id: fetch
    title: meshoptimizer vertex fetch optimization
    resource: https://meshoptimizer.org/#vertex-fetch-optimization
  - id: order
    title: Three.js r187 opaque render list ordering
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js
generated: { by: "OpenAI/Codex", at: "2026-12-29T11:35:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A distant cell can contain many trees with different seeds and surface
histories. Selecting a child of a [complete LOD](tree-assembly.md)
keeps the branch vertex buffers of the original tree alive. Drawing
only a short list of triangles saves no vertex storage by itself.

# Idea

Perform the same support selection on the skeleton before sweeping
tubes or placing foliage.[^selection] Preserving the original order of
addresses allows the generator to skip work without changing the model.

# Method

1. Count and rank the original slots of the light crown. Apply the
   requested triangle share, optional cheaper blade, minimum branch
   radius and ancestor rule from [tree assembly](tree-assembly.md).
   Use the full slot count for the limit even when only a few survive.
2. Filter the ordered list of axes by the retained paths. Sweep only
   those axes. Each tube starts its own frame and derives the UV offset
   from its axis seed. Allocate the exact number of ring vertices and
   use 16-bit indices up to 65,535 vertices. Both copies of a seam stay
   distinct.
3. Walk the original slots and the sorted selection together. Evaluate
   position, orientation and tint only on a match. Keep the original
   axis, slot and seed. Write the matrix to the output Float32 array,
   read it back and apply area compensation exactly as when sampling a
   resident light tree. The first rounding affects the final bits.
4. Compose the group with its original trunk and six maps, optionally
   [filtered after applying the history](bark-mip.md). Create wood
   materials before the crown material to preserve opaque sort order
   at coincident samples in Three.js r187.[^order]
5. Return the ordered source slots with the selected blade batch.
   A [seasonal layer](tree-bloom.md) can then derive visible leaves
   and blooms using the same ordinals as the resident representation.

# Invariants

Every triangle in draw order references identical attributes to the
static control. Branch vertex identifiers can change. Kept blades have
identical matrices and linear tints. Event coordinates, grain, injury
and closure still use the same organism history. Callbacks depend only
on the selected address and inputs. A mutable random stream shared
between invocations would violate this property.

# Cost

For N light slots, ranking takes O(N log N). Preparation retains the
skeleton and slot metadata temporarily. The ring allocation covers
only kept tubes and each surviving blade costs 76 instance bytes.
No light crown transforms are required for discarded blades.
The stem chart and bark tile default to full light resolution.
Each extra texture mip reduces the base area to at most one quarter.

# Failure modes

A static level cannot reveal missing detail on approach. A caller
must arrange replacement or use a [transition view](tree-transition.md)
near a handover. The direct generator still creates the skeleton,
ranks all slots and evaluates the trunk history. Reducing the branch
allocation alone can leave textures as the dominant storage cost.

For plain forest geometry an optional [bounded reduction of
branch rings](branch-rings.md) changes the branch index stream.
The identical-triangle guarantee above applies with zero ring error.

# Alternatives

First-use [vertex packing](indexed-replacement.md) after selection
also removes unused vertices.[^fetch] It works with existing indexed
meshes. In this case whole procedural tubes can be skipped before
their vertices are allocated. Sharing the original streams remains
useful where several levels are resident together.

# Oracle

Run `node --test assets/procedural/trees/web/tree-level.test.mjs tools/asset-studio/trees/glb.test.mjs`.
Canonicalise each indexed mesh with MeshoptSimplifier.compactMesh.
Compare attributes, reference order, transforms, tints, texture bytes,
actual callback counts and compact and portable GLB round trips.
The [review](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md)
includes the D-1267 five-tree WebGL comparison and transfer sizes.

# Reuse

Call `arborLevel(axes, {band, blade, distantBlade, pose, tint})`.
It returns the wood geometry, instanced crown and reduction metadata.
The source detail defaults to 0 and the slot limit to 180,000.
The [tree asset](https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/tree.mjs)
provides `treeLevel(species, seed, band, history, year, mode)` as a
complete standalone group suitable for [export](tree-export.md).
The default blade mode is `two-triangle`. Use `original` for the
older blade shape. No camera or automatic distance switch is included.
Specify `textureMip` in the band to reduce the bark maps independently
of geometry. For example, `{distance: 50, share: .03, minRadius: .015, textureMip: 2}`
uses one quarter of the original width and floors the corresponding
height. This option applies only to the standalone builder.
To choose levels for several placements together, use the
[static cell planner](bark-budget.md) before construction.

[^selection]: D-1267 uses the same slot and support planning for both builders.
[^fetch]: meshoptimizer first-use vertex remapping.
[^order]: Three.js r187 orders opaque draws by material id before depth.
