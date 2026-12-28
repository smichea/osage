---
type: Algorithm
title: Cygnes moving tree detail
description: Replace nearby solid island crowns with a single batch of detailed tree instances.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: lod
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js
    title: Three.js r187 LOD
  - id: batch
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js
    title: Three.js r187 InstancedMesh
generated: { by: "OpenAI/Codex", at: "2026-12-17T00:26:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Beyond the eight detailed access trees, solid crowns dominate eye-level views on the 700 m path.

# Idea

Use separate entry and exit distances[^lod] and share the bank tree in one instanced mesh[^batch]. Keep both meshes during the handover and remove a proxy from the active clone once the detailed mesh covers every screen cell.

# Method

Read the 110 blocks of 92 triangles after the ground and wall prefix. Intersect opposite trunk diameters in plan, then fit the detailed model between the trunk base and crown tip. Rotate successive trees by 2.4 radians. Replace the solid ranges in the low sun clone with [crossed cards](cygnes-cards.md). Transform the camera into island parent coordinates. Enter within 20 m and exit at 22 m. Keep at most eight, nearest first in overflow.

Use a [stratified screen mask](grove-ranks.md) in the main and mirror views. Round four times the distance inside the 20 m threshold to an integer coverage from zero to sixteen. Use complementary discard tests on the two visible meshes. A byte attribute on proxy vertices selects a uniform entry. The detailed batch uses instance ID plus one. Slot zero keeps unrelated ground, walls and distant trees intact.

When membership or complete coverage changes, pack the remaining indices in original order, update proxy slots, write selected transforms and refresh instance bounds. Intermediate coverage changes update uniforms. Invalidate the river reflection on changes. Use [fixed sun casters](cygnes-casters.md) for shadows. Clear the selection when leaving low sun. Dispose of both batches and the cloned resources while keeping source geometry and materials intact.

# Invariants

Retain the first eight detailed trees. Keep the cap and walls, original source indices, all collision data and all published resources unchanged.

# Cost

110 squared distances per active frame. A layout change copies at most 1,980 card indices and uploads at most eight transforms plus 21,865 slot bytes. One additional main draw, at most 161,144 extra triangles if every active proxy remains. An isolated monotonic approach triggers sixteen coverage changes for the reflection and no shadow refreshes. Membership changes can also invalidate the reflection.

# Failure modes

Stippling can expose both silhouettes, especially midway through the transition. The detailed shadow can disagree with the visible proxy. Sparse crowns, repeated shapes and the fixed shadow extent remain limitations. The extraction assumes the pinned untransformed mesh and its trunk ordering.

# Alternatives

Keeping the solid crowns avoids texture generation but obscures sky gaps. Full static replacement would submit more than two million additional triangles.

# Oracle

The [moving grove trial](../oracles/grenelle-route-geometry.md#moving-grove-trial-2026-12-17) compares four camera positions and verifies all 110 roots. The [transition trial](../oracles/grenelle-route-geometry.md#grove-transition-trial-2026-12-17) compares moving views, mask levels and shadow refreshes.

# Reuse

Only the [access kit](../modules/grenelle-cygnes-access.md) activates this treatment. Use authored transforms for other meshes.

[^lod]: Three.js [LOD](https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js).
[^batch]: Three.js [InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js).
