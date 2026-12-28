---
type: Algorithm
title: Cygnes lantern shadows
description: Approximate moving shadows on island stone with finite segments and animated capsules.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-lanterns.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: shadow
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 shadow passes
  - id: ray
    resource: https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js
    title: Three.js r187 ray distance
generated: { by: "OpenAI/Codex", at: "2026-12-18T00:57:57Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker on the island stairs should interrupt each parapet lamp
independently. A body behind a lamp must leave its light intact.

# Idea

Reuse the [sun capsules](recovery-sun.md) after foot fitting. Bound
the light path at both ends, extending the ray distance query[^ray]
to a segment between stone and glass.

# Method

Use the local pose when available. Otherwise take the two nearest
visible fitted district rigs within 12 m of the camera, including
passers. For each lamp in range, skip a pelvis farther than 2.5 m
from the light path. Reject limbs wholly outside its axial extent.

Project a limb onto the plane perpendicular to the light direction.
Find its closest projected point to the origin and clamp the depth to
the light path. Project that point on the path back onto the finite
limb to handle endpoint minima. Subtract the capsule radius. Smooth
the signed gap over a half-width of 12 mm plus 120 mm times the
receiver-to-blocker distance divided by the remaining distance
(floor 100 mm, extra width capped at 240 mm). Take the minimum
visibility across all limbs and stop at zero.

# Invariants

Only the corresponding direct lamp term changes on steps and walls.
Clear the count when no eligible rig remains or night ends.

# Cost

Up to 60 vec4 uniforms for two poses and 4 × 30 limb tests per
stone fragment before rejection. No shadow texture or extra draw.

# Failure modes

Capsules omit clothing detail. The edge width approximates a soft
source. Selection can change abruptly near the distance limit.
Walls do not block the lamps and grass receives no moving shadow.

# Alternatives

A cube shadow map[^shadow] captures mesh contours at the cost of
six face views per point source. D-412 targets draw count. Fragment
time and silhouette accuracy against that baseline remain unmeasured.

# Oracle

[Finite distances and rendered comparisons](../oracles/grenelle-route-geometry.md#parapet-lantern-shadows)
cover endpoint rejection, paired poses and night presets.

# Reuse

Keep the fifteen world-space capsules per pose and the pelvis index
consistent with the sun pass. Recheck the rejection radius for new rigs.

[^ray]: Three.js [Ray.distanceSqToSegment](https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js).
[^shadow]: Three.js [WebGLShadowMap](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
