---
type: Algorithm
title: Solar contact on a visible ground surface
description: Limit the extra directional shadow to visible surface samples near a finite segment toward one sun.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/solar_contact.wesl
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, lighting, shadows, materials]
sources:
  - id: material
    title: Osage ground material and view selection
    resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/ground.rs
  - id: depths
    title: Bevy 0.20.1 dual depth comparison
    resource: https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/ssr/raymarch.wesl#L260-L318
  - id: multiplier
    title: Bevy 0.20.1 directional light evaluation
    resource: https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/render/pbr_functions.wesl#L583-L619
  - id: distance
    title: Three r187 distance from a visible position to a reflection ray
    resource: https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/shaders/SSRShader.js#L202-L229
generated: { by: "OpenAI/Codex", at: "2026-12-26T19:04:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Short shadows can disappear between the texels of a cascaded shadow
map. A camera depth image helps locate a nearby blocker. It gives
only the first visible surface. Extruding every surface by a constant
distance along the view can darken ground beyond the actual object,
including the empty space below an object held above the ground.

# Idea

First find a plausible depth crossing[^depths]. Then reconstruct
the point seen by the camera at the nearest texel centre. Check its
distance to the solar ray[^distance], its height above the receiver
and its position along the finite segment. Stop at this candidate
even if the extra checks reject it. A later sample can see the same
face from farther behind it.

# Method

For a perspective view with reversed depth, reconstruct the receiver
P in view space from fragment coordinates and depth. Project the end
of a segment of length L along the unit light direction D. Skip a
segment reaching the near plane or shorter than one projected pixel.
Use the smaller of the requested step count, 16 and the integer part
of the projected length in pixels. Divide the projected displacement
and change in raw depth by that count.

At step i starting from zero use fraction max(0.25, i + jitter)
of a step from the start. Jitter is interleaved gradient noise at
the pixel and frame. End the search at the last position where
bilinear filtering fits within the view. Account for the viewport
origin when converting texel centres to projection coordinates.

Let p be the ray depth, a the nearest depth and b the bilinear
depth. Reject a sample unless min(a,b) exceeds 1.000002 p. With
near distance n and thickness T, require penetration
g = n (1/p − 1/max(a,b)) below T. Continue until the first such
sample or the end of the search.

Reconstruct Q at the centre of the texel that supplied a. Let
t = (Q − P) · D. Require 0 < t ≤ L and height above the geometric
tangent plane greater than 0.1 mm. Use three pixel heights at Q
as a radius, clamped to [0.6 T, T]. Reject a lateral distance
‖Q − P − t D‖ greater than the radius. A rejection terminates
with visibility one. On acceptance return clamp(2 g/T − 1, 0, 1).
Multiply the existing directional shadow factor by this value[^multiplier].

# Invariants

Only explicitly selected [ground materials](../techniques/ground-variation.md)
use the extra test[^material]. It needs a forward perspective view,
a depth prepass, one sample per pixel, camera contacts and exactly
one shadow-mapped directional light with native contacts off. The
[shadow plugin](../techniques/sun-shadows.md) sets up the camera
on T3 and T4 raster paths. An external camera with its own
`ContactShadows` component can also opt in. Removing the component under load
removes the material test. The algorithm leaves ambient light, local
lights, reflections, the shadow maps and simulation unchanged.

# Cost

One material specialization flag. No new texture or uniform.
Up to 16 point loads and 16 filtered depth samples per enrolled
fragment. The filtered lookup can cost four loads on a manual
filtering path. The factor runs before the cascade lookup, so a
shadowed surface can still incur this work. Physical GPU cost
remains unmeasured.

# Failure modes

The depth image misses hidden and off-screen surfaces. An early
rejection can discard a valid blocker farther along the segment.
Slopes, interpolated normals, depth discontinuities and scrolling
through the noise pattern can change the result. The finite radius
is a confidence test. A point close to the ray does not prove a
geometric intersection. The length bounds the projection along
the ray. A point displaced laterally can be farther from the
receiver than that length.

# Alternatives

The [source comparison](https://github.com/smichea/osage/blob/main/research/20-rendering-software.md#solar-self-shadowing-on-shallow-ground)
covers a local depth gradient and a normal offset. The strongest
measured control was Bevy with a quarter-step minimum. The
comparison used the same depth ceiling, ray length and sample budget.

# Oracle

Run `cargo test -p osage-render --lib ground::`. With a software
Vulkan driver, run `cargo test -p osage-render --test ground_sun -- --ignored`.
The [box comparison](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#finite-solar-contacts-on-forward-ground)
counts contacts, clear rays, loss of plausible positions, motion
and the empty floor separately. One of four views fell short of
the 90% retention target for strong plausible positions.

# Reuse

Use `Ground::asphalt().with_solar_contacts()` or opt in on another
ground preset. Keep the per-light contact flag at its default.
Ordinary materials keep their original response. Multiple
directional lights need separate per-light factors.

[^material]: [Ground extension](https://github.com/smichea/osage/blob/main/crates/osage-render/src/ground.rs).
[^depths]: [Two depth estimates](https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/ssr/raymarch.wesl#L260-L318).
[^distance]: [Distance check for reflections](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/shaders/SSRShader.js#L202-L229).
[^multiplier]: [Bevy directional contribution](https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/render/pbr_functions.wesl#L583-L619).
