---
type: Algorithm
title: Dressed walker shadow volumes
description: Fit municipal shadow radii to a dressed rig while preserving the original bone and collision data.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, animation]
sources:
  - id: reference
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js
    title: Three.js skinned mesh reference
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:05:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [direct shadow](recovery-sun.md) uses collision radii on the
animated joints. The head joint lies below the crown and several
limb widths disagree with the dressed mesh[^reference].

# Idea

Fit the projected outlines offline. Retain the same 15 segments and
copy their presentation dimensions into the municipal receiver texture.

# Method

Look along the light direction. Sample one walk at eight phases.
For every pixel centre store its distance to each projected line
segment. Evaluate a candidate as the union of the pixels within
each radius. Average intersection over union with the rendered
mesh across the eight views. Compare common scales 0.90 to 1.10
in 0.05 steps. Then start at the physical radii and sweep one
radius at a time in joint order, tying left and right limbs.
Try multiples of 5 mm within 30 mm of each stored float, keeping
strict improvements. Repeat the sweep once. Compare the original
head endpoint with its extrapolation by one neck-to-head vector.

At paint time copy the active rows. Extend the
head endpoint and use 115, 145, 125, 70, 35, 30, 90, 50 and 55 mm
for pelvis, torso, head, upper arm, forearm, hand, thigh, calf
and foot respectively on body 0. D-805 uses 125, 125, 120, 40,
35, 35, 90, 60 and 48 mm on body 1. The last radius retains
the original foot size. Read each selected rig's body index
while copying its pose into the assigned row. Apply the fit
only to active rows.

## Camera coverage

D-806 retains local camera distance for ranking and transforms the
1.25 m sphere centred 0.95 m above each root by the route group's
world matrix. Its radius scales by the largest axis scale. Use the
actual municipal camera planes, including independent camera yaw.
On a miss, run the [street sweep](passy-sun.md#offscreen-selection)
opposite the normalized world sun. Municipal receivers discard
fragments farther than six metres from the pelvis, so cap the sweep
at six metres plus the sphere radius. This assumes the pelvis lies
inside the sphere. The bridge and shops can have different floor
heights. No common ground elevation is required.

Add 35² to the squared distance for a swept candidate. Only the
highest ranked sixteen rigs supply bone poses. The [camera comparison](../oracles/passy-walker-sun.md#camera-coverage)
uses two slots to compare with the sphere test alone.

## Crowd storage

D-807 uses the detailed route's [stable texture rows](passy-sun.md#stable-joint-rows)
in the municipal renderer. Assign rows after choosing the winners.
A change of distance order preserves row ownership while both
actors remain selected. Refit the copied pose before comparing
with the last texture contents. Use a distinct material cache key
for the uniform control and the texture shader. The municipal path
keeps the six metre cutoff and does not inject the detailed route's
traffic shader. The avenue already applies car shadows separately.

# Invariants

Never mutate the sampled pose, physical skeleton or shoe contacts.
The active count excludes stale texels past the final selected row. The bridge and Passy
receivers share the same world coordinates.

# Cost

One world sphere transform per nearby rig and up to six additional
plane clips for each sphere outside the frustum. Per active rig overwrite 15 radius values and three coordinates.
One shared RGBA32F sampler, sixteen vec4 bounds and a count replace
the 60 uniform vectors of the previous pair. The staging array
and the texture source each take 7,680 bytes. Worst case a fragment
tests 240 segments after sixteen bounds. No extra scene draws. The offline
search stores 15 float distances per pixel per training view.

# Failure modes

Both catalogue bodies and all five hair meshes were tested at
one light direction. Coarse meshes and different lights may need
a different fit.
Sequential fitting depends on parameter order. A segment capsule
cannot represent individual fingers or cloth folds.

# Alternatives

A moving depth pass resolves the mesh at the cost of drawing it
again. A common scale keeps the proportions of the collision rig.

# Oracle

The [dressed walker comparison](../oracles/passy-walker-sun.md)
reserves three groups of poses for validation. The [district
comparison](../oracles/passy-walker-sun.md#district-motion) checks
both body indices, motion and removal. The [crowd check](../oracles/passy-walker-sun.md#municipal-crowd)
compares all sixteen rows with individual casts.

# Reuse

Recalibrate after changing bones or clothing. Keep held-out
directions and speeds separate from the fit.

[^reference]: [Three.js SkinnedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js).
