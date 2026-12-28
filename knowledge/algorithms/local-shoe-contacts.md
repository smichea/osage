---
type: Algorithm
title: Local shoe contact shadows
description: Project two animated foot links onto the measured walking surface and reuse the stair solver on treads.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, animation]
sources:
  - id: planes
    title: Three.js manual on shadows
    resource: https://threejs.org/manual/pages/shadows.html
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:23:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Sun receivers cover only some walking surfaces. At the Passy
shop the local walker's shoes have no contact cue.

# Idea

Project each low shoe onto a soft plane[^planes]. Use the
[low segment method](recovery-shadows.md) with the foot links
already available for the sun projection.

# Method

Read the ankle and ball of each foot after animation and leg
placement. Centre the ellipse halfway between them in plan view.
Align its long axis with the segment. Start with a radius of
115 mm and add half the projected length on the long axis.
Measure the lower joint from the controller support plane.
Shrink both radii with a reversed smoothstep from 70 to 220 mm.
Raise the plane 8 mm to avoid depth conflicts.

On the [island stairs](cygnes-legs.md) use the solver's low
shoe samples and fit each contact within its own tread.

## Municipal paving

D-731 reuses the ankle-to-ball ellipse on the [live courtyard
page](paris-city-courtyard.md). The municipal player rows bypass
the regional ellipse batch on ordinary ground. Select the nearest
two visible remote roots within 35 m of the eye in the visit frame.
Read the four joints of each animated rig in projected world space
and clear all unused slots every frame. Only the paving material
evaluates the links. Compute height above the actual shaded point,
reject penetration over 4 cm and fade above 7 cm to zero at 22 cm.
The strongest contact reduces linear radiance by up to 32 percent.
No horizontal plane is added in this variant.

# Invariants

Clear the instance count before camera visibility checks. A hidden
actor leaves no shadow. Skip flat contacts without a measured floor.
Local and regional draws share their implementation and own
separate buffers.

# Cost

At most one draw and two 48-triangle ellipses. No additional bone
walk or physics ray. Release the batch when the visit ends.
The municipal path instead updates eight joint positions at most
and supplies 128 uniform bytes. Up to four ellipse evaluations
per paving fragment add no geometry, draw or texture.

# Failure modes

A horizontal plane can clip a slope or extend beyond a kerb.
Joint height approximates sole clearance. These shadows lack
direction and cannot replace sunlight.

# Alternatives

A single standing ellipse loses the gap between the shoes.
A shadow map needs a caster pass and compatible receivers.

# Oracle

Run the [moving actor test](paris-passage-skin.md#oracle) for the
municipal path. At three stations compare the actual paving alone
from above with the same links cleared and raised one metre. Check
the links against bone positions within 1 mm and reject any darkened
pixel farther than 26 cm from all four joints. The passage light
unit test checks selection, projection and slot clearing.

[Compare the three fixed poses](../oracles/grenelle-route-geometry.md#local-shoe-contact).

# Reuse

Keep the link order synchronized with animatedSun. For another
rig measure the joint heights before choosing the fade interval.

[^planes]: [Three.js shadows](https://threejs.org/manual/pages/shadows.html).
