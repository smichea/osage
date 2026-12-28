---
type: Algorithm
title: Seated skin contact during a back rise
description: Fit the pelvis and lower legs to the road while preserving mapped joint transforms.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/recovery-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [animation, recovery, contact, skinning]
sources:
  - id: mesh
    title: Three.js SkinnedMesh
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js
  - id: palette
    title: Three.js Skeleton
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js
generated: { by: "OpenAI/Codex", at: "2026-12-18T07:05:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [replicated pelvis](road-display-pose.md) can rest on the road
while the rendered body visibly floats. The calf and heel can also
intersect the road before the lift begins. Translating the actor
would move the hands and feet away from their targets.

# Idea

Linear blend skinning [^mesh] makes a vertex move by its pelvis
weight times a change in the pelvis matrix translation. Use a
private copy of the pelvis inverse bind to change this contribution.

# Method

Use the complete packet, including a held pair, in mode 3 before
tick 66. Infer the floor from the lowest capsule. Target the height
of the lower pelvis cap surface. For vertices with pelvis weight
above 0.25, divide the vertical distance above the target by that
weight. Use the smallest quotient, clamped to 10 mm of lift and
50 mm of drop. Fade the correction with two complementary smoothsteps
over 5–220 mm of pelvis clearance and ticks 48–66.

For each calf, sum the weights of that bone and all its descendants
so that the ankle and toes receive the same translation. Apply the
same quotient with a 0.25 threshold and a maximum lift of 35 mm.
Never lower a leg. In free mode require a full face-up pose near a
known floor and use the same facing and height fade as the elbows.
In the back rise fade the limit over ticks 8–24.

For attached meshes without position morphs, cache homogeneous
[weighted joint coordinates](skinned-sole-clearance.md). Only the Y
row of each current bone matrix is needed. Otherwise read the
skinned vertex from Three.js. Convert world vertical displacement
to each affected bone frame with its inverse world matrix. Premultiply
the original inverse bind by this translation. Combine all active
regions in a single private array per skeleton. Replace the
instance's inverse bind array for the draw only [^palette].

# Invariants

All mapped joint transforms, the shared bind data and the server
packet remain unchanged. Restore the original array before the
next application, including after a held packet.

# Cost

One scan of skin weights per region at first contact. Storage and per-frame work
are linear in the number of retained vertex influences. The correction
requires a world matrix update during detailed contact.

# Failure modes

The proxy excludes lightly weighted vertices and assumes that bone
bindings stay fixed across detail levels. A large difference from
the capsule can distort the pelvis surface. A capped correction can
leave a gap. Clipping can persist outside the contact window or on
uneven ground. Translating the calf skin can stretch the knee surface.

# Alternatives

Moving the pelvis joint changes replicated landmarks. Sampling every
coordinate of every selected vertex through Three.js is more costly
on the measured meshes.

# Oracle

See the [seated contact replay](../oracles/pedestrian-impact.md#visible-seated-contact).

# Reuse

Check the weights, common bind pose, floor reference and transition
out of contact before applying this to another character.

[^mesh]: [Three.js SkinnedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js).
[^palette]: [Three.js Skeleton](https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js).
