---
type: Algorithm
title: Contact shadows for a fallen pedestrian
description: Project low capsules into the existing instanced pedestrian shadow draw.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/recovery-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [physics, rendering, animation]
sources:
  - id: planes
    title: Three.js manual on shadows
    resource: https://threejs.org/manual/pages/shadows.html
generated: { by: "OpenAI/Codex", at: "2026-12-17T09:53:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single standing footprint misses the shoulders and hands of a prone
actor. Removing it at impact loses the visual cue for contact.

# Idea

The Three.js example[^planes] places a soft plane below each bouncing
object. Extend the existing two-band ellipse to the horizontal extent
of each low capsule. Reuse the passers' instance buffer.

# Method

Use the same held or current detail as the displayed skeleton. Subtract
the grid height under the actor from the capsule bottom. Reject gaps
below −120 mm or at least 240 mm. Shrink the ellipse smoothly from full
size at 15 mm to zero at 240 mm. Its short radius is 1.65 times the
capsule radius plus 45 mm. Add the projected half segment to the long
radius and align it with the horizontal projection of the capsule axis.
Place it 6 mm above the grid height.
Use black with the existing radial alpha falloff and no fog so the
shared overlay can only darken a shaded receiver.

# Invariants

Root-only updates without held detail add no instances. The 35 m range,
128-instance shared limit and walker shadow switch still apply.

# Cost

Up to 15 transforms per detailed passer in the same instanced draw.
The CPU replay does not estimate GPU time.

# Failure modes

The live grid supplies one height for all limbs. Steps and slopes can
hide or detach the ellipses. Overlap darkens dense clusters. Earlier
actors can exhaust the buffer. Capsules can diverge from corrected skin.

# Alternatives

A dynamic sun shadow map needs moving casters and a refresh. The
contact cue also works under the diffuse day preset.

# Oracle

[Grenelle recovery replay](../oracles/pedestrian-impact.md#bridge-contact-shadows)
compares the same image with and without the instanced draw.

# Reuse

Call recoveryShadows with the actor ground height and a placement callback
from the [district renderer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js).

[^planes]: [Three.js shadows](https://threejs.org/manual/pages/shadows.html).
