---
type: Algorithm
title: Foot axis support on the Passy avenue
description: Resolve a grounded ray miss against a horizontal contact triangle without expanding its boundary.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, geometry]
sources:
  - id: stance
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy-stance.js
    title: Projected shoe support at Passy
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:44:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

D-652 lost support twice while tracking an otherwise clear route.
The vertical ray missed a horizontal triangle within 0.1 micrometre
of its edge. Rapier reported a grounded capsule in both cases.

# Idea

Use the [stance test](passy-stance.md)[^stance] on the actual
contact geometry after a missed ray. A grounded capsule can
straddle a hole, so it cannot certify the axis by itself.

# Method

On the tapered visit require a walkable contact with the avenue.
Read that collider's float32 vertices and indices. For a horizontal
triangle within one skin of the feet, require a witness within
1 mm of the plane. Compute the three signed horizontal edge
determinants relative to the foot axis in double precision.
Accept either common sign including zero if the area is nonzero.
Return the same collider, an upward plane normal and the vertical
distance. For the post-move support query use the original material
and signed clearance.

D-667 also checks a missing start ray when a grounded partial
stride hits the avenue. This permits the existing tangent retry
after all contact witnesses pass. Keep the end ray and both
capsule casts. On reverse input 18376 in the 4–1 trial the
unresolved start prevented any horizontal progress.

# Invariants

Keep the axis fixed. The geometric query alone never moves the
body. A retry must pass the controller's usual obstruction tests.
A normal ray hit takes precedence. The separate kerb lip rule
still requires its own finite-shape contact.

# Cost

No triangle reads on ray hits. On a grounded miss, copying and
scanning the mesh costs linear time and space in its size per
eligible contact. The two observed misses give no frame-time bound.

# Failure modes

The vertices must be in world coordinates. This is specific to
the untransformed static meshes in the visit. Inclines, large
separations and contacts without a walkable witness are excluded.

# Alternatives

Four displaced rays each found the avenue at both failures.
They could also cross a narrow gap. D-655 uses zero edge tolerance.

# Oracle

Run `node visit/route/check-passy-reset.mjs "$MANIFEST" --terminals`
from `worlds/ville-paris` with the D-643 terminal visit. Check
the two original contact positions exactly and reject a 20 mm slot
under a grounded capsule. Repeat the [ordered tour](../modules/paris-city-walk.md).

With `--island` on D-660, the D-667 avenue reset progressed
66.60 mm in free space and 21.77 mm with the test wall.

# Reuse

Keep the [street prediction](../modules/paris-street-prediction.md)
and local controller checks separate. Each uses its own path.

[^stance]: The stance solver samples shoes on the authored mesh.
