---
type: Algorithm
title: Opaque strips for tree shadows
description: Replace a covered stand's alpha-tested casters with bounded depth geometry built from the actual tree atlas.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/impostor/silhouette.rs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, rendering, shadows, coverage]
sources:
  - id: views
    title: Osage tree atlas and coverage
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/tree-cards.md
  - id: ranks
    title: Osage comparison of ordered and stratified masks
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/grove-ranks.md
  - id: visibility
    title: Bevy 0.20.1 camera visibility classes
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/mod.rs
  - id: lighting
    title: Bevy 0.20.1 light culling
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_light/src/lib.rs
generated: { by: "OpenAI/Codex", at: "2027-01-02T06:54:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A grazing sun can look through many overlapping tree cards in each
shadow cascade. Reading alpha on each fragment can dominate a frame on
an integrated GPU. Removing a caster when a different mesh supplies
its camera colour makes the shadow disappear.

# Idea

Keep the [tree cards](tree-cards.md) for colour. Derive a small set of
opaque rectangles for depth from the same filtered views.[^views] Keep
them for the lifetime of the stand, including during [directional
refinement](wood-standins.md).

# Method

1. Divide the position and index budget of one covered `Woods` by
   its placement count, three card planes and 72 bytes per strip.
   Cap the result at 32 strips per plane.
2. On each 256-square alpha image try square grids with 64, 32, 16
   and 8 cells on a side, in order. Sum coverage per cell. Round the
   total coverage in cell units to the nearest integer. Keep that
   many cells with the largest sums. At fixed area this minimises
   squared error against the alpha image. An exchange with any lower
   sum cannot decrease that error. Break equal scores by a dispersed
   Bayer rank to avoid filling a band in scan order.[^ranks]
3. Find maximal horizontal runs of occupied cells. Merge identical
   intervals on consecutive rows. Retry at the next size if too many
   remain. If any view cannot be represented or rounds to zero area,
   retain the stand's original alpha-tested casters.
4. Place each rectangle in its variant's original card plane, with
   its foot, horizontal offset and tree transform. Reuse the group of
   original placement indices. A two-sided opaque material needs only
   positions and indices for this pass.
5. Exclude these meshes from the camera list before visibility checks
   and leave their inherited visibility intact for the sun.[^visibility][^lighting]
   Exclude the camera cards from casting only when a separate caster
   exists or the caller requested no shadows.

# Invariants

Occupied strips do not overlap within a plane. Their area differs
from the integrated alpha by at most half a grid cell. The count
and storage bounds apply per stand, independent of the number of
spatial batches. The depth hierarchy never retires a camera card.

# Cost

Sorting operates on at most 4096 cells per view per grid. Each strip
adds four positions and six 32-bit indices. GPU alignment, temporary
vectors, meshes, draw calls and the original atlas cost extra. Bound
them separately when choosing stand sizes. More triangles can cost
more than sampled alpha for a sparse stand or a high sun.

# Failure modes

Equal aggregate area leaves local gaps, thin trunks and contact
unconstrained. A coarse grid can disconnect a branch. Aligned equal
scores can still repeat. A changed atlas or placement needs a rebuild.
The proxy approximates the planted trees. If captured and planted
geometry differ, precise received depths cannot align the casters.

# Alternatives

The original alpha test preserves local contours more closely. Full
geometry can serve as a reference on a smaller stand. Clipping empty
card margins reduces fragments but retains alpha cost inside the card.

# Oracle

Run the `impostor::silhouette` and `impostor::stands` tests. Check
filtered area, equal coverage across quadrants, holes, variants,
limits and camera exclusion. Compare shadowed, alpha-reference and
unshadowed runs with matching sun, eye, replay and camera hashes.
Inspect the road separately from the canopy at noon and at low sun.
Time a full moving lap and check loading, input and frame pacing
before selecting a tier.

# Reuse

Set `WoodShadowBudget` before planting covered woods with shadow
casting. No other scatter, clothing, terrain or light is affected.

[^views]: [Tree cards](tree-cards.md).
[^ranks]: [Ordered and stratified coverage](grove-ranks.md).
[^visibility]: [Bevy camera visibility](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/mod.rs).
[^lighting]: [Bevy light culling](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_light/src/lib.rs).
