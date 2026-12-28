---
type: Algorithm
title: Replacing colour geometry under a fixed shadow
description: Several lower-detail draws can share a reserved shadow layer while their original meshes continue to cast.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/shadow-replacement.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lod, shadows]
sources:
  - id: layers
    resource: https://threejs.org/docs/pages/Layers.html
    title: Three.js Layers
  - id: shadow
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js
    title: Three.js r187 WebGL shadow selection
  - id: test
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/shadow-replacement.test.mjs
    title: Shadow replacement lifetime tests
generated: { by: "OpenAI/Codex", at: "2026-12-22T04:51:05Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A cheaper mesh in the colour pass can change an object's shadow.
Saving the light's mask per object makes the result depend on the
order in which objects return to full detail.

# Idea

Use the original mesh for the shadow and a local child for the
ordinary camera and reflections. Count active replacements per
fixed shadow camera. Reserve one layer[^layers] for the originals.

# Method

Before attachment, check the source, child, reserved bit, view
and caster selection. Three r187 selects the view's mask while the
shadow mask has no non-default bits[^shadow]. Require the masks
to agree in that case, even when joining an active group.

Remember the source mask. Put the child on it with the original
draw order and enable receiving shadows. Enable the reserved
layer on the light and move the source to that layer alone. On
withdrawal restore the source and detach the child. The last
withdrawal disables the bit only if the first activation added it.
Restore ownership before Three dispatches removal events. Mark
the handle closed before final withdrawal. If an addition listener
throws, withdraw before propagating the failure.
Observe external detachment during the active interval so a
declined installation also restores the original mask. Close
the replacement handle before reusing or disposing the child.
If an earlier removal listener throws after detachment, it
can prevent the normal restoration callback. Check the parent
on the next activation. Restore the original and decline that
request if the child has gone. This recovery requires another
call to the handle.

# Invariants

One owner per source. Only one reserved bit per camera. Leave
unrelated light mask edits intact. Repeated activation, withdrawal
and disposal are safe. Disposal releases the private child once.
Keep the source and the shared shadow map alive independently.

# Cost

Constant work per transition and one small record per active
shadow camera. No per-frame traversal, draw or map update added.
The original caster remains resident.

# Failure modes

Use one fixed non-variance shadow camera. Variance shadows can also
draw receivers[^shadow]. All views must exclude the reserved bit
and use compatible masks while active. Withdraw before changing
view masks, the shadow camera or the light. The helper cannot
detect an unrelated object using the same bit. An incompatible
activation leaves the full geometry in place.

# Alternatives

A second scene of casters can provide independent transforms but
requires synchronisation and lifetime management. A single mask
snapshot suffices only when one batch owns the whole light.

# Oracle

During a coarse-to-fine switch check both ordinary cameras
and the shadow caster after every ownership change, including
a refused activation. Use a shared view mask and sources visible
only in the direct or reflected camera. Require one colour mesh
in each originally eligible view and just the original caster.

Run `node --test crates/osage-hologram/web/shadow-replacement.test.mjs`[^test].
Check both removal orders, unsigned layer 31, existing and foreign
bits, independent lights, rejection, repeated withdrawal during
removal, throwing parent and child listeners and disposal. Compare colour,
reflection and shadow draws with the [foliage test](foliage-views.md).

# Reuse

Call `shadowReplacement(source, child, {view, shadowCamera, layer, release})`
on a detached, non-casting child in the same frame as the source.
Use `active(true)` after enabling the full caster and
`active(false)` when leaving the mode. Call `dispose()` on removal.

[^layers]: [Three.js Layers](https://threejs.org/docs/pages/Layers.html).
[^shadow]: [r187 WebGL shadow selection](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
[^test]: [Lifetime and mask tests](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/shadow-replacement.test.mjs).
