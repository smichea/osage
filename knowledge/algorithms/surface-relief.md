---
type: Algorithm
title: Metric relief for procedural surfaces
description: Use four height samples and surface derivatives in metres to shade seeded finishes at changing resolutions.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-relief.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1064--measure-relief-against-slopes-in-world-units
    title: Measure relief against slopes in world units
  - id: three
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js
    title: Three.js r187 bump shader
  - id: gradient
    resource: https://github.com/mmikk/Surfgrad-Framework-Unity-Shadergraph
    title: Surface gradient framework for Shader Graph
  - id: filter
    resource: https://docs.gl/el3/textureGrad
    title: Explicit texture gradients
  - id: pb
    resource: https://pbr-book.org/4ed/Textures_and_Materials/Material_Interface_and_Implementations
    title: Material interface and implementations in pbrt
  - id: joints
    title: Recover the staggered ends of the stones
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1203--recover-the-staggered-ends-of-the-stones
  - id: select
    title: Require an explicit choice to specialize limestone programs
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1207--require-an-explicit-choice-to-specialize-limestone-programs
  - id: warm
    title: Prepare both mapped relief programs with one resident tile
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1208--prepare-both-mapped-relief-programs-with-one-resident-tile
generated: { by: "OpenAI/Codex", at: "2026-12-26T01:59:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

In the default shader[^three] a height difference across one pixel
contributes to the tilt of the shading normal. The surface lengths
covered by that pixel are lost when normalizing both position
derivatives. The same close-up can look almost flat at high resolution.

# Idea

Estimate the change in height per unit of surface length[^gradient].
Measure in texture coordinates and convert to a vector tangent to the
surface. Keep the span independent of the highest resident mip[^design].

# Method

Take the screen derivatives of the transformed bump UV. For
[aggregate variation](aggregate-projection.md) use the displaced
colour coordinate and its analytic derivatives for the coincident
height and roughness channels. On each
texture axis use the length of that coordinate's screen gradient
or 1/512 of the period, whichever is larger. Sample red at half
this span on each side of the centre. By default use the original
two UV derivatives for filtering all four taps[^filter]. The
optional [two-probe filter](paired-height.md) replaces each
filtered height with a mean at an explicit level. Divide each
difference by its span and multiply by the black-to-white height
in metres. Project this UV gradient onto the two screen derivatives
of UV to obtain height changes `a` and `b`.

Let `p` and `q` be the screen derivatives of the view-space
position in metres and `n` the base unit normal. Set
`x = cross(q,n)`, `y = cross(n,p)` and
`A = dot(p,x) * faceDirection`. Subtract `(a*x + b*y)/A`
from `n` and normalize. Keep the base normal when the absolute
area is at most `max(1e-20,1e-6*length(p)*length(q))`.

For gradual entry the [stream](surface-stream.md) supplies a
factor from zero to one. Multiply the nominal metric height by
this factor before drawing. At fixed sample positions this scales
the gradient linearly. The final normal still needs normalization.
The minimum mip can change the sample values at the same time.

## Optional limestone joints

The [version 2 bevel](surface-pyramid.md#filtered-limestone-bevel)
averages height across a texel. At 64² the first two samples
straddling a joint can have equal heights. Linear magnification
then gives little slope where a fine texture shows the mortar.
Estimate the missing part of the slope before converting to
view space[^joints]. Use the same height scale and probe span.

Work in the recipe's 1024 units. At each probe take the
distance to the horizontal joint every 128 units. For the ends
of stones read the [joint words](surface-masonry.md) for the
shifted row, including its half bond. Round to the nearest
nominal column and subtract its displacement. The correction
is zero beyond 24 units plus a half probe span, less than
30 units even under shear. A maximum displacement of 16
leaves this support within half a nominal stone.

Write e = 3.8 + wear. The straight face rises by 79 height
codes and the bevel by 45. The integrated deficit below a
flat face on one side of the joint is D = 79e + 45(e + 1).
At pitch p of 16 or 8, approximate it by D/p at the first
cell centre and zero at the next. At pitch four integrate
the first four units and put the rest in the second cell.
For the narrower ends of stones use D/2.7 in just one
cell. Linearly interpolate these deficits at both probes.

Add the interpolated deficit to the modelled fine height so
their difference across probes removes the slope already in
the texture. Use a four-unit ramp across the horizontal step
and a six-unit bevel. At a vertical joint model the rise
between fine samples at one and three units. Ease each
component toward zero where the joints meet. Apply 75% of
the residual, fading to zero as the larger of the two screen
derivative lengths goes from two to eight recipe units.

Use q = log2(texture width / 64) − minimum mip. Blend the
three contributions with weights max(0, 1 − |q − i|) for
i = 0, 1, 2. Halve the last weight to reduce temporal error.
At promotion both terms in q increase by one. At 512²
with no clamp every weight vanishes. The stream publishes
the actual floor on the relief texture after updating the
sampler. A standalone texture starts with a zero floor.

### Choosing a program

The default keeps all joint arithmetic in one shader. With
specialization enabled, the source material runs its previous
draw hook first, then reads the actual bump map. All three
weights are zero for q ≤ −1 or q ≥ 3. Only in this case
can a mapped draw omit the joint code. A 512² tile with a
positive fractional floor can still need that code. Neither
the camera nor a nominal quality tier selects the program.

The reserved define `OSAGE_COURSE_PLAIN` has three values.
Zero selects the complete shader, one the metric path and
two an absent map. This last state also invalidates the
program when a full tile first arrives. A lighting copy
without this selector keeps the complete shader and reads
its own map. All paths bind the same joint uniforms because
Three.js r187 can use the dictionary from the last compile
when returning to a cached program[^select].

### Preparing a batch before display

A material's mapped shader depends on its layout. The
texture width and minimum mip only decide which program
to request. Bind one detailed tile per finish, even the
smallest available one. During loading, draw the opposite
program for each source and then its actual program. This
can prepare an entire batch in two calls without generating
the other texture sizes[^warm].

The temporary override lives in each source's selector.
It preserves the installed callback chain and reads the
current target from the renderer. For each source, require
the same renderer and the same nonempty set of targets on
both draws. Repeated draws and different orders are fine.
If a binding changes, a material is disposed or a draw
throws, remove the override and select from the current
map on any source still using the same binding.

# Invariants

A missing height map and the two normal map branches keep their
ordinary shading. The [pyramid](surface-pyramid.md), chart, colour
decoder, roughness, depth and triangles stay unchanged. The light
profile uses no height taps. The fine grid span stays fixed even
during a change of mip floor.

# Cost

The native filter uses four gradient lookups per shaded fragment,
one more than the ordinary bump path. The paired filter uses
eight trilinear lookups. Each uses a distinct program cache
key. Heights share that key and use the existing bump scale
uniform. No additional image, vertex data or draw.

The limestone option adds two vectors of three floats and
four packed joint words, 40 bytes of uniform values. It adds
arithmetic and branches per fragment. Seed and wear are
uniform data shared across draws of one finish. They do
not produce different shader programs.

Specialization can double the number of mapped programs
per combination of lights, target and other material flags.
The map check runs once per draw. It marks the material for
update on a state change. On the two-view quay check this
used four programs across the screen and mirror passes.

Loading adds two synchronous submissions and temporary
storage proportional to the source and target pairs seen.
The first submission can write incorrect pixels. Keep loading
off the live display. No target queries or target sets are
needed for the subsequent draws. A new texture can still
cost time at its first use even with a cached program.

# Failure modes

Warm-up does not identify a target skipped on both calls.
Force the same mirrors to refresh twice. Keep lights, layouts,
clipping, geometry features and other shader flags stable.
The callback does not prove that fragments ran or that the
driver finished its work. A zero-area scissor can defer work.
With a small nonempty scissor verify which targets it actually
affects and restore the caller's state afterwards. A failure
does not undo other scene callbacks or framebuffer writes.

Requires WebGL 2, the expected Three.js shader chunks, UVs and a
metre world scale. Revisit the minimum span for grids finer than
512. Quantized height and narrow specular peaks can still shimmer.
The suggested amplitudes are artistic choices. Shading cannot
change a silhouette, occlude a joint or cast a new shadow.

The optional correction estimates a regular joint. It cannot
recover fine grain, pits or exact corner wear. It increases
error against deliberately box-filtered heights. A partially
minified 256² tile can still receive a small correction. The
weights model the sampler floor, not its implicit mip choice.
The [software results](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1200-through-d-1203--restore-joints-on-coarse-limestone)
include residual change during a fade and added draw cost.

# Alternatives

A forward metric estimate saves a tap. Screen derivatives of one
sample share a difference between adjacent lanes. Centred screen
differences use four taps with a different footprint. One can also
estimate tangents on the displaced surface[^pb].

# Oracle

The [limestone chart](../oracles/render-modules.md) holds
the physical dimensions, output grid and nominal height fixed.
It checks both recipe versions under four lights and separately
reports the effect of using a reduced height reference.

Use the [mean slope comparison](../oracles/surface-budgets.md#metric-relief)
alongside the original point reference. Both read the same image.
Only the latter sets the existing limits. Neither integrates the
reflection of a light source over a pixel.

Run [surface budgets](../oracles/surface-budgets.md#metric-relief)
for analytic normal errors, a lit oak close-up, the camera approach
and material changes in the room. Report the two frequency bands
separately for screen-aligned and rotated charts. Remove the
minimum span in a control to isolate its contribution. The
aggregate comparison says nothing about device time.

# Reuse

Call `useMetricRelief(material, finish(recipe).reliefMetres)`
on a standard material before creating lighting variants. Assign
the separate height image or the [packed plane](surface-plane.md)
to `bumpMap`. Detach hooks in reverse order when reusing the
material, after disposing variants.

For version 2 limestone only, opt in with
`useLimestoneRelief(material, recipe, filter)` in place of
`useMetricRelief`. Use the same recipe and mapping as the
height texture. The filter defaults to `'native'` and accepts
`'paired'`. Continue to apply the stream's entry factor.
The optional fourth argument `{specialize:true}` is for
callers that warm both mapped states with `renderer.render()`
on each target before presentation. Use the same lighting
and geometry as the final draws. A new combination can cause
another cold compile. Direct buffer draws and `compileAsync()`
bypass the material callback. Use the default mode for them.

For loading, pass an array of distinct specialized sources
and a synchronous function to `warmLimestoneRelief` from the
same module. For a single target with no other passes,
`warmLimestoneRelief(sources, () => renderer.render(scene, camera))`
is sufficient. The caller must own the loading scene, targets
and their side effects. Keep the simulation stopped. Use the
same sources for presentation. Reprepare after disposal or
changes to program features. An unbound preview or a lighting
copy with its own program requires separate preparation.

Dispose lighting variants before calling the returned detach
function. Detach releases the compiled source programs through
`material.dispose()` to avoid stale wear uniforms on reuse.
This emits the Three.js disposal event. The textures are
still owned by the caller.

[^warm]: [D-1208 and D-1209](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1208-and-d-1209--prepare-mapped-relief-during-loading) compare cold draws and loading methods.
[^select]: [D-1207](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1207--require-an-explicit-choice-to-specialize-limestone-programs) documents the cost of the first program change.
[^joints]: Osage D-1200 through D-1203 compare coarse slope reconstruction and continuity.
[^design]: [D-1064](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1064--measure-relief-against-slopes-in-world-units).
[^three]: [Three.js bump shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js).
[^gradient]: [Mikkelsen's surface gradients](https://github.com/mmikk/Surfgrad-Framework-Unity-Shadergraph).
[^filter]: [textureGrad](https://docs.gl/el3/textureGrad).
[^pb]: [Bump mapping in pbrt](https://pbr-book.org/4ed/Textures_and_Materials/Material_Interface_and_Implementations).
