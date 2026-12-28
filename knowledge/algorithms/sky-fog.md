---
type: Algorithm
title: Directional haze for a gradient sky
description: Match distance fog to the live sky radiance along the ray from each perspective eye.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-fog.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, sky, fog, reflections]
sources:
  - id: design
    title: D-1230, Match the sky direction during a turn
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1230--match-the-sky-direction-during-a-turn
  - id: contrast
    title: D-1231, Preserve a reference contrast through radial haze
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1231--preserve-a-reference-contrast-through-radial-haze
  - id: transfer
    title: Three.js r187 colour transfer functions
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/colorspace_pars_fragment.glsl.js
  - id: axis
    title: Three.js r187 fog depth
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js
  - id: fog
    title: Three.js r187 fog weight
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js
  - id: output
    title: Three.js r187 physical material pipeline
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderLib/meshphysical.glsl.js
  - id: hillaire
    title: Sébastien Hillaire, A Scalable and Production Ready Sky and Atmosphere Rendering Technique
    resource: https://sebh.github.io/publications/egsr2020.pdf
  - id: checks
    title: Directional haze camera and material checks
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-fog.test.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T15:29:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fixed point moves off the optical axis during a turn. In Three.js
r187 its axial fog depth[^axis] shrinks even if the eye stays still.
One horizon colour also flattens a distant object against a sky whose
colour varies with elevation. Reflections see both from another eye.

# Idea

Keep the exponential squared law[^fog]. Use the true eye distance
and aim the haze toward the same sky colour as the background
in that direction[^design].

# Method

Take the vector from the current perspective eye to the surface
in view coordinates. It is the negative of the standard material's
interpolated vector to the eye[^output]. Call its squared length R.
The second column of the rigid view matrix, restricted to its first
three entries, is world up in this frame. Take its dot product with
the vector and divide by the square root of max(R, 10⁻¹²). Clamp
the result h to [0,1]. At and below the horizon h is zero.

Interpolate the scene-linear horizon and zenith colours with zenith
fraction 1 − exp(−k h). For the [daylight dome](../modules/grenelle-daylight.md)
k is 5.5 for both sun elevations. With fog density d, mix the surface
toward that sky colour by 1 − exp(−d² R). Do this after opaque
shading and before tone mapping and output conversion. Three supplies
its own fog colour in the destination colour space. The caller instead
shares the linear dome colours with this calculation.

## Optional contrast reference

On an sRGB display the original fog interpolates after encoding.
The same weight in linear light raises a dark surface more. To
retain a reference contrast[^contrast], consider a neutral patch
of linear grey r against white. Let u = r^(1/2.4) and let w be
the radial fog weight. On the power part of the transfer[^transfer],
an encoded interpolation followed by linearisation has value
(u + (1 − u)w)^2.4. The scale and offset cancel. The linear weight
that produces this value is the difference from r divided by 1 − r.

Precompute the endpoint derivatives of this weight function.
Let d₁ = 2.4(1 − u)/(1 − r) and d₀ = d₁ u^1.4. The cubic Hermite
interpolant with these slopes and endpoints zero and one is

~~~text
w + w(1 − w) ((1 − w)(d₀ − 1) + w(1 − d₁)).
~~~

Use the same factor for all three linear channels and all
participating surfaces in every eye. Neither the pixel colour nor
the current range changes the fitted slopes. The interpolation
is monotone. The three successive differences of its Bézier
control values are d₀/3, 1 − (d₀ + d₁)/3 and d₁/3. Since
u^1.4 ≤ u, (1 − u)(1 + u^1.4) ≤ 1 − r and d₀ + d₁ ≤ 2.4.

# Invariants

Use the active camera in every pass. A planar mirror's virtual
perspective camera has its own eye and orientation. Changing the
clipping plane does not change the view-space distance calculation.
Keep alpha, depth, lighting, texture selection and geometry unchanged.
Retain ordinary rendering for orthographic views, linear fog and
disabled fog. Unselected materials retain their own programs.

# Cost

Two RGB uniforms and a scalar. Reuse the view matrix, position
varying and density. Add a sky exponential, an inverse square root,
dot products and colour interpolation per affected fragment. The
radius replaces axial depth. No extra texture, pass, geometry or
per-frame target query. A decorated material has a separate program
key. Different gradients can share a program.
Calibration adds two scalar uniforms and a cubic per affected
fragment. Only installation needs logarithms or powers. The
ordinary radial program omits these uniforms and operations.

# Failure modes

