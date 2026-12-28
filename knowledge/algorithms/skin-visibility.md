---
type: Algorithm
title: Per-actor visibility for a walking crowd
description: Skip whole animated poses outside the observer’s view or fully behind a known solid wall.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-visibility.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, animation, browser, performance]
sources:
  - id: tree
    title: Hierarchical visibility culling with occlusion trees
    resource: https://www.cs.purdue.edu/cgvlab/popescu/Visibility/Additional%20References/Bittners%201998.pdf#page=2
  - id: intel
    title: Masked Software Occlusion Culling
    resource: https://github.com/GameTechDev/MaskedOcclusionCulling
  - id: godot
    title: Godot occlusion culling
    resource: https://docs.godotengine.org/en/stable/tutorials/3d/occlusion_culling.html
  - id: frustum
    title: Three.js Frustum
    resource: https://threejs.org/docs/pages/Frustum.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:19:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A frustum test[^frustum] on a batch can keep hundreds of invisible
actors. Some behind the camera even qualify for a near mesh. Removing
an actor from the pose list discards its detail history.

# Idea

Test each body against the camera and a small set of opaque rectangles.
A single rectangle can prove that a whole bounding sphere is in its
shadow volume[^tree]. Keep marginal cases. Apply the result only to
this camera's colour pass.

# Method

Prepare the perspective frustum from the current view and projection.
For each wall wholly between the near and far planes, orient its plane
away from the eye. Build four inward planes through the eye and each
edge. Skip walls within 1 cm of the eye plane or either depth limit.

[SkinCrowd](skin-crowd.md) chooses the mesh or sheet threshold as
usual. For a mesh, centre a sphere at the middle of the vertical
extent on the root axis. Include the farthest corner of the combined
full and reduced key bounds. An upright turn preserves that distance.
For a [sheet](skin-impostors.md), include the full square and the
offset of its centre, even for trimmed cells.

Surface reconstruction may move a fragment along its ray. At horizontal
eye distance H, centre distance D and plane radius R, the absolute
change in distance is bounded by the maximum absolute captured depth
offset times (D + R) / H. A vertical view already takes a mesh.
Increase the radius by that reach for the frustum and the wall plane.
The four edge planes pass through the eye, so the projected footprint
needs only the undisplaced sphere. Pad by 1 cm and a pixel evaluated
at the farthest distance. Keep a touching sphere. Withhold an actor
only outside a frustum plane or completely beyond one wall and inside
all four of its edge planes.

# Invariants

Supply two-sided, opaque, depth-writing rectangles guaranteed solid in
this pass. Keep camera, material coverage, geometry and clipping
consistent. Never estimate an occluder by enclosing a building.
A hidden mesh keeps its size threshold and releases any optional
upgrade. The caller supplies the latest phase on reappearance. Selection,
physics, network state and a character’s knowledge are independent.

# Cost

For N poses and W rectangles, preparation costs O(W), classification
at most O(N(1 + W)), and additional storage O(W). No extra image
buffer, readback or per-pose GPU query. Early returns depend on order.

# Failure modes

A door, transparency, clipped surface or moved wall can expose a false
rejection if the caller keeps stale rectangles. Rebuild or remove them.
The margin assumes local coordinates in metres and the full viewport.
Test each camera separately. A shadow pass can need actors the eye
cannot see. This method misses occlusion spanning multiple walls.

# Alternatives

A software depth buffer[^intel] can combine many occluders, at the
cost of rasterization and queries. Godot[^godot] uses a low-resolution
buffer. With no trustworthy occluders use the camera test alone.

# Oracle

The [walking crowd](../oracles/walking-crowd.md#street-visibility-20-december-2026)
checks full images with and without filtering, a selected walker's
return, reverse views and clipping, then measures control timing.

# Reuse

Prepare one `CrowdVisibility(walls)` per observer. Each `OpaqueWall`
spans (ax, az) to (bx, bz) and bottom to top in world coordinates.
Pass it after the optional mesh quota in `SkinCrowd.present`. Omit
walls for frustum tests alone. Always submit the full pose list.

[^tree]: [Hierarchical visibility culling with occlusion trees](https://www.cs.purdue.edu/cgvlab/popescu/Visibility/Additional%20References/Bittners%201998.pdf#page=2).
[^intel]: [Masked Software Occlusion Culling](https://github.com/GameTechDev/MaskedOcclusionCulling).
[^godot]: [Godot occlusion culling](https://docs.godotengine.org/en/stable/tutorials/3d/occlusion_culling.html).
[^frustum]: [Three.js Frustum](https://threejs.org/docs/pages/Frustum.html).
