---
type: Algorithm
title: Replacing foliage one shoot at a time
description: Vary opaque tree detail by switching complementary sets of attached shoots and trimming a shared branch index.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/arbor.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, geometry, procedural, performance]
sources:
  - id: three
    title: Three.js r187 distance selection
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js
  - id: indexed
    title: Indexed instance submission in Three.js r187
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLIndexedBufferRenderer.js
  - id: bevy
    title: Bevy 0.20.1 visibility ranges
    resource: https://docs.rs/bevy_camera/0.20.1/src/bevy_camera/visibility/range.rs.html
generated: { by: "OpenAI/Codex", at: "2026-12-29T11:35:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

[Static levels](tree-assembly.md) preserve attachment, but a single
distance crossing can change every blade on a tree. Rendering two
whole crowns during the crossing exceeds the near triangle budget.

# Idea

Switch sets of shoots in a stable order. Give adjacent levels opposite
orders so the visible part of either array always starts at zero.
Branches use the same vertices at every level. Order their indices
once by the distance at which a whole tube can disappear.

# Method

1. Reuse the static builder's selected slots and support paths. For
   each axis record its last retained level. Derive a rank from its
   seed in [0, S), with S = 16 by default. If a parent and child retire
   together, the child takes the highest such ancestor's rank. Leaves
   on an axis use its rank. The path remains the identity.
2. Count and place complete instance records in rank order, ascending
   at even levels and descending at odd levels. Keep cumulative counts.
   At step k of a handover use the first S − k rank buckets from the
   current level and the first k from its successor. Empty buckets
   stay in the table. Every rank belongs to exactly one side.
3. For an axis last seen at level i with bucket b in that level's
   order, the final visible phase is iS + S − 1 − b. Permanent axes
   remain through the last phase. Pack whole index spans by decreasing
   final phase. Keep the cumulative index count for each phase.
4. Divide world distance to the tree origin by camera zoom.[^three]
   For a threshold d, interpolate from max(previous threshold, 0.9d)
   to d, rounding to the nearest step. A phase change updates one
   draw range, the instance counts and visibility flags. Reuse bounds
   computed on complete buffers.
5. For an optional loading frame, expose zero-count crowns to the
   render list and disable their frustum rejection. The indexed
   renderer skips empty draws.[^indexed] Restore flags in a finally
   block. The caller renders the selected view normally during this
   synchronous call.

# Invariants

A shoot never has two sets of blades. A displayed tube retains its
ancestors. Each endpoint has the same geometry, insertions and tints
as its static level up to permutation. The number of triangles cannot
increase while receding. No camera movement rewrites a vertex,
index, instance matrix or tint. A return to a given distance selects
the same phase without reference to prior frames.

# Cost

Beyond preparing static selections, count and scatter each level's
slots and copy one complete wood index. Ranking a disappearing path
can walk up to the tree depth. For L thresholds the count tables
contain (L + 1)(S + 1) + LS + 1 unsigned 32-bit entries. An update
scans at most L thresholds and L + 1 crowns without allocating new
buffers. At most four opaque draws cover stem, branches and up to
two disjoint sets of blades in a colour pass. With an optional
[flower layer](tree-bloom.md), allow two additional draws and one
more prefix table per flowering band. Preparing dormant
buffers moves their upload to the loading frame.

# Failure modes

A fast camera can skip many steps. One unusually large shoot or
many equal ranks can dominate one step. Discrete changes remain
visible and small camera oscillations can reverse a step. Changing
several overlapping shoots at different times can change the same
pixel repeatedly. The distance ignores view angle and tree scale.
A second camera needs its own selection before rendering. Loading
requires the tree to be admitted to the render list. It provides
no guarantee after resource disposal or context loss.

# Alternatives

Static Three.js hysteresis[^three] uses fewer draws. Matched margins
in Bevy[^bevy] and [screen masks](grove-ranks.md) can spread the
replacement more evenly across pixels. They can require both
representations during a transition.

# Oracle

Run `node --test assets/procedural/trees/web/tree-transition*.test.mjs`.
Reconstruct the original tube ranges, compare every active prefix
with the static slot records and verify the paths at every step.
The [review](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md)
records the D-1265 moving-camera comparison and D-1266 transfer
measurements. The [browser checks](https://github.com/smichea/osage/blob/main/tools/asset-studio/trees/measure-transition.mjs)
redraw both states at each eye.

# Reuse

Call `arborTransition(axes, base, bands, distantBlade, steps)` on a
fresh tree, or `treeTransition(species, seed, bands, history, year, steps)`
for the five sample species. Add `view.group` to the scene and call
`view.update(camera)` before rendering. Use `view.setDistance(metres)`
for an explicit effective distance. Both return the phase. To preload
the inactive levels, wrap one synchronous render after selection in
`view.prepare(() => renderer.render(scene, camera))`. Dispose shared
resources together. For [export](tree-export.md) generate a matching
[static level](tree-level.md) with the same band and history.

[^three]: Three.js r187 LOD distance divided by zoom.
[^indexed]: Three.js r187 indexed buffer renderer, zero instance count.
[^bevy]: Bevy 0.20.1 visibility range margins.