A low-resolution dome interpolates its colours between vertices.
Its shade can differ slightly from the analytic value. Keep the dome
centred on the current eye and use consistent tone mapping. A scaled
view basis, a panorama or a different sky gradient needs a different
model. Real haze can vary with altitude, sun direction and weather.
This treatment adds no missing distant geometry. Test fine silhouettes
for loss of contrast. A weather change must invalidate cached reflections.
Calibration matches one grey against white on an sRGB display.
It can overcorrect other contrasts, especially with tone mapping.
It changes the apparent extinction and has no physical calibration.
Different curves on adjacent surfaces can expose a seam.

# Alternatives

The baseline uses the built-in fog after output conversion. Its
axial approximation is cheapest. The [native atmosphere](../techniques/sky-and-sun.md)
uses Hillaire's scattering and transmittance tables[^hillaire] for
a physical model. The gradient approximation is intended for an
existing analytic background with no additional atmospheric resources.

# Oracle

Run `node --test crates/osage-hologram/web/sky-fog.test.mjs`[^checks].
Compare the camera-space calculation against an independent world ray
at fixed range. Check the original uniform bindings and removal before
reinstallation. For the [display comparison](../oracles/render-modules.md#scale),
track a matte surface through ±15° of yaw. Aim for at most one code
of change per channel on the interior and at least halve the change
where axial fog varies by over two codes. Check the mirror, both sky
settings and [landmark coverage](../oracles/grenelle-route-geometry.md)
separately. A software comparison cannot establish device frame time.

In the D-1230 offscreen WebGL2 check (r187, SwiftShader, no MSAA),
a matte plane at z = −600 m covered the probes at y = 0, 180 and
−150 m. Density was .00135, vertical field of view 60°. At 720p
and 1080p with 100%, 80% and 65% source resolution, the largest
change per channel over both turns fell from five to zero codes by
day and from six to one at sunset. All 36 combinations of probe,
scale, output height and sky met the target. The two reduced sizes
used adaptive reconstruction. Each path retained its draw count.
In a separate linear target a virtual reflected eye agreed with
the world-ray prediction to one code. Ordinary and detached controls
matched the stock material at all three sample centres.

The colour change at a fixed heading can be larger than the drift.
For example at the centre, daylight and full HD, a dark surface
(#141820 under white ambient light of intensity π) changed from
RGB (107, 120, 131) to (146, 162, 173). Blending in linear light
brightens this silhouette. The matte check measures stability.
It does not establish landmark visibility.

The D-1231 ramp check uses 4,097 uniformly spaced weights. At
r = .18 the peak sRGB error in eight-bit units is 16.27 for the
original radial law, 6.24 for a density fitted at 600 m and .042
for the cubic. This compares real-valued outputs before quantisation.
The material tests cover rejection, program keys and reinstallation.
Repeat the D-1230 matte test with r = .09. The centre drift is zero
in 32 of 36 triples of headings and one code in the other four.
All centres match the exact inverse-transfer prediction to one code.
The mirror, exposure and fallback checks remain within one code.
See the [scene comparison](../oracles/surface-budgets.md#daylight-materials)
for the remaining sunset discrepancy.

# Reuse

Use `contrastReference: .09` for the shaded card trial. A finite
value in [.01, 1) selects calibration. The default 1 preserves
the radial law. The setting is fixed until detachment.

Call `useSkyFog(material, {horizon, zenith, falloff:5.5})` on an
opaque Three.js standard or physical material before preparing
lighting copies. Supply live linear THREE.Color objects. Update
them in place before drawing. The horizon can be the scene's
FogExp2 colour. Keep the sky itself free of fog. Forward the source
compile hook with the copy as its receiver and include the source
key when building variants. Dispose copies, undo later material
hooks and invoke the returned function. Detaching a compiled source
releases its cached programs so later attachments can bind new
uniforms. The caller retains the geometry and textures.

[^design]: [Comparison and targets](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1230--match-the-sky-direction-during-a-turn).
[^contrast]: [Contrast target](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1231--preserve-a-reference-contrast-through-radial-haze).
[^transfer]: [sRGB transfer](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/colorspace_pars_fragment.glsl.js).
[^axis]: [Axial depth](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js).
[^fog]: [Exponential squared fog](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js).
[^output]: [Physical material shaders](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderLib/meshphysical.glsl.js).
[^hillaire]: [Hillaire, EGSR 2020](https://sebh.github.io/publications/egsr2020.pdf).
[^checks]: [Material and mathematical checks](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-fog.test.mjs).
